import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PalateStore } from "@palate/store";
import { runPalateInit } from "../src/init.js";
import {
  generateLaunchdPlist,
  generateSystemdUnit,
  getDaemonStatus,
  installDaemon,
  readDaemonLogs,
  stopDaemon
} from "../src/daemon.js";
import { runCli } from "../src/cli.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Track A: palate init one-command zero-friction onboarding", () => {
  it("performs zero mutations on --dry-run while reporting detected agents, skills, sessions, and tokens", () => {
    const fakeHome = makeTempDir("palate-init-home-dry-");
    const fakeRepo = makeTempDir("palate-init-repo-dry-");

    // Seed installed coding agent configs
    writeFileSync(join(fakeHome, ".claude.json"), JSON.stringify({ mcpServers: {} }, null, 2));
    mkdirSync(join(fakeHome, ".claude", "projects", "proj-a"), { recursive: true });
    mkdirSync(join(fakeHome, ".cursor"), { recursive: true });
    mkdirSync(join(fakeHome, ".codex"), { recursive: true });
    mkdirSync(join(fakeHome, ".gemini", "antigravity"), { recursive: true });

    // Seed workspace skill/rule file and CSS tokens
    writeFileSync(
      join(fakeRepo, "AGENTS.md"),
      "# Rules\n- Never use em dashes in UI copy.\n- Avoid drop shadows on flat docked sheets.\n"
    );
    mkdirSync(join(fakeRepo, "src"), { recursive: true });
    writeFileSync(
      join(fakeRepo, "src", "app.css"),
      ":root { background: #eaeaea; color: #050505; } .btn { border-radius: 8px; padding: 8px; box-shadow: 0 2px 8px rgba(0,0,0,0.2); }"
    );

    // Seed a synthetic coding-agent JSONL session transcript
    const sessionFile = join(fakeHome, ".claude", "projects", "proj-a", "session-1.jsonl");
    writeFileSync(
      sessionFile,
      [
        JSON.stringify({
          id: "t1",
          timestamp: "2026-12-18T10:00:00.000Z",
          role: "user",
          content: "Build a clean docked sheet component."
        }),
        JSON.stringify({
          id: "t2",
          timestamp: "2026-12-18T10:05:00.000Z",
          role: "user",
          content: "Remove the drop shadow and put Clear and Done on the same bottom axis.",
          touchedUiFiles: ["src/Sheet.tsx"]
        })
      ].join("\n") + "\n"
    );

    const claudeBefore = readFileSync(join(fakeHome, ".claude.json"), "utf8");

    const res = runPalateInit({
      repoRoot: fakeRepo,
      homeDir: fakeHome,
      dryRun: true
    });

    expect(res.dryRun).toBe(true);
    expect(res.agentsDetected).toEqual(
      expect.arrayContaining(["claude_code", "cursor", "codex", "antigravity"])
    );
    expect(res.skillsDiscovered.length).toBeGreaterThanOrEqual(1);
    expect(res.sessionDirsDiscovered.length).toBeGreaterThanOrEqual(1);
    expect(res.repoTokensDetected).toBe(true);
    expect(res.backupsCreated).toHaveLength(0);

    // Zero filesystem mutation on dry-run
    expect(existsSync(join(fakeRepo, ".palate", "store", "palate.db"))).toBe(false);
    expect(existsSync(join(fakeRepo, ".gitignore"))).toBe(false);
    expect(readFileSync(join(fakeHome, ".claude.json"), "utf8")).toBe(claudeBefore);
    expect(existsSync(join(fakeHome, ".cursor", "mcp.json"))).toBe(false);
    expect(existsSync(join(fakeHome, ".codex", "config.toml"))).toBe(false);
    expect(existsSync(join(fakeHome, ".gemini", "antigravity", "mcp_config.json"))).toBe(false);
  });

  it("initializes store, updates .gitignore, wires agents with backups, ingests skills, backfills sessions, dissects repo tokens, and is idempotent", () => {
    const fakeHome = makeTempDir("palate-init-home-");
    const fakeRepo = makeTempDir("palate-init-repo-");

    // Existing agent configs with prior data that must be preserved
    writeFileSync(
      join(fakeHome, ".claude.json"),
      JSON.stringify({ mcpServers: { existing: { command: "echo" } } }, null, 2)
    );
    mkdirSync(join(fakeHome, ".claude", "projects", "demo"), { recursive: true });
    mkdirSync(join(fakeHome, ".cursor"), { recursive: true });
    writeFileSync(
      join(fakeHome, ".cursor", "mcp.json"),
      JSON.stringify({ mcpServers: { other: { command: "other" } } }, null, 2)
    );
    mkdirSync(join(fakeHome, ".codex"), { recursive: true });
    writeFileSync(join(fakeHome, ".codex", "config.toml"), 'model = "gpt-5"\n');
    mkdirSync(join(fakeHome, ".gemini", "antigravity"), { recursive: true });

    // Workspace files: .gitignore without .palate/store/, AGENTS.md + .cursor/rules + CSS with shadow (contradicts AGENTS.md)
    writeFileSync(join(fakeRepo, ".gitignore"), "node_modules/\ndist/\n");
    writeFileSync(
      join(fakeRepo, "AGENTS.md"),
      "# Project Rules\n- Never use em dashes in UI copy.\n- Never use drop shadows on surfaces.\n"
    );
    mkdirSync(join(fakeRepo, ".cursor", "rules"), { recursive: true });
    writeFileSync(
      join(fakeRepo, ".cursor", "rules", "style.mdc"),
      "- Avoid middle dots in navigation labels.\n- Honor prefers-reduced-motion for transitions.\n"
    );
    mkdirSync(join(fakeRepo, "src"), { recursive: true });
    writeFileSync(
      join(fakeRepo, "src", "styles.css"),
      [
        ":root { --bg: #eaeaea; --ink: #050505; --accent: #386a34; }",
        "body { font-family: 'Geist', sans-serif; font-size: 14px; background: #eaeaea; color: #050505; }",
        ".panel { border-radius: 12px; padding: 16px; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.14); }"
      ].join("\n")
    );

    // Session transcript
    const transcriptPath = join(fakeHome, ".claude", "projects", "demo", "conv.jsonl");
    const transcriptRaw =
      [
        JSON.stringify({
          id: "m1",
          timestamp: "2026-12-18T09:00:00.000Z",
          role: "user",
          content: "Scaffold a settings panel."
        }),
        JSON.stringify({
          id: "m2",
          timestamp: "2026-12-18T09:10:00.000Z",
          role: "user",
          content: "Remove the drop shadow and align the bottom buttons on one axis.",
          touchedUiFiles: ["src/Panel.tsx"]
        })
      ].join("\n") + "\n";
    writeFileSync(transcriptPath, transcriptRaw);

    const first = runPalateInit({
      repoRoot: fakeRepo,
      homeDir: fakeHome
    });

    expect(first.dryRun).toBe(false);
    expect(first.gitignoreUpdated).toBe(true);
    expect(readFileSync(join(fakeRepo, ".gitignore"), "utf8")).toContain(".palate/store/");
    expect(existsSync(join(fakeRepo, ".palate", "store", "palate.db"))).toBe(true);

    // Agent configs wired and backups created for pre-existing files
    expect(first.agentsWired).toEqual(
      expect.arrayContaining(["claude_code", "cursor", "codex", "antigravity"])
    );
    expect(first.backupsCreated.length).toBeGreaterThanOrEqual(3);
    for (const backup of first.backupsCreated) {
      expect(existsSync(backup)).toBe(true);
    }

    const claudeCfg = JSON.parse(readFileSync(join(fakeHome, ".claude.json"), "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(claudeCfg.mcpServers.existing).toBeDefined();
    expect(claudeCfg.mcpServers.palate).toBeDefined();

    const claudeSettings = JSON.parse(
      readFileSync(join(fakeHome, ".claude", "settings.json"), "utf8")
    ) as { hooks?: Record<string, unknown> };
    expect(claudeSettings.hooks).toBeDefined();

    const cursorCfg = JSON.parse(
      readFileSync(join(fakeHome, ".cursor", "mcp.json"), "utf8")
    ) as { mcpServers: Record<string, unknown> };
    expect(cursorCfg.mcpServers.other).toBeDefined();
    expect(cursorCfg.mcpServers.palate).toBeDefined();
    expect(existsSync(join(fakeRepo, ".cursor", "rules", "palate.mdc"))).toBe(true);

    const codexToml = readFileSync(join(fakeHome, ".codex", "config.toml"), "utf8");
    expect(codexToml).toContain('model = "gpt-5"');
    expect(codexToml).toContain("[mcp_servers.palate]");

    const agyCfg = JSON.parse(
      readFileSync(join(fakeHome, ".gemini", "antigravity", "mcp_config.json"), "utf8")
    ) as { mcpServers: Record<string, unknown> };
    expect(agyCfg.mcpServers.palate).toBeDefined();

    // Store populated with repo IR, skills, and backfilled session trajectory
    expect(first.systemsIndexed).toBeGreaterThanOrEqual(1);
    expect(first.skillsIngested).toBeGreaterThanOrEqual(2);
    expect(first.historicalTrajectoriesImported).toBe(1);
    expect(first.contradictionsFlagged).toBeGreaterThanOrEqual(1);

    // Original transcript untouched (strictly read-only)
    expect(readFileSync(transcriptPath, "utf8")).toBe(transcriptRaw);

    const store = new PalateStore(join(fakeRepo, ".palate", "store"));
    try {
      expect(store.listSources().length).toBeGreaterThanOrEqual(1);
      expect(store.listSkills().length).toBeGreaterThanOrEqual(2);
      expect(store.listTrajectories().length).toBe(1);
      expect(store.verifyLedgerIntegrity().ok).toBe(true);
    } finally {
      store.close();
    }

    // Second run is strictly idempotent: 0 new backups, 0 duplicate trajectories, 0 duplicate gitignore lines
    const second = runPalateInit({
      repoRoot: fakeRepo,
      homeDir: fakeHome
    });
    expect(second.gitignoreUpdated).toBe(false);
    expect(second.backupsCreated).toHaveLength(0);
    expect(second.historicalTrajectoriesImported).toBe(0);
    expect(second.agentsWired).toHaveLength(0);
  });

  it("supports --skip-agents via runCli palate init", async () => {
    const fakeHome = makeTempDir("palate-init-skip-home-");
    const fakeRepo = makeTempDir("palate-init-skip-repo-");
    writeFileSync(join(fakeHome, ".claude.json"), JSON.stringify({ mcpServers: {} }));
    writeFileSync(join(fakeRepo, "AGENTS.md"), "- Never use em dashes.\n");

    const res = await runCli(["init", "--skip-agents", "--home-dir", fakeHome], {
      repoRoot: fakeRepo,
      storeDir: join(fakeRepo, ".palate", "store")
    });
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("Palate initialized");
    const claudeAfter = JSON.parse(readFileSync(join(fakeHome, ".claude.json"), "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(claudeAfter.mcpServers.palate).toBeUndefined();
  });
});

describe("Track A: palate daemon background launchd and systemd manager", () => {
  it("generates valid launchd plist and systemd user unit targeting .palate/store/daemon.log", () => {
    const fakeRepo = makeTempDir("palate-daemon-gen-");
    const storeDir = join(fakeRepo, ".palate", "store");

    const plist = generateLaunchdPlist({
      repoRoot: fakeRepo,
      storeDir,
      intervalSeconds: 15,
      nodeBinary: "/usr/local/bin/node",
      cliEntry: join(fakeRepo, "packages", "agent", "src", "cli.ts")
    });
    expect(plist).toContain("<string>com.palate.watch</string>");
    expect(plist).toContain("<string>--interval</string>");
    expect(plist).toContain("<string>15</string>");
    expect(plist).toContain(join(storeDir, "daemon.log"));
    expect(plist).not.toContain("sh -c");
    expect(plist).not.toContain("zsh -c");

    const unit = generateSystemdUnit({
      repoRoot: fakeRepo,
      storeDir,
      intervalSeconds: 15,
      nodeBinary: "/usr/bin/node",
      cliEntry: join(fakeRepo, "packages", "agent", "src", "cli.ts")
    });
    expect(unit).toContain("[Unit]");
    expect(unit).toContain("[Service]");
    expect(unit).toContain("--interval 15");
    expect(unit).toContain(join(storeDir, "daemon.log"));
  });

  it("installs, reports status, tails logs, and stops cleanly in an isolated temp home without mutating real LaunchAgents", () => {
    const fakeHome = makeTempDir("palate-daemon-home-");
    const fakeRepo = makeTempDir("palate-daemon-repo-");
    const storeDir = join(fakeRepo, ".palate", "store");

    // Dry-run writes nothing
    const dryRes = installDaemon({
      repoRoot: fakeRepo,
      storeDir,
      homeDir: fakeHome,
      platform: "darwin",
      intervalSeconds: 15,
      dryRun: true,
      skipServiceControl: true
    });
    expect(dryRes.dryRun).toBe(true);
    expect(existsSync(dryRes.configPath)).toBe(false);

    // Real install into isolated fakeHome
    const installed = installDaemon({
      repoRoot: fakeRepo,
      storeDir,
      homeDir: fakeHome,
      platform: "darwin",
      intervalSeconds: 15,
      skipServiceControl: true
    });
    expect(installed.installed).toBe(true);
    expect(existsSync(installed.configPath)).toBe(true);
    expect(installed.logPath).toBe(join(storeDir, "daemon.log"));

    // Status reflects installed config
    const status = getDaemonStatus({
      repoRoot: fakeRepo,
      storeDir,
      homeDir: fakeHome,
      platform: "darwin",
      skipServiceControl: true
    });
    expect(status.installed).toBe(true);
    expect(status.configPath).toBe(installed.configPath);

    // Write sample log lines inside gitignored store dir and read via readDaemonLogs
    mkdirSync(storeDir, { recursive: true });
    writeFileSync(installed.logPath, "line-1\nline-2\nline-3\n", "utf8");
    const logText = readDaemonLogs(storeDir, 2);
    expect(logText.trim()).toBe("line-2\nline-3");

    // Stop updates cleanly
    const stopped = stopDaemon({
      repoRoot: fakeRepo,
      storeDir,
      homeDir: fakeHome,
      platform: "darwin",
      skipServiceControl: true
    });
    expect(stopped.stopped).toBe(true);

    // Ensure backup is created if plist changes on re-install with new interval
    const updated = installDaemon({
      repoRoot: fakeRepo,
      storeDir,
      homeDir: fakeHome,
      platform: "darwin",
      intervalSeconds: 30,
      skipServiceControl: true
    });
    expect(updated.backupPath).toBeTruthy();
    expect(existsSync(updated.backupPath!)).toBe(true);
    const launchAgentsFiles = readdirSync(join(fakeHome, "Library", "LaunchAgents"));
    expect(launchAgentsFiles.some((f) => f.includes(".palate-backup."))).toBe(true);
  });

  it("exposes palate daemon install/status/logs/stop through runCli with isolated homeDir", async () => {
    const fakeHome = makeTempDir("palate-daemon-cli-home-");
    const fakeRepo = makeTempDir("palate-daemon-cli-repo-");
    const storeDir = join(fakeRepo, ".palate", "store");

    const inst = await runCli(
      ["daemon", "install", "--home-dir", fakeHome, "--platform", "linux", "--interval", "15", "--skip-service-control"],
      { repoRoot: fakeRepo, storeDir }
    );
    expect(inst.exitCode).toBe(0);
    expect(inst.stdout).toContain("palate-watch.service");

    const st = await runCli(
      ["daemon", "status", "--home-dir", fakeHome, "--platform", "linux", "--skip-service-control"],
      { repoRoot: fakeRepo, storeDir }
    );
    expect(st.exitCode).toBe(0);
    expect(JSON.parse(st.stdout).installed).toBe(true);

    const logs = await runCli(["daemon", "logs", "--lines", "10"], { repoRoot: fakeRepo, storeDir });
    expect(logs.exitCode).toBe(0);

    const stopped = await runCli(
      ["daemon", "stop", "--home-dir", fakeHome, "--platform", "linux", "--skip-service-control"],
      { repoRoot: fakeRepo, storeDir }
    );
    expect(stopped.exitCode).toBe(0);
    expect(JSON.parse(stopped.stdout).stopped).toBe(true);
  });
});
