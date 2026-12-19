import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { writeFileAtomicWithBackup } from "./init.js";

export type DaemonPlatform = "darwin" | "linux";

export interface DaemonConfigInput {
  repoRoot: string;
  storeDir?: string;
  homeDir?: string;
  platform?: DaemonPlatform;
  intervalSeconds?: number;
  nodeBinary?: string;
  cliEntry?: string;
  dryRun?: boolean;
  skipServiceControl?: boolean;
}

export interface DaemonInstallResult {
  platform: DaemonPlatform;
  installed: boolean;
  dryRun: boolean;
  label: string;
  configPath: string;
  logPath: string;
  backupPath: string | null;
  intervalSeconds: number;
  serviceLoaded: boolean;
  content: string;
}

export interface DaemonStatusResult {
  platform: DaemonPlatform;
  label: string;
  installed: boolean;
  running: boolean;
  configPath: string;
  logPath: string;
  logExists: boolean;
}

export interface DaemonStopResult {
  platform: DaemonPlatform;
  label: string;
  stopped: boolean;
  dryRun: boolean;
  configPath: string;
}

const LAUNCHD_LABEL = "com.palate.watch";
const SYSTEMD_SERVICE = "palate-watch.service";

function xmlEscape(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function resolvePlatform(explicit?: DaemonPlatform): DaemonPlatform {
  if (explicit) return explicit;
  return process.platform === "darwin" ? "darwin" : "linux";
}

function resolveDaemonPaths(options: DaemonConfigInput): {
  platform: DaemonPlatform;
  repoRoot: string;
  storeDir: string;
  homeDir: string;
  configPath: string;
  logPath: string;
  label: string;
} {
  const platform = resolvePlatform(options.platform);
  const repoRoot = resolve(options.repoRoot);
  const storeDir = options.storeDir ? resolve(options.storeDir) : join(repoRoot, ".palate", "store");
  const homeDir = options.homeDir ? resolve(options.homeDir) : homedir();
  const logPath = join(storeDir, "daemon.log");

  if (platform === "darwin") {
    return {
      platform,
      repoRoot,
      storeDir,
      homeDir,
      configPath: join(homeDir, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`),
      logPath,
      label: LAUNCHD_LABEL
    };
  }
  return {
    platform,
    repoRoot,
    storeDir,
    homeDir,
    configPath: join(homeDir, ".config", "systemd", "user", SYSTEMD_SERVICE),
    logPath,
    label: SYSTEMD_SERVICE
  };
}

function resolveCliProgramArgs(options: {
  repoRoot: string;
  storeDir: string;
  intervalSeconds: number;
  nodeBinary?: string;
  cliEntry?: string;
}): string[] {
  const nodeBin = options.nodeBinary ?? process.execPath;
  const distCli = join(options.repoRoot, "packages", "agent", "dist", "cli.js");
  const srcCli = join(options.repoRoot, "packages", "agent", "src", "cli.ts");
  const cliEntry = options.cliEntry ?? (existsSync(distCli) ? distCli : srcCli);
  const tsxCli = join(options.repoRoot, "node_modules", "tsx", "dist", "cli.mjs");

  const args: string[] = [nodeBin];
  if (cliEntry.endsWith(".ts") && existsSync(tsxCli)) {
    args.push(tsxCli, cliEntry);
  } else {
    args.push(cliEntry);
  }
  args.push(
    "watch",
    "--interval",
    String(options.intervalSeconds),
    "--store-dir",
    options.storeDir
  );
  return args;
}

export function generateLaunchdPlist(options: {
  repoRoot: string;
  storeDir: string;
  intervalSeconds?: number;
  nodeBinary?: string;
  cliEntry?: string;
}): string {
  const intervalSeconds = Math.max(2, Math.round(options.intervalSeconds ?? 15));
  const logPath = join(options.storeDir, "daemon.log");
  const programArgs = resolveCliProgramArgs({
    repoRoot: options.repoRoot,
    storeDir: options.storeDir,
    intervalSeconds,
    nodeBinary: options.nodeBinary,
    cliEntry: options.cliEntry
  });

  const argsXml = programArgs
    .map((arg) => `    <string>${xmlEscape(arg)}</string>`)
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${LAUNCHD_LABEL}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    argsXml,
    "  </array>",
    "  <key>WorkingDirectory</key>",
    `  <string>${xmlEscape(options.repoRoot)}</string>`,
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>StandardOutPath</key>",
    `  <string>${xmlEscape(logPath)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${xmlEscape(logPath)}</string>`,
    "</dict>",
    "</plist>",
    ""
  ].join("\n");
}

export function generateSystemdUnit(options: {
  repoRoot: string;
  storeDir: string;
  intervalSeconds?: number;
  nodeBinary?: string;
  cliEntry?: string;
}): string {
  const intervalSeconds = Math.max(2, Math.round(options.intervalSeconds ?? 15));
  const logPath = join(options.storeDir, "daemon.log");
  const programArgs = resolveCliProgramArgs({
    repoRoot: options.repoRoot,
    storeDir: options.storeDir,
    intervalSeconds,
    nodeBinary: options.nodeBinary,
    cliEntry: options.cliEntry
  });

  const execStart = programArgs
    .map((arg) => (/\s/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg))
    .join(" ");

  return [
    "[Unit]",
    "Description=Palate local taste session watcher",
    "After=default.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${options.repoRoot}`,
    `ExecStart=${execStart}`,
    "Restart=on-failure",
    "RestartSec=5",
    `StandardOutput=append:${logPath}`,
    `StandardError=append:${logPath}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    ""
  ].join("\n");
}

export function installDaemon(options: DaemonConfigInput): DaemonInstallResult {
  const paths = resolveDaemonPaths(options);
  const intervalSeconds = Math.max(2, Math.round(options.intervalSeconds ?? 15));
  const dryRun = Boolean(options.dryRun);

  const content =
    paths.platform === "darwin"
      ? generateLaunchdPlist({
          repoRoot: paths.repoRoot,
          storeDir: paths.storeDir,
          intervalSeconds,
          nodeBinary: options.nodeBinary,
          cliEntry: options.cliEntry
        })
      : generateSystemdUnit({
          repoRoot: paths.repoRoot,
          storeDir: paths.storeDir,
          intervalSeconds,
          nodeBinary: options.nodeBinary,
          cliEntry: options.cliEntry
        });

  if (dryRun) {
    return {
      platform: paths.platform,
      installed: false,
      dryRun: true,
      label: paths.label,
      configPath: paths.configPath,
      logPath: paths.logPath,
      backupPath: null,
      intervalSeconds,
      serviceLoaded: false,
      content
    };
  }

  mkdirSync(paths.storeDir, { recursive: true });
  const writeRes = writeFileAtomicWithBackup(paths.configPath, content);
  let serviceLoaded = false;

  if (!options.skipServiceControl) {
    try {
      if (paths.platform === "darwin") {
        execFileSync("launchctl", ["load", "-w", paths.configPath], {
          stdio: "ignore",
          timeout: 5000
        });
      } else {
        execFileSync("systemctl", ["--user", "daemon-reload"], {
          stdio: "ignore",
          timeout: 5000
        });
        execFileSync("systemctl", ["--user", "enable", "--now", SYSTEMD_SERVICE], {
          stdio: "ignore",
          timeout: 5000
        });
      }
      serviceLoaded = true;
    } catch {
      serviceLoaded = false;
    }
  }

  return {
    platform: paths.platform,
    installed: true,
    dryRun: false,
    label: paths.label,
    configPath: paths.configPath,
    logPath: paths.logPath,
    backupPath: writeRes.backupPath,
    intervalSeconds,
    serviceLoaded,
    content
  };
}

export function getDaemonStatus(options: DaemonConfigInput): DaemonStatusResult {
  const paths = resolveDaemonPaths(options);
  const installed = existsSync(paths.configPath);
  let running = false;

  if (installed && !options.skipServiceControl) {
    try {
      if (paths.platform === "darwin") {
        const out = execFileSync("launchctl", ["list", LAUNCHD_LABEL], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 3000
        });
        running = out.includes(LAUNCHD_LABEL);
      } else {
        const out = execFileSync("systemctl", ["--user", "is-active", SYSTEMD_SERVICE], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 3000
        });
        running = out.trim() === "active";
      }
    } catch {
      running = false;
    }
  }

  return {
    platform: paths.platform,
    label: paths.label,
    installed,
    running,
    configPath: paths.configPath,
    logPath: paths.logPath,
    logExists: existsSync(paths.logPath)
  };
}

export function readDaemonLogs(storeDir: string, maxLines = 50): string {
  const logPath = join(resolve(storeDir), "daemon.log");
  if (!existsSync(logPath)) {
    return "No daemon logs recorded yet.\n";
  }
  const lines = readFileSync(logPath, "utf8").split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  const tail = lines.slice(-Math.max(1, maxLines));
  return `${tail.join("\n")}\n`;
}

export function stopDaemon(options: DaemonConfigInput): DaemonStopResult {
  const paths = resolveDaemonPaths(options);
  const dryRun = Boolean(options.dryRun);

  if (dryRun) {
    return {
      platform: paths.platform,
      label: paths.label,
      stopped: false,
      dryRun: true,
      configPath: paths.configPath
    };
  }

  let stopped = true;
  if (!options.skipServiceControl && existsSync(paths.configPath)) {
    try {
      if (paths.platform === "darwin") {
        execFileSync("launchctl", ["unload", "-w", paths.configPath], {
          stdio: "ignore",
          timeout: 5000
        });
      } else {
        execFileSync("systemctl", ["--user", "stop", SYSTEMD_SERVICE], {
          stdio: "ignore",
          timeout: 5000
        });
      }
    } catch {
      stopped = false;
    }
  }

  return {
    platform: paths.platform,
    label: paths.label,
    stopped,
    dryRun: false,
    configPath: paths.configPath
  };
}
