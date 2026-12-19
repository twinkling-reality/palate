import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PalateStore } from "@palate/store";
import { captureRenderedObservation, dissectWebSnapshot, scanSessionDirectory } from "@palate/dissect";
import {
  discoverLocalDevServer,
  estimateTokenCount,
  extractPublicUrls,
  handlePostEditHook,
  handlePreEditHook,
  handlePromptHook,
  isUiFilePath
} from "../src/hooks.js";
import { runCli } from "../src/cli.js";

const tempDirs: string[] = [];
const servers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startFixtureServer(getHtml: () => string): Promise<{ url: string; server: Server }> {
  const server = createServer((_req, res) => {
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(getHtml());
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { url: `http://127.0.0.1:${port}`, server };
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

const DEFECTIVE_HTML = `<!doctype html>
<html>
<head>
<style>
  body { margin: 0; background: #eaeaea; color: #050505; font-family: -apple-system, sans-serif; }
  header { display: flex; gap: 8px; padding: 12px; align-items: center; }
  .b1 { height: 24px; padding: 0 12px; border: 1px solid #ccc; background: #fff; color: #050505; }
  .b2 { height: 44px; padding: 0 12px; border: 0; background: #050505; color: #fff; }
  p { margin: 16px; font-size: 14px; color: #050505; }
</style>
</head>
<body>
  <header>
    <button class="b1" type="button">Cloud</button>
    <button class="b2" type="button">Mosaic</button>
  </header>
  <main>
    <p>Design clarity \u2014 built for focused review.</p>
  </main>
</body>
</html>`;

const CLEAN_HTML = `<!doctype html>
<html>
<head>
<style>
  body { margin: 0; background: #eaeaea; color: #050505; font-family: -apple-system, sans-serif; }
  header { display: flex; gap: 8px; padding: 12px; align-items: center; }
  .b1 { height: 34px; padding: 0 12px; border: 1px solid #ccc; background: #fff; color: #050505; }
  .b2 { height: 34px; padding: 0 12px; border: 0; background: #050505; color: #fff; }
  p { margin: 16px; font-size: 14px; color: #050505; }
</style>
</head>
<body>
  <header>
    <button class="b1" type="button">Cloud</button>
    <button class="b2" type="button">Mosaic</button>
  </header>
  <main>
    <p>Design clarity, built for focused review.</p>
  </main>
</body>
</html>`;

describe("Track B: Invisible agent hooks and automatic visual flywheel", () => {
  it("stays fail-open and completes in <500ms when no dev server is reachable or file is non-UI", async () => {
    const storeDir = makeTempDir("palate-hook-fast-");

    expect(isUiFilePath("src/components/Dock.tsx")).toBe(true);
    expect(isUiFilePath("src/styles.css")).toBe(true);
    expect(isUiFilePath("packages/store/src/ledger.ts")).toBe(false);

    const nonUiRes = await handlePreEditHook(
      { filePath: "packages/store/src/ledger.ts" },
      { storeDir, probePorts: [59991], probeTimeoutMs: 80 }
    );
    expect(nonUiRes.ok).toBe(true);
    expect(nonUiRes.skipped).toBe(true);

    const started = performance.now();
    const unreachableRes = await handlePostEditHook(
      { filePath: "src/App.tsx" },
      { storeDir, probePorts: [59992, 59993], probeTimeoutMs: 100 }
    );
    const elapsedMs = performance.now() - started;

    expect(unreachableRes.ok).toBe(true);
    expect(unreachableRes.skipped).toBe(true);
    expect(elapsedMs).toBeLessThan(500);
  });

  it("discovers a live local dev server, bounds the rolling snapshot ring buffer, and auto-pairs rejected vs kept renders with activated checks", async () => {
    const storeDir = makeTempDir("palate-hook-flywheel-");
    let currentHtml = DEFECTIVE_HTML;
    const { url } = await startFixtureServer(() => currentHtml);

    const discovered = await discoverLocalDevServer({ explicitUrl: url, probeTimeoutMs: 500 });
    expect(discovered).toBe(url);

    // Capture 1 live Chrome snapshot + 2 rapid snapshots with ring buffer cap of 2 to verify auto-pruning
    const liveSnap = await handlePreEditHook(
      { filePath: "src/Toolbar.tsx", surface: "header_toolbar" },
      { storeDir, devUrl: url, maxSnapshots: 2 }
    );
    expect(liveSnap.ok).toBe(true);
    expect(liveSnap.snapshotCaptured, liveSnap.reason).toBe(true);

    // Seed 2 additional rapid snapshots reusing the captured DOM observation to test ring-buffer cap cleanly
    const cachedObs = JSON.parse(
      (await import("node:fs")).readFileSync(liveSnap.snapshotPath!, "utf8")
    ).observation;
    for (let i = 0; i < 2; i++) {
      const snapRes = await handlePreEditHook(
        { filePath: "src/Toolbar.tsx", surface: "header_toolbar" },
        {
          storeDir,
          devUrl: url,
          maxSnapshots: 2,
          captureObservationFn: async () => cachedObs
        }
      );
      expect(snapRes.ok).toBe(true);
      expect(snapRes.snapshotCaptured, snapRes.reason).toBe(true);
    }

    const snapDir = join(storeDir, "pending-snapshots");
    expect(existsSync(snapDir)).toBe(true);
    const snapFiles = readdirSync(snapDir).filter((f) => f.startsWith("snap-") && f.endsWith(".json"));
    expect(snapFiles.length).toBeLessThanOrEqual(2);

    // Human rejection prompt arms pending rejection AND returns <400 token compact brief
    const promptRes = await handlePromptHook(
      {
        prompt: "Make the toolbar buttons the same height and remove the em dash from the body copy.",
        surface: "header_toolbar"
      },
      { storeDir, devUrl: url }
    );
    expect(promptRes.ok).toBe(true);
    expect(promptRes.rejectionArmed).toBe(true);
    expect(promptRes.briefText.length).toBeGreaterThan(20);
    expect(estimateTokenCount(promptRes.briefText)).toBeLessThan(400);
    expect(promptRes.briefText).not.toContain("\u2014");

    // Agent applies fix -> live dev server now serves CLEAN_HTML
    currentHtml = CLEAN_HTML;

    const postRes = await handlePostEditHook(
      { filePath: "src/Toolbar.tsx", surface: "header_toolbar" },
      { storeDir, devUrl: url, maxSnapshots: 4 }
    );
    expect(postRes.ok).toBe(true);
    expect(postRes.trajectoryRecordedId).toBeTruthy();
    expect(postRes.activatedChecks).toEqual(expect.arrayContaining(["row_same_size", "no_em_dash"]));

    // Verify trajectory and active checks are persisted in SQLite ledger
    const store = new PalateStore(storeDir);
    try {
      const trajs = store.listTrajectories();
      expect(trajs.length).toBe(1);
      expect(trajs[0]!.beforeRejected).not.toBeNull();
      expect(trajs[0]!.afterKept).not.toBeNull();
      expect(trajs[0]!.diff).not.toBeNull();
      const activeChecks = store.listChecks({ activeOnly: true }).map((c) => c.kind);
      expect(activeChecks).toEqual(expect.arrayContaining(["row_same_size", "no_em_dash"]));
    } finally {
      store.close();
    }
  }, 20_000);

  it("extracts public HTTPS URLs from prompts, dissects unseen URLs into cache, selects VLM when budgeted, and avoids re-dissecting cached URLs", async () => {
    const storeDir = makeTempDir("palate-hook-urls-");
    expect(
      extractPublicUrls("Match the crisp spacing of https://example.com/studio and ignore http://localhost:4173")
    ).toEqual(["https://example.com/studio"]);

    const dissectCalls: Array<{ url: string; useVlm: boolean }> = [];
    const mockDissect = async (url: string, opts: { useVlm: boolean }) => {
      dissectCalls.push({ url, useVlm: opts.useVlm });
      return dissectWebSnapshot({
        id: "ir:example-studio",
        sourceId: "src:example-studio",
        name: "Example Studio",
        url,
        kind: "live_site",
        colors: { ground: "#f5f5f5", ink: "#111111", accent: "#225533" }
      });
    };

    const prevKey = process.env.PALATE_NEBIUS_API_KEY;
    const prevCap = process.env.PALATE_MAX_SPEND_USD;
    process.env.PALATE_NEBIUS_API_KEY = "test-key";
    process.env.PALATE_MAX_SPEND_USD = "0.50";

    try {
      const first = await handlePromptHook(
        { prompt: "Reference https://example.com/studio for our clean inspector layout." },
        { storeDir, dissectUrlFn: mockDissect }
      );
      expect(first.ok).toBe(true);
      expect(first.dissectedUrls).toEqual(["https://example.com/studio"]);
      expect(dissectCalls).toEqual([{ url: "https://example.com/studio", useVlm: true }]);

      // Second mention hits local cache without re-dissecting
      const second = await handlePromptHook(
        { prompt: "Keep using https://example.com/studio spacing tokens." },
        { storeDir, dissectUrlFn: mockDissect }
      );
      expect(second.ok).toBe(true);
      expect(second.cachedUrls).toEqual(["https://example.com/studio"]);
      expect(second.dissectedUrls).toEqual([]);
      expect(dissectCalls).toHaveLength(1);
    } finally {
      if (prevKey === undefined) delete process.env.PALATE_NEBIUS_API_KEY;
      else process.env.PALATE_NEBIUS_API_KEY = prevKey;
      if (prevCap === undefined) delete process.env.PALATE_MAX_SPEND_USD;
      else process.env.PALATE_MAX_SPEND_USD = prevCap;
    }
  });

  it("exposes palate hook pre-edit|post-edit|prompt via CLI and stays fail-open on malformed JSON", async () => {
    const storeDir = makeTempDir("palate-hook-cli-");

    const promptCli = await runCli(
      [
        "hook",
        "prompt",
        "--payload",
        JSON.stringify({ prompt: "Build a docked sheet for light mode" })
      ],
      { storeDir }
    );
    expect(promptCli.exitCode).toBe(0);
    expect(promptCli.stdout).toContain("Palate Brief");

    const malformedCli = await runCli(["hook", "pre-edit", "--payload", "{not-json"], { storeDir });
    expect(malformedCli.exitCode).toBe(0);
  });

  it("pairs pending DOM snapshots automatically during background watcher transcript scans", async () => {
    const storeDir = makeTempDir("palate-hook-watch-pair-store-");
    const sessionDir = makeTempDir("palate-hook-watch-pair-sess-");

    const beforeObs = await captureRenderedObservation(
      { html: DEFECTIVE_HTML },
      { settleMs: 100, probeMobile: false, probeInteractiveStates: false }
    );
    const afterObs = await captureRenderedObservation(
      { html: CLEAN_HTML },
      { settleMs: 100, probeMobile: false, probeInteractiveStates: false }
    );

    const snapDir = join(storeDir, "pending-snapshots");
    mkdirSync(snapDir, { recursive: true });
    writeFileSync(
      join(snapDir, "snap-2026-12-18T10-00-00-000Z-before.json"),
      JSON.stringify({
        id: beforeObs.id,
        capturedAt: "2026-12-18T10:00:00.000Z",
        phase: "pre-edit",
        url: "http://127.0.0.1:4173",
        observation: beforeObs
      })
    );
    writeFileSync(
      join(snapDir, "snap-2026-12-18T10-06-00-000Z-after.json"),
      JSON.stringify({
        id: afterObs.id,
        capturedAt: "2026-12-18T10:06:00.000Z",
        phase: "post-edit",
        url: "http://127.0.0.1:4173",
        observation: afterObs
      })
    );

    writeFileSync(
      join(sessionDir, "chat.jsonl"),
      [
        JSON.stringify({
          id: "w1",
          timestamp: "2026-12-18T09:55:00.000Z",
          role: "user",
          content: "Build a top toolbar."
        }),
        JSON.stringify({
          id: "w2",
          timestamp: "2026-12-18T10:03:00.000Z",
          role: "user",
          content: "Remove the em dash and make those buttons the same height.",
          touchedUiFiles: ["src/Toolbar.tsx"]
        })
      ].join("\n") + "\n"
    );

    const scan = scanSessionDirectory({ sessionDir, storeDir });
    expect(scan.trajectoriesRecorded).toBe(1);

    const store = new PalateStore(storeDir);
    try {
      const trajs = store.listTrajectories();
      expect(trajs).toHaveLength(1);
      expect(trajs[0]!.beforeRejected).not.toBeNull();
      expect(trajs[0]!.afterKept).not.toBeNull();
      const kinds = store.listChecks({ activeOnly: true }).map((c) => c.kind);
      expect(kinds).toEqual(expect.arrayContaining(["row_same_size", "no_em_dash"]));
    } finally {
      store.close();
    }
  }, 15_000);
});
