import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { PreferenceTrajectory } from "@palate/ir";
import { PalateStore } from "@palate/store";
import { runPalateDoctor, formatPalateDoctorReport } from "../src/doctor.js";
import { runCli } from "../src/cli.js";
import { runPalateInit } from "../src/init.js";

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

function makeTraj(id: string, polarity: "light" | "dark", densityBand: "airy" | "dense"): PreferenceTrajectory {
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: "2026-12-18T12:00:00.000Z",
    source: { kind: "owner_correction", confidence: 1 },
    context: {
      productType: polarity === "dark" ? "pro_workbench" : "editorial_gallery",
      platform: "web",
      surface: "docked_sheet",
      formFactor: "laptop",
      occasion: "inspect",
      medium: "web_dom",
      polarity,
      densityBand
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: "Before layout had noisy borders.",
    afterSummary: "After layout used clean spacing.",
    diff: null,
    ownerWords: "Keep docked surfaces calm and flat.",
    scope: { level: "platform", platform: "web", surface: "docked_sheet" },
    ontologyTags: ["layout.space"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: []
  };
}

describe("Track 1: palate doctor diagnostics and ledger integrity verification", () => {
  it("reports healthy workspace and global stores, agent wiring, runtime probes, regimes, posterior, and spend budget", async () => {
    const homeDir = makeTempDir("palate-doc-home-");
    const repoRoot = makeTempDir("palate-doc-repo-");
    const globalStoreDir = join(homeDir, ".palate", "store");
    const workspaceStoreDir = join(repoRoot, ".palate", "store");

    // Simulate Claude Code + Codex presence and wire via palate init
    mkdirSync(join(homeDir, ".claude"), { recursive: true });
    writeFileSync(join(homeDir, ".claude.json"), JSON.stringify({ mcpServers: {} }), "utf8");
    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    writeFileSync(join(repoRoot, ".gitignore"), "node_modules/\n", "utf8");

    runPalateInit({
      repoRoot,
      storeDir: workspaceStoreDir,
      homeDir
    });

    const gStore = new PalateStore(globalStoreDir);
    gStore.recordTrajectory(makeTraj("traj:global:1", "light", "airy"), "owner");
    gStore.close();

    const wStore = new PalateStore(workspaceStoreDir);
    wStore.recordTrajectory(makeTraj("traj:ws:1", "dark", "dense"), "owner");
    wStore.recordModelUsage({
      tier: "tier1",
      preset: "nebius-nemotron-nano",
      model: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      operation: "review",
      promptTokens: 500,
      completionTokens: 100,
      estimatedCostUsd: 0.004,
      latencyMs: 120,
      isLocal: false
    });
    wStore.close();

    const report = await runPalateDoctor({
      repoRoot,
      storeDir: workspaceStoreDir,
      globalStoreDir,
      homeDir,
      env: { PALATE_MAX_SPEND_USD: "1.50" },
      chromeBinary: "/usr/bin/chromium",
      probeExecFile: async (file) => {
        if (file === "ffmpeg") return { stdout: "ffmpeg version 7.0", stderr: "" };
        throw new Error("not found");
      },
      probeLoopback: async (baseUrl) => baseUrl.includes("11434")
    });

    expect(report.ok).toBe(true);
    expect(report.workspaceStore.exists).toBe(true);
    expect(report.workspaceStore.integrity.ok).toBe(true);
    expect(report.globalStore.exists).toBe(true);
    expect(report.globalStore.integrity.ok).toBe(true);
    expect(report.runtimes.chromium.available).toBe(true);
    expect(report.runtimes.ffmpeg.available).toBe(true);
    expect(report.runtimes.localOllama.reachable).toBe(true);
    expect(report.runtimes.localMlx.reachable).toBe(false);

    const claude = report.agents.find((a) => a.agent === "claude_code")!;
    const codex = report.agents.find((a) => a.agent === "codex")!;
    expect(claude.detected).toBe(true);
    expect(claude.wired).toBe(true);
    expect(codex.detected).toBe(true);
    expect(codex.wired).toBe(true);

    expect(report.regimes.count).toBe(2);
    expect(report.spend.remoteSpendUsd).toBeCloseTo(0.004, 6);
    expect(report.spend.maxSpendUsd).toBe(1.5);
    expect(report.spend.withinBudget).toBe(true);

    const formatted = formatPalateDoctorReport(report);
    expect(formatted).toContain("Palate Doctor");
    expect(formatted).toContain("Hash chain: OK");
    expect(formatted.includes("\u2014")).toBe(false);
  });

  it("flags tampered ledger hash chains cleanly with exit code 1 in palate doctor CLI", async () => {
    const homeDir = makeTempDir("palate-doc-tamper-home-");
    const repoRoot = makeTempDir("palate-doc-tamper-repo-");
    const workspaceStoreDir = join(repoRoot, ".palate", "store");
    const globalStoreDir = join(homeDir, ".palate", "store");

    const wStore = new PalateStore(workspaceStoreDir);
    wStore.recordTrajectory(makeTraj("traj:tamper:1", "light", "airy"), "owner");
    wStore.close();

    const rawDb = new DatabaseSync(join(workspaceStoreDir, "palate.db"));
    rawDb
      .prepare("UPDATE ledger_events SET payload_json = ? WHERE seq = 1")
      .run(JSON.stringify({ corrupted: true }));
    rawDb.close();

    const cliRes = await runCli(
      [
        "doctor",
        "--json",
        "--home-dir",
        homeDir,
        "--global-store-dir",
        globalStoreDir,
        "--skip-local-probe"
      ],
      { repoRoot, storeDir: workspaceStoreDir }
    );

    expect(cliRes.exitCode).toBe(1);
    const parsed = JSON.parse(cliRes.stdout) as {
      ok: boolean;
      workspaceStore: { integrity: { ok: boolean; brokenAtSeq?: number; brokenAtIndex?: number } };
      remediations: string[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.workspaceStore.integrity.ok).toBe(false);
    expect(parsed.workspaceStore.integrity.brokenAtSeq).toBe(1);
    expect(parsed.workspaceStore.integrity.brokenAtIndex).toBe(0);
    expect(parsed.remediations.some((r) => r.toLowerCase().includes("hash chain"))).toBe(true);
    expect(cliRes.stdout.includes("\u2014")).toBe(false);

    // Non-Palate hooks in Claude settings.json must not falsely report claude_code as wired
    mkdirSync(join(homeDir, ".claude"), { recursive: true });
    writeFileSync(
      join(homeDir, ".claude", "settings.json"),
      JSON.stringify({ hooks: { PreToolUse: [{ command: "echo other-hook" }] } }),
      "utf8"
    );
    const nonPalateReport = await runPalateDoctor({
      repoRoot,
      storeDir: workspaceStoreDir,
      globalStoreDir,
      homeDir,
      skipLocalProbe: true
    });
    const claudeUnwired = nonPalateReport.agents.find((a) => a.agent === "claude_code")!;
    expect(claudeUnwired.detected).toBe(true);
    expect(claudeUnwired.wired).toBe(false);
  });
});
