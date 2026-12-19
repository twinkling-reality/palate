import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { DesignGraph } from "@palate/graph";
import { PalateStore, resolveGlobalStoreDir } from "@palate/store";
import {
  dissectRepo,
  dissectSkillFile,
  sanitizeIRForPublicExport,
  scanSessionDirectory
} from "@palate/dissect";

export type CodingAgentId = "claude_code" | "cursor" | "codex" | "antigravity";

export interface PalateInitOptions {
  repoRoot: string;
  storeDir?: string;
  globalStoreDir?: string;
  homeDir?: string;
  global?: boolean;
  dryRun?: boolean;
  skipAgents?: boolean;
  extraSessionDirs?: readonly string[];
  platform?: string;
}

export interface AgentWireAction {
  agent: CodingAgentId;
  configPath: string;
  status: "wired" | "unchanged" | "planned" | "skipped";
  backupPath: string | null;
}

export interface PalateInitResult {
  dryRun: boolean;
  repoRoot: string;
  storeDir: string;
  gitignoreUpdated: boolean;
  agentsDetected: CodingAgentId[];
  agentsWired: CodingAgentId[];
  agentActions: AgentWireAction[];
  backupsCreated: string[];
  skillsDiscovered: string[];
  skillsIngested: number;
  sessionDirsDiscovered: string[];
  historicalTrajectoriesImported: number;
  repoTokensDetected: boolean;
  systemsIndexed: number;
  checksActivated: number;
  contradictionsFlagged: number;
  summary: string;
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "coverage",
  ".palate",
  ".turbo",
  "vendor"
]);

const DESIGN_TOKEN_EXTS = new Set([
  ".css",
  ".scss",
  ".tsx",
  ".jsx",
  ".html",
  ".vue",
  ".svelte"
]);

const PALATE_MCP_ENTRY = {
  command: "pnpm",
  args: ["--filter", "@palate/agent", "exec", "tsx", "src/cli.ts", "mcp"]
};

const PALATE_HOOK_PREFIX = "pnpm --filter @palate/agent exec tsx src/cli.ts hook";

function formatBackupStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export function writeFileAtomicWithBackup(
  filePath: string,
  nextContent: string
): { changed: boolean; backupPath: string | null } {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });

  let backupPath: string | null = null;
  if (existsSync(filePath)) {
    const existing = readFileSync(filePath, "utf8");
    if (existing === nextContent) {
      return { changed: false, backupPath: null };
    }
    backupPath = `${filePath}.palate-backup.${formatBackupStamp()}`;
    const backupTmp = `${backupPath}.tmp.${process.pid}`;
    writeFileSync(backupTmp, existing, "utf8");
    renameSync(backupTmp, backupPath);
  }

  const tmpPath = `${filePath}.palate-tmp.${process.pid}`;
  writeFileSync(tmpPath, nextContent, "utf8");
  renameSync(tmpPath, filePath);

  return { changed: true, backupPath };
}

export function discoverCodingAgents(homeDir: string, repoRoot: string): CodingAgentId[] {
  const found: CodingAgentId[] = [];
  if (existsSync(join(homeDir, ".claude.json")) || existsSync(join(homeDir, ".claude"))) {
    found.push("claude_code");
  }
  if (existsSync(join(homeDir, ".cursor")) || existsSync(join(repoRoot, ".cursor"))) {
    found.push("cursor");
  }
  if (existsSync(join(homeDir, ".codex"))) {
    found.push("codex");
  }
  if (existsSync(join(homeDir, ".gemini", "antigravity"))) {
    found.push("antigravity");
  }
  return found;
}

export function discoverSessionDirectories(
  homeDir: string,
  extraSessionDirs: readonly string[] = []
): string[] {
  const candidates = [
    join(homeDir, ".claude", "projects"),
    join(homeDir, ".codex", "sessions"),
    join(homeDir, ".cursor", "sessions"),
    join(homeDir, ".gemini", "antigravity", "brain"),
    ...extraSessionDirs
  ];

  const found: string[] = [];
  const seen = new Set<string>();
  for (const dir of candidates) {
    const resolved = resolve(dir);
    if (seen.has(resolved) || !existsSync(resolved)) continue;
    try {
      const st = lstatSync(resolved);
      if (st.isSymbolicLink() || !st.isDirectory()) continue;
      seen.add(resolved);
      found.push(resolved);
    } catch {
      // Skip unreadable directory
    }
  }
  return found;
}

export function discoverWorkspaceSkillFiles(repoRoot: string): string[] {
  const discovered: string[] = [];
  const seen = new Set<string>();

  const addIfSafeFile = (fullPath: string) => {
    const resolved = resolve(fullPath);
    if (seen.has(resolved) || !existsSync(resolved)) return;
    try {
      const st = lstatSync(resolved);
      if (st.isSymbolicLink() || !st.isFile()) return;
      seen.add(resolved);
      discovered.push(resolved);
    } catch {
      // Skip unreadable file
    }
  };

  // Root instruction files
  addIfSafeFile(join(repoRoot, "AGENTS.md"));
  addIfSafeFile(join(repoRoot, "CLAUDE.md"));
  addIfSafeFile(join(repoRoot, "SKILL.md"));

  // .cursor/rules/*
  const cursorRulesDir = join(repoRoot, ".cursor", "rules");
  if (existsSync(cursorRulesDir)) {
    try {
      for (const entry of readdirSync(cursorRulesDir).sort()) {
        if (entry === "palate.mdc") continue;
        if (entry.endsWith(".md") || entry.endsWith(".mdc")) {
          addIfSafeFile(join(cursorRulesDir, entry));
        }
      }
    } catch {
      // Skip unreadable rules dir
    }
  }

  // Nested SKILL.md discovery (up to depth 4)
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || !existsSync(dir)) return;
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(full, depth + 1);
      } else if (st.isFile() && entry === "SKILL.md") {
        addIfSafeFile(full);
      }
    }
  };
  walk(repoRoot, 0);

  return discovered.sort();
}

export function hasRepoDesignTokens(repoRoot: string): boolean {
  const stack: Array<{ dir: string; depth: number }> = [{ dir: repoRoot, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 5) continue;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry) || entry.startsWith(".")) continue;
      const full = join(dir, entry);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        stack.push({ dir: full, depth: depth + 1 });
      } else if (st.isFile()) {
        const lower = entry.toLowerCase();
        if (
          DESIGN_TOKEN_EXTS.has(extname(lower)) ||
          /^tailwind\.config\.(js|ts|cjs|mjs)$/.test(lower)
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function readJsonRecord(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mergeJsonMcpServer(
  filePath: string,
  dryRun: boolean
): { changed: boolean; backupPath: string | null } {
  const doc = readJsonRecord(filePath);
  const existingServers =
    doc.mcpServers && typeof doc.mcpServers === "object" && !Array.isArray(doc.mcpServers)
      ? ({ ...(doc.mcpServers as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const currentPalate = existingServers.palate;
  const alreadyWired =
    currentPalate !== undefined &&
    JSON.stringify(currentPalate) === JSON.stringify(PALATE_MCP_ENTRY);

  if (alreadyWired) {
    return { changed: false, backupPath: null };
  }

  existingServers.palate = PALATE_MCP_ENTRY;
  const nextDoc = { ...doc, mcpServers: existingServers };
  const serialized = `${JSON.stringify(nextDoc, null, 2)}\n`;

  if (dryRun) {
    return { changed: true, backupPath: null };
  }
  return writeFileAtomicWithBackup(filePath, serialized);
}

function mergeClaudeHooks(
  settingsPath: string,
  dryRun: boolean
): { changed: boolean; backupPath: string | null } {
  const doc = readJsonRecord(settingsPath);
  const existingHooks =
    doc.hooks && typeof doc.hooks === "object" && !Array.isArray(doc.hooks)
      ? ({ ...(doc.hooks as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const desired: Record<string, { matcher: string; hooks: Array<{ type: string; command: string }> }> = {
    PreToolUse: {
      matcher: "Edit|Write|MultiEdit",
      hooks: [{ type: "command", command: `${PALATE_HOOK_PREFIX} pre-edit` }]
    },
    PostToolUse: {
      matcher: "Edit|Write|MultiEdit",
      hooks: [{ type: "command", command: `${PALATE_HOOK_PREFIX} post-edit` }]
    },
    UserPromptSubmit: {
      matcher: "*",
      hooks: [{ type: "command", command: `${PALATE_HOOK_PREFIX} prompt` }]
    }
  };

  let needsWrite = false;
  for (const [eventName, entry] of Object.entries(desired)) {
    const currentList = Array.isArray(existingHooks[eventName])
      ? ([...(existingHooks[eventName] as unknown[])] as unknown[])
      : [];
    const hasPalate = currentList.some((item) =>
      JSON.stringify(item).includes("src/cli.ts hook")
    );
    if (!hasPalate) {
      currentList.push(entry);
      existingHooks[eventName] = currentList;
      needsWrite = true;
    }
  }

  if (!needsWrite) {
    return { changed: false, backupPath: null };
  }

  const nextDoc = { ...doc, hooks: existingHooks };
  const serialized = `${JSON.stringify(nextDoc, null, 2)}\n`;
  if (dryRun) {
    return { changed: true, backupPath: null };
  }
  return writeFileAtomicWithBackup(settingsPath, serialized);
}

const PALATE_CURSOR_RULE = [
  "---",
  "description: Apply Palate personal taste memory and verification before UI or copy edits.",
  "alwaysApply: true",
  "---",
  "",
  "- Call `palate_get_brief` before building or modifying UI, typography, layout, or copy.",
  "- Call `palate_verify_render` on local renders before presenting changes.",
  "- Call `palate_record_trajectory` whenever the owner corrects a visual, layout, or copy detail.",
  ""
].join("\n");

function mergeCursorRuleFile(
  rulePath: string,
  dryRun: boolean
): { changed: boolean; backupPath: string | null } {
  if (existsSync(rulePath) && readFileSync(rulePath, "utf8") === PALATE_CURSOR_RULE) {
    return { changed: false, backupPath: null };
  }
  if (dryRun) {
    return { changed: true, backupPath: null };
  }
  return writeFileAtomicWithBackup(rulePath, PALATE_CURSOR_RULE);
}

function mergeCodexToml(
  configPath: string,
  dryRun: boolean
): { changed: boolean; backupPath: string | null } {
  const existing = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
  if (/\[mcp_servers\.palate\]/.test(existing)) {
    return { changed: false, backupPath: null };
  }

  const block = [
    "[mcp_servers.palate]",
    'command = "pnpm"',
    'args = ["--filter", "@palate/agent", "exec", "tsx", "src/cli.ts", "mcp"]'
  ].join("\n");

  const prefix = existing.length > 0 && !existing.endsWith("\n") ? `${existing}\n\n` : existing.length > 0 ? `${existing}\n` : "";
  const nextContent = `${prefix}${block}\n`;

  if (dryRun) {
    return { changed: true, backupPath: null };
  }
  return writeFileAtomicWithBackup(configPath, nextContent);
}

function ensureGitignoreIgnoresStore(
  repoRoot: string,
  dryRun: boolean
): { updated: boolean } {
  const gitignorePath = join(repoRoot, ".gitignore");
  const existing = existsSync(gitignorePath) ? readFileSync(gitignorePath, "utf8") : "";
  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  const alreadyIgnored = lines.some(
    (l) => l === ".palate/" || l === ".palate" || l === ".palate/store/" || l === ".palate/store"
  );
  if (alreadyIgnored) {
    return { updated: false };
  }
  if (dryRun) {
    return { updated: true };
  }
  const suffix = existing.length > 0 && !existing.endsWith("\n") ? "\n.palate/store/\n" : ".palate/store/\n";
  writeFileSync(gitignorePath, `${existing}${suffix}`, "utf8");
  return { updated: true };
}

export function formatInitSummary(res: PalateInitResult): string {
  const lines: string[] = [];
  lines.push(res.dryRun ? "Palate init dry-run preview (no files modified):" : "Palate initialized.");
  lines.push(`- Store: ${res.storeDir} (.gitignore ${res.gitignoreUpdated ? "updated" : "verified"})`);
  lines.push(
    `- Agents detected: ${res.agentsDetected.length > 0 ? res.agentsDetected.join(", ") : "none"} (wired: ${res.agentsWired.length > 0 ? res.agentsWired.join(", ") : "none"})`
  );
  lines.push(`- Systems indexed: ${res.systemsIndexed}`);
  lines.push(`- Skills ingested: ${res.skillsIngested} (discovered: ${res.skillsDiscovered.length})`);
  lines.push(`- Historical trajectories imported: ${res.historicalTrajectoriesImported}`);
  lines.push(`- Active checks: ${res.checksActivated}`);
  lines.push(`- Contradictions flagged: ${res.contradictionsFlagged}`);
  if (res.backupsCreated.length > 0) {
    lines.push(`- Config backups created: ${res.backupsCreated.length}`);
  }
  return lines.join("\n");
}

/**
 * One-command zero-friction Palate initializer:
 * 1. Initializes `.palate/store/palate.db` and verifies `.gitignore` ignores `.palate/store/`.
 * 2. Auto-detects Claude Code, Cursor, Codex, and Antigravity and idempotently wires MCP + hooks
 *    with atomic timestamped backups (unless `--dry-run` or `--skip-agents`).
 * 3. Discovers and ingests local skill/rule files (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*`, `SKILL.md`).
 * 4. Runs a safe read-only historical backfill over discovered coding-agent JSONL session directories.
 * 5. Auto-dissects the workspace's own CSS/Tailwind/HTML design tokens if present.
 */
export function runPalateInit(options: PalateInitOptions): PalateInitResult {
  const repoRoot = resolve(options.repoRoot);
  const homeDir = options.homeDir ? resolve(options.homeDir) : homedir();
  const isGlobal = Boolean(options.global);
  const storeDir = isGlobal
    ? resolveGlobalStoreDir({ globalStoreDir: options.globalStoreDir ?? options.storeDir, homeDir })
    : options.storeDir
      ? resolve(options.storeDir)
      : join(repoRoot, ".palate", "store");
  const dryRun = Boolean(options.dryRun);
  const skipAgents = Boolean(options.skipAgents);

  const gitignoreRes = isGlobal
    ? { updated: false }
    : ensureGitignoreIgnoresStore(repoRoot, dryRun);
  const agentsDetected = discoverCodingAgents(homeDir, repoRoot);
  const skillsDiscovered = isGlobal ? [] : discoverWorkspaceSkillFiles(repoRoot);
  const sessionDirsDiscovered = discoverSessionDirectories(homeDir, options.extraSessionDirs);
  const repoTokensDetected = isGlobal ? false : hasRepoDesignTokens(repoRoot);

  const agentActions: AgentWireAction[] = [];
  const agentsWiredSet = new Set<CodingAgentId>();
  const backupsCreated: string[] = [];

  for (const agent of agentsDetected) {
    if (skipAgents) {
      agentActions.push({
        agent,
        configPath: "",
        status: "skipped",
        backupPath: null
      });
      continue;
    }

    if (agent === "claude_code") {
      const mcpPath = join(homeDir, ".claude.json");
      const mcpRes = mergeJsonMcpServer(mcpPath, dryRun);
      if (mcpRes.backupPath) backupsCreated.push(mcpRes.backupPath);
      if (mcpRes.changed) agentsWiredSet.add("claude_code");
      agentActions.push({
        agent,
        configPath: mcpPath,
        status: dryRun ? (mcpRes.changed ? "planned" : "unchanged") : mcpRes.changed ? "wired" : "unchanged",
        backupPath: mcpRes.backupPath
      });

      const settingsPath = join(homeDir, ".claude", "settings.json");
      const hookRes = mergeClaudeHooks(settingsPath, dryRun);
      if (hookRes.backupPath) backupsCreated.push(hookRes.backupPath);
      if (hookRes.changed) agentsWiredSet.add("claude_code");
      agentActions.push({
        agent,
        configPath: settingsPath,
        status: dryRun ? (hookRes.changed ? "planned" : "unchanged") : hookRes.changed ? "wired" : "unchanged",
        backupPath: hookRes.backupPath
      });
    } else if (agent === "cursor") {
      const cursorMcpPath = join(homeDir, ".cursor", "mcp.json");
      const res = mergeJsonMcpServer(cursorMcpPath, dryRun);
      if (res.backupPath) backupsCreated.push(res.backupPath);
      if (res.changed) agentsWiredSet.add("cursor");
      agentActions.push({
        agent,
        configPath: cursorMcpPath,
        status: dryRun ? (res.changed ? "planned" : "unchanged") : res.changed ? "wired" : "unchanged",
        backupPath: res.backupPath
      });

      const cursorRulePath = join(repoRoot, ".cursor", "rules", "palate.mdc");
      const ruleRes = mergeCursorRuleFile(cursorRulePath, dryRun);
      if (ruleRes.backupPath) backupsCreated.push(ruleRes.backupPath);
      if (ruleRes.changed) agentsWiredSet.add("cursor");
      agentActions.push({
        agent,
        configPath: cursorRulePath,
        status: dryRun ? (ruleRes.changed ? "planned" : "unchanged") : ruleRes.changed ? "wired" : "unchanged",
        backupPath: ruleRes.backupPath
      });
    } else if (agent === "codex") {
      const codexPath = join(homeDir, ".codex", "config.toml");
      const res = mergeCodexToml(codexPath, dryRun);
      if (res.backupPath) backupsCreated.push(res.backupPath);
      if (res.changed) agentsWiredSet.add("codex");
      agentActions.push({
        agent,
        configPath: codexPath,
        status: dryRun ? (res.changed ? "planned" : "unchanged") : res.changed ? "wired" : "unchanged",
        backupPath: res.backupPath
      });
    } else if (agent === "antigravity") {
      const agyPath = join(homeDir, ".gemini", "antigravity", "mcp_config.json");
      const res = mergeJsonMcpServer(agyPath, dryRun);
      if (res.backupPath) backupsCreated.push(res.backupPath);
      if (res.changed) agentsWiredSet.add("antigravity");
      agentActions.push({
        agent,
        configPath: agyPath,
        status: dryRun ? (res.changed ? "planned" : "unchanged") : res.changed ? "wired" : "unchanged",
        backupPath: res.backupPath
      });
    }
  }

  let skillsIngested = 0;
  let historicalTrajectoriesImported = 0;
  let systemsIndexed = 0;
  let checksActivated = 0;
  let contradictionsFlagged = 0;

  if (!dryRun) {
    const store = new PalateStore(storeDir);
    try {
      const existingSkills = new Map(store.listSkills().map((s) => [s.sourceId, s]));
      for (const skillFile of skillsDiscovered) {
        const rel = relative(repoRoot, skillFile).replace(/\\/g, "/");
        const hash = createHash("sha256").update(rel).digest("hex").slice(0, 10);
        const skillId = `skill:local:${hash}`;
        const dissected = dissectSkillFile(skillFile, {
          id: skillId,
          name: basename(skillFile) === "SKILL.md" ? basename(dirname(skillFile)) : rel,
          spdx: "Owner-Private"
        });
        if (dissected.artifact.claims.length === 0) continue;
        const prev = existingSkills.get(skillId);
        if (!prev || prev.contentHash !== dissected.artifact.contentHash) {
          store.recordSkill(dissected.artifact, "dissector");
          existingSkills.set(skillId, dissected.artifact);
          skillsIngested++;
        }
      }

      if (repoTokensDetected) {
        const repoSlug = basename(repoRoot)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "workspace";
        const repoIr = sanitizeIRForPublicExport(
          dissectRepo(repoRoot, {
            slug: repoSlug,
            name: basename(repoRoot) || "Workspace"
          })
        );
        const existingSource = store
          .listSources({ includeSuperseded: true })
          .find((s) => s.source.id === repoIr.source.id);
        const sameFingerprint =
          existingSource &&
          JSON.stringify({
            palette: existingSource.visual.palette,
            codeTraits: existingSource.codeTraits,
            radii: existingSource.visual.surfaceTreatment.radiiByRole
          }) ===
            JSON.stringify({
              palette: repoIr.visual.palette,
              codeTraits: repoIr.codeTraits,
              radii: repoIr.visual.surfaceTreatment.radiiByRole
            });
        if (!sameFingerprint) {
          store.recordSource(repoIr, "dissector");
        }
      }

      for (const sessionDir of sessionDirsDiscovered) {
        const scan = scanSessionDirectory({
          sessionDir,
          store,
          platform: options.platform ?? "web"
        });
        historicalTrajectoriesImported += scan.trajectoriesRecorded;
      }

      const allSources = store.listSources();
      const allSkills = store.listSkills();
      const allTrajs = store.listTrajectories();
      const allChecks = store.listChecks({ activeOnly: true });

      systemsIndexed = allSources.length;
      checksActivated = allChecks.length;

      const graph = new DesignGraph({ includeOntology: true });
      for (const ir of allSources) graph.ingestIR(ir);
      for (const sk of allSkills) graph.ingestSkill(sk);
      for (const t of allTrajs) graph.ingestTrajectory(t);
      const analysis = graph.analyzeConnections();
      contradictionsFlagged = analysis.contradictionsCount;
    } finally {
      store.close();
    }
  } else {
    systemsIndexed = repoTokensDetected ? 1 : 0;
  }

  const partial: Omit<PalateInitResult, "summary"> = {
    dryRun,
    repoRoot,
    storeDir,
    gitignoreUpdated: gitignoreRes.updated,
    agentsDetected,
    agentsWired: [...agentsWiredSet],
    agentActions,
    backupsCreated,
    skillsDiscovered,
    skillsIngested,
    sessionDirsDiscovered,
    historicalTrajectoriesImported,
    repoTokensDetected,
    systemsIndexed,
    checksActivated,
    contradictionsFlagged
  };

  return {
    ...partial,
    summary: formatInitSummary({ ...partial, summary: "" })
  };
}
