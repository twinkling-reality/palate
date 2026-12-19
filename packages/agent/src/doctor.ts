import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { TASTE_AXIS_IDS, type TasteAxisId } from "@palate/ir";
import {
  inspectStoreHealth,
  resolveGlobalStoreDir,
  type StoreHealthAxisSummary,
  type StoreHealthReport
} from "@palate/store";
import { findChromeBinary } from "@palate/dissect";
import { MODEL_PROVIDER_PRESETS } from "./critic.js";
import { discoverCodingAgents, type CodingAgentId } from "./init.js";
import { resolveRepoRoot } from "./workspace.js";

const execFileAsync = promisify(execFile);

export type DoctorExecFileFn = (
  file: string,
  args: readonly string[]
) => Promise<{ stdout: string; stderr: string }>;

export type DoctorLoopbackProbeFn = (baseUrl: string, timeoutMs: number) => Promise<boolean>;

export interface PalateDoctorOptions {
  repoRoot?: string;
  storeDir?: string;
  globalStoreDir?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  skipLocalProbe?: boolean;
  localProbeTimeoutMs?: number;
  chromeBinary?: string | null;
  probeExecFile?: DoctorExecFileFn;
  probeLoopback?: DoctorLoopbackProbeFn;
}

export interface DoctorAgentStatus {
  agent: CodingAgentId;
  detected: boolean;
  wired: boolean;
  configPaths: string[];
  detail: string;
}

export interface PalateDoctorReport {
  ok: boolean;
  checkedAt: string;
  repoRoot: string;
  workspaceStore: StoreHealthReport;
  globalStore: StoreHealthReport;
  runtimes: {
    chromium: {
      available: boolean;
      path: string | null;
    };
    ffmpeg: {
      available: boolean;
      version: string | null;
    };
    localOllama: {
      url: string;
      reachable: boolean;
    };
    localMlx: {
      url: string;
      reachable: boolean;
    };
  };
  agents: DoctorAgentStatus[];
  regimes: {
    count: number;
    byKey: Record<string, number>;
  };
  posterior: {
    source: "workspace" | "global" | "uninitialized";
    totalComparisons: number;
    meanCertainty: number;
    byAxis: Record<TasteAxisId, StoreHealthAxisSummary>;
  };
  spend: {
    remoteSpendUsd: number;
    maxSpendUsd: number;
    remainingUsd: number;
    withinBudget: boolean;
  };
  remediations: string[];
}

async function defaultProbeLoopback(baseUrl: string, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
      method: "GET",
      signal: controller.signal
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function defaultExecFile(
  file: string,
  args: readonly string[]
): Promise<{ stdout: string; stderr: string }> {
  const res = await execFileAsync(file, [...args], { timeout: 1500 });
  return { stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? "") };
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function hasPalateMcpJson(filePath: string): boolean {
  const doc = readJsonSafe(filePath);
  if (!doc) return false;
  const servers = doc.mcpServers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return false;
  return Boolean((servers as Record<string, unknown>).palate);
}

function inspectAgentsReadOnly(homeDir: string, repoRoot: string): DoctorAgentStatus[] {
  const detectedSet = new Set(discoverCodingAgents(homeDir, repoRoot));
  const agents: CodingAgentId[] = ["claude_code", "cursor", "codex", "antigravity"];
  const results: DoctorAgentStatus[] = [];

  for (const agent of agents) {
    const detected = detectedSet.has(agent);
    if (agent === "claude_code") {
      const mcpPath = join(homeDir, ".claude.json");
      const settingsPath = join(homeDir, ".claude", "settings.json");
      const mcpWired = hasPalateMcpJson(mcpPath);
      let hooksWired = false;
      const settingsDoc = readJsonSafe(settingsPath);
      if (settingsDoc?.hooks) {
        const serializedHooks = JSON.stringify(settingsDoc.hooks).toLowerCase();
        hooksWired = serializedHooks.includes("palate") && serializedHooks.includes("hook");
      }
      const wired = mcpWired || hooksWired;
      results.push({
        agent,
        detected,
        wired,
        configPaths: [mcpPath, settingsPath],
        detail: !detected
          ? "Not detected"
          : mcpWired && hooksWired
            ? "MCP and hooks wired"
            : mcpWired
              ? "MCP wired (hooks missing)"
              : hooksWired
                ? "Hooks wired (MCP missing)"
                : "Detected but not wired"
      });
    } else if (agent === "cursor") {
      const mcpPath = join(homeDir, ".cursor", "mcp.json");
      const rulePath = join(repoRoot, ".cursor", "rules", "palate.mdc");
      const mcpWired = hasPalateMcpJson(mcpPath);
      const ruleWired = existsSync(rulePath);
      const wired = mcpWired || ruleWired;
      results.push({
        agent,
        detected,
        wired,
        configPaths: [mcpPath, rulePath],
        detail: !detected
          ? "Not detected"
          : mcpWired && ruleWired
            ? "MCP and project rule wired"
            : mcpWired
              ? "MCP wired (workspace palate.mdc missing)"
              : ruleWired
                ? "Workspace rule wired (MCP missing)"
                : "Detected but not wired"
      });
    } else if (agent === "codex") {
      const configPath = join(homeDir, ".codex", "config.toml");
      let wired = false;
      if (existsSync(configPath)) {
        try {
          wired = /\[mcp_servers\.palate\]/.test(readFileSync(configPath, "utf8"));
        } catch {
          wired = false;
        }
      }
      results.push({
        agent,
        detected,
        wired,
        configPaths: [configPath],
        detail: !detected
          ? "Not detected"
          : wired
            ? "MCP configured in config.toml"
            : "Detected but not wired"
      });
    } else {
      const configPath = join(homeDir, ".gemini", "antigravity", "mcp_config.json");
      const wired = hasPalateMcpJson(configPath);
      results.push({
        agent,
        detected,
        wired,
        configPaths: [configPath],
        detail: !detected
          ? "Not detected"
          : wired
            ? "MCP configured in mcp_config.json"
            : "Detected but not wired"
      });
    }
  }

  return results;
}

function resolveSpendCap(env: NodeJS.ProcessEnv): number {
  const raw = Number(env.PALATE_MAX_SPEND_USD ?? "0");
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
}

function shouldInspectRealHomeGlobal(options: PalateDoctorOptions, env: NodeJS.ProcessEnv): boolean {
  if (options.globalStoreDir || options.homeDir) return true;
  if (env.PALATE_GLOBAL_STORE_DIR && env.PALATE_GLOBAL_STORE_DIR.trim().length > 0) return true;
  if (env.VITEST) return false;
  return true;
}

export async function runPalateDoctor(
  options: PalateDoctorOptions = {}
): Promise<PalateDoctorReport> {
  const env = options.env ?? process.env;
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : resolveRepoRoot();
  const homeDir = options.homeDir ? resolve(options.homeDir) : homedir();
  const workspaceStoreDir = options.storeDir
    ? resolve(options.storeDir)
    : join(repoRoot, ".palate", "store");
  const globalStoreDir = shouldInspectRealHomeGlobal(options, env)
    ? resolveGlobalStoreDir({
        globalStoreDir: options.globalStoreDir,
        homeDir: options.homeDir,
        env
      })
    : join(workspaceStoreDir, "__unconfigured_global__");

  const workspaceStore = inspectStoreHealth(workspaceStoreDir);
  const globalStore =
    resolve(globalStoreDir) === resolve(workspaceStoreDir)
      ? workspaceStore
      : inspectStoreHealth(globalStoreDir);

  const chromePath =
    options.chromeBinary !== undefined ? options.chromeBinary : findChromeBinary();

  const execFn = options.probeExecFile ?? defaultExecFile;
  let ffmpegAvailable = false;
  let ffmpegVersion: string | null = null;
  try {
    const out = await execFn("ffmpeg", ["-version"]);
    const firstLine = (out.stdout || out.stderr).split(/\r?\n/)[0]?.trim() ?? "";
    ffmpegAvailable = firstLine.length > 0;
    ffmpegVersion = firstLine || null;
  } catch {
    ffmpegAvailable = false;
    ffmpegVersion = null;
  }

  const timeoutMs = Math.max(40, Math.min(500, options.localProbeTimeoutMs ?? 150));
  const probeLoopback = options.probeLoopback ?? defaultProbeLoopback;
  const ollamaUrl = MODEL_PROVIDER_PRESETS["local-ollama"].baseUrl;
  const mlxUrl = MODEL_PROVIDER_PRESETS["local-mlx"].baseUrl;

  let ollamaReachable = false;
  let mlxReachable = false;
  if (!options.skipLocalProbe) {
    [ollamaReachable, mlxReachable] = await Promise.all([
      probeLoopback(ollamaUrl, timeoutMs),
      probeLoopback(mlxUrl, timeoutMs)
    ]);
  }

  const agents = inspectAgentsReadOnly(homeDir, repoRoot);

  // Merge active regimes across workspace and global stores
  const mergedRegimes: Record<string, number> = {};
  for (const [k, v] of Object.entries(globalStore.regimes.byKey)) {
    mergedRegimes[k] = (mergedRegimes[k] ?? 0) + v;
  }
  if (resolve(globalStoreDir) !== resolve(workspaceStoreDir)) {
    for (const [k, v] of Object.entries(workspaceStore.regimes.byKey)) {
      mergedRegimes[k] = (mergedRegimes[k] ?? 0) + v;
    }
  }

  // Prefer workspace posterior when initialized, otherwise fall back to global posterior
  const posteriorSource: "workspace" | "global" | "uninitialized" = workspaceStore.posterior
    .initialized
    ? "workspace"
    : globalStore.posterior.initialized
      ? "global"
      : "uninitialized";
  const chosenPosterior =
    posteriorSource === "workspace" ? workspaceStore.posterior : globalStore.posterior;

  const remoteSpendUsd = Number(
    (
      workspaceStore.modelUsage.remoteSpendUsd +
      (resolve(globalStoreDir) === resolve(workspaceStoreDir)
        ? 0
        : globalStore.modelUsage.remoteSpendUsd)
    ).toFixed(6)
  );
  const maxSpendUsd = resolveSpendCap(env);
  const remainingUsd = Number(Math.max(0, maxSpendUsd - remoteSpendUsd).toFixed(6));
  const withinBudget = maxSpendUsd === 0 ? remoteSpendUsd === 0 : remoteSpendUsd <= maxSpendUsd;

  const remediations: string[] = [];

  if (workspaceStore.exists && !workspaceStore.integrity.ok) {
    remediations.push(
      `Workspace ledger hash chain failed at seq ${workspaceStore.integrity.brokenAtSeq ?? "?"} (index ${workspaceStore.integrity.brokenAtIndex ?? "?"}): ${workspaceStore.integrity.reason ?? "tampered event"}. Restore from a clean backup or inspect ledger.jsonl before recording new events.`
    );
  }
  if (
    resolve(globalStoreDir) !== resolve(workspaceStoreDir) &&
    globalStore.exists &&
    !globalStore.integrity.ok
  ) {
    remediations.push(
      `Global ledger hash chain failed at seq ${globalStore.integrity.brokenAtSeq ?? "?"} (index ${globalStore.integrity.brokenAtIndex ?? "?"}): ${globalStore.integrity.reason ?? "tampered event"}. Restore from a clean backup before merging global taste.`
    );
  }
  if (!workspaceStore.exists && !globalStore.exists) {
    remediations.push(
      "No local SQLite ledger found yet. Run `palate init` in this workspace or `palate init --global` to create your owner store."
    );
  }
  if (!chromePath) {
    remediations.push(
      "Chrome or Chromium was not found. Install Chrome/Chromium or set PALATE_CHROME to enable live URL dissection, render verification, and palate fix."
    );
  }
  if (!ffmpegAvailable) {
    remediations.push(
      "Optional ffmpeg binary not detected. Install ffmpeg to measure real audio LUFS and silence gaps (structured fallback remains active)."
    );
  }
  const unwiredAgents = agents.filter((a) => a.detected && !a.wired);
  if (unwiredAgents.length > 0) {
    remediations.push(
      `Detected coding agents without Palate MCP wiring (${unwiredAgents.map((a) => a.agent).join(", ")}). Run \`palate init\` to wire them with timestamped backups.`
    );
  }
  if (maxSpendUsd === 0 && !ollamaReachable && !mlxReachable) {
    remediations.push(
      "Running strictly offline at $0 (Tier 0 deterministic checks active). Start Ollama/MLX locally or set PALATE_MAX_SPEND_USD to enable Tier 1/2 subjective escalation."
    );
  } else if (maxSpendUsd > 0 && !withinBudget) {
    remediations.push(
      `Cumulative remote spend ($${remoteSpendUsd.toFixed(4)}) reached PALATE_MAX_SPEND_USD ($${maxSpendUsd.toFixed(2)}). Tier 1/2 remote calls are paused and Palate falls back to $0 offline verification.`
    );
  }

  const ok =
    (!workspaceStore.exists || workspaceStore.integrity.ok) &&
    (!globalStore.exists || globalStore.integrity.ok);

  return {
    ok,
    checkedAt: new Date().toISOString(),
    repoRoot,
    workspaceStore,
    globalStore,
    runtimes: {
      chromium: {
        available: Boolean(chromePath),
        path: chromePath
      },
      ffmpeg: {
        available: ffmpegAvailable,
        version: ffmpegVersion
      },
      localOllama: {
        url: ollamaUrl,
        reachable: ollamaReachable
      },
      localMlx: {
        url: mlxUrl,
        reachable: mlxReachable
      }
    },
    agents,
    regimes: {
      count: Object.keys(mergedRegimes).length,
      byKey: mergedRegimes
    },
    posterior: {
      source: posteriorSource,
      totalComparisons: chosenPosterior.totalComparisons,
      meanCertainty: chosenPosterior.meanCertainty,
      byAxis: chosenPosterior.byAxis
    },
    spend: {
      remoteSpendUsd,
      maxSpendUsd,
      remainingUsd,
      withinBudget
    },
    remediations
  };
}

export function formatPalateDoctorReport(report: PalateDoctorReport): string {
  const lines: string[] = [];
  lines.push(`Palate Doctor (${report.ok ? "HEALTHY" : "INTEGRITY FAILURE"})`);
  lines.push("");

  const formatStore = (label: string, s: StoreHealthReport) => {
    if (!s.exists) {
      lines.push(`${label}: not initialized (${s.storeDir})`);
      return;
    }
    const chainStatus = s.integrity.ok
      ? `OK (${s.events} events)`
      : `BROKEN at seq ${s.integrity.brokenAtSeq ?? "?"} / index ${s.integrity.brokenAtIndex ?? "?"} (${s.integrity.reason ?? "hash mismatch"})`;
    lines.push(`${label}: ${s.storeDir}`);
    lines.push(`  Hash chain: ${chainStatus}`);
    lines.push(
      `  Trajectories: ${s.trajectories.active} active, ${s.trajectories.superseded} superseded (${s.regimes.count} regimes)`
    );
    lines.push(
      `  Checks: ${s.checks.active} active, ${s.checks.narrowed} narrowed, ${s.checks.detached} detached`
    );
  };

  formatStore("Workspace store", report.workspaceStore);
  formatStore("Global store", report.globalStore);

  lines.push("");
  lines.push("Runtimes:");
  lines.push(
    `  Chromium: ${report.runtimes.chromium.available ? `available (${report.runtimes.chromium.path})` : "missing"}`
  );
  lines.push(
    `  ffmpeg: ${report.runtimes.ffmpeg.available ? "available" : "not found (optional)"}`
  );
  lines.push(
    `  Local Ollama: ${report.runtimes.localOllama.reachable ? "reachable" : "offline"} (${report.runtimes.localOllama.url})`
  );
  lines.push(
    `  Local MLX: ${report.runtimes.localMlx.reachable ? "reachable" : "offline"} (${report.runtimes.localMlx.url})`
  );

  lines.push("");
  lines.push("Coding agents (read-only):");
  for (const agent of report.agents) {
    lines.push(`  ${agent.agent}: ${agent.detail}`);
  }

  lines.push("");
  lines.push(
    `Active regimes: ${report.regimes.count}${report.regimes.count > 0 ? ` (${Object.keys(report.regimes.byKey).join(", ")})` : ""}`
  );
  lines.push(
    `Posterior certainty (${report.posterior.source}): ${(report.posterior.meanCertainty * 100).toFixed(1)}% mean across ${TASTE_AXIS_IDS.length} axes (${report.posterior.totalComparisons} comparisons)`
  );
  lines.push(
    `Remote model spend: $${report.spend.remoteSpendUsd.toFixed(4)} / $${report.spend.maxSpendUsd.toFixed(2)} cap`
  );

  if (report.remediations.length > 0) {
    lines.push("");
    lines.push("Remediation notes:");
    for (const note of report.remediations) {
      lines.push(`  - ${note}`);
    }
  }

  return lines.join("\n");
}
