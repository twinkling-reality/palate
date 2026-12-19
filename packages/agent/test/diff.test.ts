import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PalateStore } from "@palate/store";
import { createInitialTastePosterior, updateTastePosterior } from "@palate/solver";
import { findChromeBinary } from "@palate/dissect";
import {
  createPalateMcpServer,
  loadPalateWorkspace,
  runCli,
  runPalateDiff
} from "../src/index.js";

const tempDirs: string[] = [];
const servers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startFixtureServer(pages: Record<string, string>): Promise<string> {
  const srv = createServer((req, res) => {
    const key = (req.url ?? "/").split("?")[0] ?? "/";
    const html = pages[key] ?? "<html><body>Not Found</body></html>";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  servers.push(srv);
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Live perceptual diff, check regression telemetry, and $0 posterior alignment (palate diff)", () => {
  it("diffs cross-medium prose files, flags regressions on --fail-on-regression, and records verified trajectories on --record", async () => {
    const workDir = makeTempDir("palate-diff-prose-");
    const storeDir = join(workDir, ".palate", "store");
    const badPath = join(workDir, "before.md");
    const goodPath = join(workDir, "after.md");

    writeFileSync(
      badPath,
      "# Release Notes\n\nWe are delighted to seamlessly unlock checks \u2014 fast \u00b7 offline.\n",
      "utf8"
    );
    writeFileSync(
      goodPath,
      "# Release Notes\n\nChecks verify contrast and hit targets offline.\n",
      "utf8"
    );

    // Improvement path + --record persists verified trajectory & acceptance-gated checks
    const improveRes = await runCli(
      [
        "diff",
        "--before",
        badPath,
        "--after",
        goodPath,
        "--record",
        "--owner-words",
        "Remove em dashes, middle dots, and banned filler from prose.",
        "--markdown"
      ],
      { storeDir }
    );
    expect(improveRes.stderr).toBe("");
    expect(improveRes.exitCode).toBe(0);
    expect(improveRes.stdout).toContain("# Palate Perceptual Diff");
    expect(improveRes.stdout).toContain("## Improvements [measured]");
    expect(improveRes.stdout.includes("\u2014")).toBe(false);

    const store = new PalateStore(storeDir);
    try {
      const trajs = store.listTrajectories();
      expect(trajs).toHaveLength(1);
      expect(trajs[0]!.synthesizedChecks.some((c) => c.kind === "no_em_dash")).toBe(true);
      expect(store.verifyLedgerIntegrity().ok).toBe(true);
    } finally {
      store.close();
    }

    // Regression path (good -> bad) with --fail-on-regression exits 1 cleanly
    const regressRes = await runCli(
      ["diff", "--before", goodPath, "--after", badPath, "--fail-on-regression", "--json"],
      { storeDir }
    );
    expect(regressRes.exitCode).toBe(1);
    const parsed = JSON.parse(regressRes.stdout) as {
      passed: boolean;
      checksDiff: { regressions: Array<{ kind: string }> };
    };
    expect(parsed.passed).toBe(false);
    expect(parsed.checksDiff.regressions.map((r) => r.kind)).toContain("no_em_dash");
  });

  it("captures live Chromium CDP renders, computes perceptual similarity, motion shift deltas, and $0 posterior alignment via runPalateDiff and MCP", async () => {
    const chrome = findChromeBinary();
    if (!chrome) return;

    const workDir = makeTempDir("palate-diff-cdp-");
    const storeDir = join(workDir, ".palate", "store");

    // Seed calibrated posterior leaning airy, monochrome, sharp corners, snappy motion, terse labels
    const store = new PalateStore(storeDir);
    try {
      let posterior = createInitialTastePosterior("2026-12-19T00:00:00.000Z");
      for (let i = 0; i < 4; i++) {
        posterior = updateTastePosterior(posterior, { axis: "spatialDensity", valueA: 0.15, valueB: 0.85, kept: "B" });
        posterior = updateTastePosterior(posterior, { axis: "chromaticRestraint", valueA: 0.1, valueB: 0.9, kept: "A" });
        posterior = updateTastePosterior(posterior, { axis: "cornerGeometry", valueA: 0.1, valueB: 0.9, kept: "A" });
        posterior = updateTastePosterior(posterior, { axis: "voiceTerseness", valueA: 0.15, valueB: 0.85, kept: "A" });
      }
      store.saveTastePosterior(posterior);
    } finally {
      store.close();
    }

    const baseUrl = await startFixtureServer({
      "/before": `<!doctype html><html><head><style>
        body { margin: 0; background: #ffffff; color: #bdbdbd; font-family: system-ui, sans-serif; }
        .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; padding: 12px; }
        button { height: 18px; background: #2e5bff; color: #ffffff; border: 1px solid #2e5bff; border-radius: 999px; font-size: 12px; }
        button:hover { border-width: 5px; padding: 6px; }
      </style></head><body><main class="grid">
        <h1>Workspace \u2014 Overview</h1>
        <button>Explore every single dashboard action option</button>
        <button>Configure all layout panel preferences now</button>
      </main></body></html>`,
      "/after": `<!doctype html><html><head><style>
        body { margin: 0; background: #eaeaea; color: #050505; font-family: system-ui, sans-serif; padding: 48px; }
        .sheet { background: #ffffff; border: 1px solid rgba(5,5,5,0.12); border-radius: 4px; padding: 32px; max-width: 540px; }
        h1 { margin: 0 0 16px; font-size: 36px; font-weight: 400; color: #050505; }
        p { margin: 0 0 20px; font-size: 15px; line-height: 1.5; color: #222222; }
        .row { display: flex; gap: 10px; }
        button { height: 34px; padding: 0 14px; border: 1px solid rgba(5,5,5,0.18); border-radius: 2px; background: #ffffff; color: #050505; font-size: 13px; transition: background-color 120ms cubic-bezier(0.2,0,0,1); }
        button:hover { background: rgba(5,5,5,0.06); }
        @media (prefers-reduced-motion: reduce) { button { transition-duration: 0.01ms; } }
      </style></head><body><main class="sheet">
        <h1>Workspace</h1>
        <p>Verified tokens and active checks stay local.</p>
        <div class="row"><button>Save</button><button>Copy</button></div>
      </main></body></html>`
    });

    const ws = loadPalateWorkspace({
      storeDir,
      includeFixtures: true,
      includeGlobalStore: false
    });

    const report = await runPalateDiff(
      {
        before: `${baseUrl}/before`,
        after: `${baseUrl}/after`,
        platform: "web",
        surface: "workspace_sheet"
      },
      ws
    );

    expect(report.passed).toBe(true);
    expect(report.checksDiff.regressions).toHaveLength(0);
    expect(report.checksDiff.improvements.map((i) => i.kind)).toContain("apca_contrast");
    expect(report.checksDiff.improvements.map((i) => i.kind)).toContain("min_hit_target");
    expect(report.checksDiff.improvements.map((i) => i.kind)).toContain("no_em_dash");
    expect(report.perceptualCosineSimilarity).toBeGreaterThan(0);
    expect(report.perceptualCosineSimilarity).toBeLessThanOrEqual(1);
    expect(report.posteriorAlignment.calibrated).toBe(true);
    expect(report.posteriorAlignment.verdict).toBe("aligned");
    expect(report.posteriorAlignment.winProbAfter).toBeGreaterThan(0.56);

    // Verify MCP tool palate_diff_renders over InMemoryTransport
    const { server, registeredTools } = createPalateMcpServer({ storeDir });
    expect(registeredTools).toContain("palate_diff_renders");

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "palate-diff-test-client", version: "0.4.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const mcpRes = await client.callTool({
        name: "palate_diff_renders",
        arguments: {
          before: `${baseUrl}/before`,
          after: `${baseUrl}/after`,
          platform: "web",
          surface: "workspace_sheet"
        }
      });
      expect(mcpRes.isError).toBeFalsy();
      const mcpJson = JSON.parse((mcpRes.content as Array<{ text: string }>)[0]!.text) as {
        passed: boolean;
        posteriorAlignment: { verdict: string };
      };
      expect(mcpJson.passed).toBe(true);
      expect(mcpJson.posteriorAlignment.verdict).toBe("aligned");
    } finally {
      await client.close();
      await server.close();
    }
  }, 30000);
});
