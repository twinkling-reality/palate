import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { findChromeBinary } from "@palate/dissect";
import { PalateStore } from "@palate/store";
import { createPalateMcpServer } from "../src/mcp.js";
import { runCli } from "../src/cli.js";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const REPO_ROOT = resolve(__dirname, "../../..");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Track 3: Closed-loop deterministic self-repair (palate fix & palate_fix_render)", () => {
  it("defaults to --dry-run previewing unified diffs, then repairs a defective live HTML+CSS page to 100% pass with --apply --record at $0", async () => {
    const chrome = findChromeBinary();
    if (!chrome) return;

    const workDir = makeTempDir("palate-fix-live-");
    const storeDir = join(workDir, ".palate", "store");
    const htmlPath = join(workDir, "index.html");
    const cssPath = join(workDir, "styles.css");

    const initialCss = [
      "body { margin: 0; background: #ffffff; color: #050505; font-family: system-ui, sans-serif; font-size: 15px; }",
      "main { padding: 48px 96px; }",
      "h1 { font-size: 40px; font-weight: 500; margin: 0 0 16px; }",
      "p.lead { color: #9ec49b; width: 1180px; line-height: 1.05; margin: 0 0 20px; }",
      ".toolbar { display: flex; align-items: center; gap: 12px; }",
      ".btn-small { height: 18px; width: 52px; border: 1px solid #d4d4d4; background: #ffffff; color: #050505; }",
      ".btn-tall { height: 40px; width: 88px; border: 1px solid #d4d4d4; background: #050505; color: #ffffff; }"
    ].join("\n");

    const initialHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Defective Fix Fixture</title>
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <main>
      <h1>Studio Inspector \u00b7 Draft</h1>
      <p class="lead">We are delighted to seamlessly unlock precision verification \u2014 stretching way across the monitor with washed out green ink and no line measure ceiling at all.</p>
      <div class="toolbar">
        <button type="button" class="btn-small">Run</button>
        <button type="button" class="btn-tall">Reset</button>
      </div>
    </main>
  </body>
</html>`;

    writeFileSync(cssPath, initialCss, "utf8");
    writeFileSync(htmlPath, initialHtml, "utf8");

    const server = createServer((req, res) => {
      if (req.url === "/styles.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(readFileSync(cssPath, "utf8"));
      } else {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(readFileSync(htmlPath, "utf8"));
      }
    });

    await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/`;

    try {
      // 1. Default invocation is dry-run: previews diffs and makes ZERO file mutations
      const dryOut = await runCli(
        ["fix", "--url", url, "--files", htmlPath, cssPath, "--json"],
        { repoRoot: REPO_ROOT, storeDir }
      );
      expect(dryOut.exitCode).toBe(0);
      const dryJson = JSON.parse(dryOut.stdout) as {
        dryRun: boolean;
        beforePassed: boolean;
        patches: Array<{ path: string; unifiedDiff: string }>;
        backupsCreated: string[];
      };
      expect(dryJson.dryRun).toBe(true);
      expect(dryJson.beforePassed).toBe(false);
      expect(dryJson.patches.length).toBeGreaterThanOrEqual(2);
      expect(dryJson.backupsCreated).toHaveLength(0);
      expect(readFileSync(htmlPath, "utf8")).toBe(initialHtml);
      expect(readFileSync(cssPath, "utf8")).toBe(initialCss);

      // 2. --apply --record creates atomic backups, patches files, re-verifies 100% pass in Chromium, and records trajectory
      const applyOut = await runCli(
        ["fix", "--url", url, "--files", htmlPath, cssPath, "--apply", "--record", "--json"],
        { repoRoot: REPO_ROOT, storeDir }
      );
      expect(applyOut.exitCode).toBe(0);
      const applyJson = JSON.parse(applyOut.stdout) as {
        dryRun: boolean;
        beforePassed: boolean;
        afterPassed: boolean;
        iterations: number;
        backupsCreated: string[];
        recordedTrajectoryId: string | null;
        activatedChecks: string[];
      };
      expect(applyJson.dryRun).toBe(false);
      expect(applyJson.beforePassed).toBe(false);
      expect(applyJson.afterPassed).toBe(true);
      expect(applyJson.iterations).toBeGreaterThanOrEqual(1);
      expect(applyJson.iterations).toBeLessThanOrEqual(2);
      expect(applyJson.backupsCreated.length).toBeGreaterThanOrEqual(2);
      for (const b of applyJson.backupsCreated) {
        expect(existsSync(b)).toBe(true);
      }
      expect(applyJson.recordedTrajectoryId).toMatch(/^traj:/);
      expect(applyJson.activatedChecks.length).toBeGreaterThanOrEqual(3);

      // Verify trajectory persisted in SQLite ledger
      const store = new PalateStore(storeDir);
      try {
        const trajs = store.listTrajectories();
        expect(trajs.some((t) => t.id === applyJson.recordedTrajectoryId)).toBe(true);
        expect(store.verifyLedgerIntegrity().ok).toBe(true);
      } finally {
        store.close();
      }
    } finally {
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    }
  }, 30000);

  it("registers palate_fix_render as the 8th MCP tool and previews safe dry-run patches on Markdown files", async () => {
    const workDir = makeTempDir("palate-fix-mcp-");
    const storeDir = join(workDir, ".palate", "store");
    const mdPath = join(workDir, "guide.md");
    writeFileSync(
      mdPath,
      "# Guide\n\nWe are delighted to seamlessly unlock checks \u2014 fast \u00b7 offline.\n",
      "utf8"
    );

    const { server, registeredTools } = createPalateMcpServer({
      repoRoot: REPO_ROOT,
      storeDir
    });
    expect(registeredTools).toHaveLength(11);
    expect(registeredTools).toContain("palate_fix_render");
    expect(registeredTools).toContain("palate_doctor");
    expect(registeredTools).toContain("palate_export_tokens");
    expect(registeredTools).toContain("palate_diff_renders");

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "palate-fix-test-client", version: "0.5.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const res = await client.callTool({
        name: "palate_fix_render",
        arguments: {
          files: [mdPath],
          apply: false
        }
      });
      expect(res.isError).toBeFalsy();
      const json = JSON.parse((res.content as Array<{ text: string }>)[0]!.text) as {
        dryRun: boolean;
        patches: Array<{ path: string; unifiedDiff: string }>;
      };
      expect(json.dryRun).toBe(true);
      expect(json.patches).toHaveLength(1);
      expect(json.patches[0]!.unifiedDiff).toContain("--- a/");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("repairs CSS custom property low contrast, :hover border layout shift, and tiny controls live in Chromium at $0", async () => {
    const chrome = findChromeBinary();
    if (!chrome) return;

    const workDir = makeTempDir("palate-fix-modern-");
    const storeDir = join(workDir, ".palate", "store");
    const htmlPath = join(workDir, "index.html");
    const cssPath = join(workDir, "theme.css");

    const initialCss = [
      ":root {",
      "  --bg: #ffffff;",
      "  --ink: #050505;",
      "  --muted: #b4c0b6;",
      "}",
      "body { margin: 0; background: var(--bg); color: var(--ink); font-family: system-ui, sans-serif; font-size: 15px; }",
      "main { padding: 48px 80px; }",
      "h1 { font-size: 36px; font-weight: 500; margin: 0 0 16px; }",
      "p.note { color: var(--muted); max-width: 64ch; line-height: 1.5; margin: 0 0 20px; }",
      ".toolbar { display: flex; align-items: center; gap: 12px; }",
      ".btn-tiny { height: 18px; width: 20px; border: 1px solid #d4d4d4; background: #ffffff; color: var(--ink); padding: 0 8px; }",
      ".btn-normal { height: 36px; min-width: 72px; border: 1px solid #d4d4d4; background: #ffffff; color: var(--ink); padding: 0 12px; }",
      ".btn-normal:hover { border-width: 4px; padding: 4px 16px; }",
      "@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration: 0.01ms !important; } }"
    ].join("\n");

    const initialHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Modern CSS Var and Hover Shift Fixture</title>
    <link rel="stylesheet" href="/theme.css" />
  </head>
  <body>
    <main>
      <h1>Inspector Sheet</h1>
      <p class="note">Secondary note styled through a low-contrast CSS custom property token.</p>
      <div class="toolbar">
        <button type="button" class="btn-tiny">Ok</button>
        <button type="button" class="btn-normal">Inspect</button>
      </div>
    </main>
  </body>
</html>`;

    writeFileSync(cssPath, initialCss, "utf8");
    writeFileSync(htmlPath, initialHtml, "utf8");

    const server = createServer((req, res) => {
      if (req.url === "/theme.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(readFileSync(cssPath, "utf8"));
      } else {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(readFileSync(htmlPath, "utf8"));
      }
    });

    await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/`;

    try {
      const out = await runCli(
        ["fix", "--url", url, "--files", cssPath, htmlPath, "--apply", "--json"],
        { repoRoot: REPO_ROOT, storeDir }
      );
      expect(out.exitCode).toBe(0);
      const report = JSON.parse(out.stdout) as {
        beforePassed: boolean;
        afterPassed: boolean;
        beforeFailingChecks: string[];
        afterFailingChecks: string[];
      };
      expect(report.beforePassed).toBe(false);
      expect(report.beforeFailingChecks).toContain("apca_contrast");
      expect(report.beforeFailingChecks).toContain("min_hit_target");
      expect(report.beforeFailingChecks).toContain("motion_zero_layout_shift");
      expect(report.afterPassed).toBe(true);
      expect(report.afterFailingChecks).toEqual([]);
    } finally {
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    }
  }, 30000);
});
