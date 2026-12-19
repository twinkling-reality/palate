import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  watch,
  type FSWatcher
} from "node:fs";
import { basename, join, relative } from "node:path";
import {
  WEB_DOM_CHECK_KINDS,
  computeCrossMediumDiff,
  synthesizeAndGateCheck
} from "@palate/solver";
import { parseRenderedObservation, type AcceptanceGatedCheck, type RenderedObservation } from "@palate/ir";
import { PalateStore } from "@palate/store";
import { redactText } from "./sanitize.js";
import {
  extractTrajectoriesFromSessionTranscript,
  type SessionTurnInput
} from "./session.js";

export interface SessionWatcherOptions {
  sessionDir: string;
  store?: PalateStore;
  storeDir?: string;
  platform?: string;
  productType?: string;
  formFactor?: string;
  minConfidence?: number;
  attachGitDiff?: boolean;
  gitRepoDir?: string;
  pollIntervalMs?: number;
  onScan?: (result: SessionWatchScanResult) => void;
}

export interface SessionWatchScanResult {
  filesScanned: number;
  symlinksSkipped: number;
  rotatedFilesRecovered: number;
  turnsRead: number;
  prefilterPassedTurns: number;
  trajectoriesRecorded: number;
  duplicatesSkipped: number;
  recordedIds: string[];
}

export interface SessionWatchHandle {
  scanNow: () => SessionWatchScanResult;
  close: () => void;
}

interface GitDiffMetadata {
  files: string[];
  selectors: string[];
  tokens: string[];
  summary: string;
}

function collectSafeJsonlFiles(
  rootDir: string,
  maxDepth = 4
): { files: string[]; symlinksSkipped: number } {
  const files: string[] = [];
  let symlinksSkipped = 0;

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || !existsSync(dir)) return;
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }

    for (const entry of entries) {
      const full = join(dir, entry);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        symlinksSkipped++;
        continue;
      }
      if (st.isDirectory()) {
        walk(full, depth + 1);
      } else if (st.isFile() && entry.endsWith(".jsonl")) {
        files.push(full);
      }
    }
  };

  walk(rootDir, 0);
  return { files, symlinksSkipped };
}

function extractTextFromContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const obj = part as Record<string, unknown>;
          if (typeof obj.text === "string") return obj.text;
          if (typeof obj.content === "string") return obj.content;
        }
        return "";
      })
      .filter(Boolean)
      .join(" ");
  }
  return "";
}

function parseJsonlTurn(line: string, lineIndex: number): SessionTurnInput | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;

  const msg = raw.message && typeof raw.message === "object" ? (raw.message as Record<string, unknown>) : null;
  const rawRole = String(raw.originKind ?? msg?.role ?? raw.role ?? raw.type ?? "").toLowerCase();
  let originKind: SessionTurnInput["originKind"];
  if (rawRole === "human" || rawRole === "user") originKind = "human";
  else if (rawRole === "agent" || rawRole === "assistant") originKind = "agent";
  else if (rawRole === "tool" || rawRole === "tool_result") originKind = "tool";
  else if (rawRole === "system") originKind = "system";
  else return null;

  const text = extractTextFromContent(raw.text ?? msg?.content ?? raw.content).trim();
  if (!text) return null;

  const id = String(
    raw.id ??
      raw.uuid ??
      raw.turnId ??
      `line:${lineIndex}:${createHash("sha256").update(line).digest("hex").slice(0, 10)}`
  );
  const timestamp =
    typeof raw.timestamp === "string" && raw.timestamp.trim().length > 0
      ? raw.timestamp
      : new Date().toISOString();

  const rawFiles = Array.isArray(raw.touchedUiFiles)
    ? raw.touchedUiFiles
    : Array.isArray(raw.touchedFiles)
      ? raw.touchedFiles
      : [];
  const touchedUiFiles = rawFiles
    .filter((f): f is string => typeof f === "string" && f.length > 0)
    .map((f) => basename(f));

  return {
    id,
    timestamp,
    originKind,
    text,
    touchedUiFiles: touchedUiFiles.length > 0 ? touchedUiFiles : undefined,
    previousAgentSummary:
      typeof raw.previousAgentSummary === "string" ? raw.previousAgentSummary : undefined,
    nextAgentSummary:
      typeof raw.nextAgentSummary === "string" ? raw.nextAgentSummary : undefined
  };
}

function collectSanitizedGitDiffMetadata(repoDir: string): GitDiffMetadata | null {
  if (!existsSync(repoDir)) return null;
  try {
    const statOut = execFileSync("git", ["-C", repoDir, "diff", "--stat"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000
    });
    const patchOut = execFileSync("git", ["-C", repoDir, "diff", "-U0"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000
    });

    const files = new Set<string>();
    for (const line of statOut.split(/\r?\n/)) {
      const m = line.match(/^\s*([^|\s][^|]*?)\s*\|/);
      if (m?.[1]) files.add(basename(m[1].trim()));
    }

    const selectors = new Set<string>();
    const tokens = new Set<string>();
    for (const line of patchOut.split(/\r?\n/)) {
      if (!line.startsWith("+") && !line.startsWith("-")) continue;
      if (line.startsWith("+++") || line.startsWith("---")) continue;
      const body = line.slice(1);
      for (const m of body.matchAll(/(?:^|[\s,{])([.#][a-zA-Z_-][a-zA-Z0-9_-]{1,40})\b/g)) {
        const cand = m[1];
        if (cand && !/^#[0-9a-f]{3,8}$/i.test(cand)) selectors.add(cand);
      }
      for (const m of body.matchAll(/(--[a-zA-Z0-9_-]{2,40})/g)) {
        if (m[1]) tokens.add(m[1]);
      }
    }

    const fileList = [...files].slice(0, 6);
    const selectorList = [...selectors].slice(0, 8);
    const tokenList = [...tokens].slice(0, 8);
    if (fileList.length === 0 && selectorList.length === 0 && tokenList.length === 0) {
      return null;
    }

    const parts: string[] = [];
    if (fileList.length > 0) parts.push(`files: ${fileList.join(", ")}`);
    if (selectorList.length > 0) parts.push(`selectors: ${selectorList.join(", ")}`);
    if (tokenList.length > 0) parts.push(`tokens: ${tokenList.join(", ")}`);

    return {
      files: fileList,
      selectors: selectorList,
      tokens: tokenList,
      summary: redactText(`Git diff (${parts.join("; ")})`)
    };
  } catch {
    return null;
  }
}

interface StoredSnapshot {
  capturedAt: string;
  observation: RenderedObservation;
}

function loadPendingSnapshotsForStore(storeDir: string): StoredSnapshot[] {
  const snapDir = join(storeDir, "pending-snapshots");
  if (!existsSync(snapDir)) return [];
  const out: StoredSnapshot[] = [];
  for (const file of readdirSync(snapDir).sort()) {
    if (!file.startsWith("snap-") || !file.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(snapDir, file), "utf8")) as {
        capturedAt?: string;
        observation?: unknown;
      };
      if (parsed?.capturedAt && parsed.observation) {
        out.push({
          capturedAt: parsed.capturedAt,
          observation: parseRenderedObservation(parsed.observation)
        });
      }
    } catch {
      // Skip malformed snapshot
    }
  }
  return out.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

function readNewCompleteLines(
  filePath: string,
  startOffset: number,
  fileSize: number
): { lines: string[]; nextOffset: number } {
  const bytesToRead = Math.max(0, fileSize - startOffset);
  if (bytesToRead === 0) return { lines: [], nextOffset: startOffset };

  const buf = Buffer.allocUnsafe(bytesToRead);
  const fd = openSync(filePath, "r");
  let bytesRead = 0;
  try {
    bytesRead = readSync(fd, buf, 0, bytesToRead, startOffset);
  } finally {
    closeSync(fd);
  }

  const slice = buf.subarray(0, bytesRead);
  const lastNewlineIdx = slice.lastIndexOf(0x0a); // '\n'
  if (lastNewlineIdx === -1) {
    // Incomplete trailing write: defer until newline lands
    return { lines: [], nextOffset: startOffset };
  }

  const completeBuf = slice.subarray(0, lastNewlineIdx);
  const nextOffset = startOffset + lastNewlineIdx + 1;
  const lines = completeBuf
    .toString("utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return { lines, nextOffset };
}

/**
 * Performs a single safe, read-only, idempotent scan of a local coding-agent JSONL
 * session directory. Tracks file byte offsets and processed turn IDs inside SQLite
 * (`watcher_offsets`) so restarts and log rotations never duplicate trajectories,
 * skips all symlinks, redacts paths/secrets/emails, and never modifies source transcripts.
 */
export function scanSessionDirectory(options: SessionWatcherOptions): SessionWatchScanResult {
  const ownsStore = !options.store;
  if (!options.store && !options.storeDir) {
    throw new Error("scanSessionDirectory requires either options.store or options.storeDir.");
  }
  const store = options.store ?? new PalateStore(options.storeDir!);

  const result: SessionWatchScanResult = {
    filesScanned: 0,
    symlinksSkipped: 0,
    rotatedFilesRecovered: 0,
    turnsRead: 0,
    prefilterPassedTurns: 0,
    trajectoriesRecorded: 0,
    duplicatesSkipped: 0,
    recordedIds: []
  };

  try {
    const { files, symlinksSkipped } = collectSafeJsonlFiles(options.sessionDir);
    result.symlinksSkipped = symlinksSkipped;
    const gitMeta =
      options.attachGitDiff && options.gitRepoDir
        ? collectSanitizedGitDiffMetadata(options.gitRepoDir)
        : null;
    const pendingSnapshots = loadPendingSnapshotsForStore(store.storeDir);

    for (const filePath of files) {
      let stat;
      try {
        stat = lstatSync(filePath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink() || !stat.isFile()) {
        result.symlinksSkipped++;
        continue;
      }

      result.filesScanned++;
      const rel = relative(options.sessionDir, filePath).replace(/\\/g, "/");
      const fileKey = `sess:${createHash("sha256").update(rel).digest("hex").slice(0, 24)}`;
      const prev = store.getWatcherOffset(fileKey);

      let startOffset = prev?.byteOffset ?? 0;
      let startHumanTurnCount = prev?.humanTurnCount ?? 0;
      const processedSet = new Set<string>(prev?.processedTurnIds ?? []);

      // Truncated or rotated log recovery: reset read cursor while retaining seen turn IDs
      if (prev && stat.size < prev.byteOffset) {
        startOffset = 0;
        startHumanTurnCount = 0;
        result.rotatedFilesRecovered++;
      }

      const { lines, nextOffset } = readNewCompleteLines(filePath, startOffset, stat.size);
      if (lines.length === 0) {
        if (prev && stat.size < prev.byteOffset) {
          store.setWatcherOffset({
            fileKey,
            byteOffset: nextOffset,
            fileSize: stat.size,
            humanTurnCount: startHumanTurnCount,
            processedTurnIds: [...processedSet],
            updatedAt: new Date().toISOString()
          });
        }
        continue;
      }

      const parsedTurns: SessionTurnInput[] = [];
      for (let i = 0; i < lines.length; i++) {
        const turn = parseJsonlTurn(lines[i]!, i);
        if (!turn) continue;
        parsedTurns.push(turn);
        if (processedSet.has(turn.id)) {
          result.duplicatesSkipped++;
        }
      }
      result.turnsRead += parsedTurns.length;

      const extraction = extractTrajectoriesFromSessionTranscript(parsedTurns, {
        platform: options.platform ?? "web",
        productType: options.productType ?? "web_app",
        formFactor: options.formFactor ?? "laptop",
        sessionRef: fileKey,
        minConfidence: options.minConfidence ?? 0.7,
        initialHumanTurnCount: startHumanTurnCount
      });
      result.prefilterPassedTurns += extraction.prefilterPassedTurns;

      for (let i = 0; i < extraction.trajectories.length; i++) {
        const traj = extraction.trajectories[i]!;
        const turnId = extraction.matchedTurnIds[i];
        if ((turnId && processedSet.has(turnId)) || store.hasTrajectory(traj.id)) {
          result.duplicatesSkipped++;
          continue;
        }

        let enriched = gitMeta
          ? {
              ...traj,
              afterSummary: redactText(`${traj.afterSummary} [${gitMeta.summary}]`)
            }
          : traj;

        // Auto-pair surrounding DOM snapshots when available in pending-snapshots/
        if (!enriched.beforeRejected && !enriched.afterKept && pendingSnapshots.length >= 2) {
          const beforeSnap = [...pendingSnapshots]
            .reverse()
            .find((s) => s.capturedAt <= enriched.recordedAt);
          const afterSnap = pendingSnapshots.find((s) => s.capturedAt > enriched.recordedAt);
          if (beforeSnap && afterSnap) {
            const diff = computeCrossMediumDiff(beforeSnap.observation, afterSnap.observation);
            const activated: AcceptanceGatedCheck[] = [];
            for (const kind of WEB_DOM_CHECK_KINDS) {
              const chk = synthesizeAndGateCheck(
                { id: `chk:${enriched.id.replace(/[^a-z0-9]/gi, "")}:${kind}`, trajectoryId: enriched.id, kind },
                beforeSnap.observation,
                afterSnap.observation
              );
              if (chk.gateState === "active") activated.push(chk);
            }
            enriched = {
              ...enriched,
              source: { ...enriched.source, kind: "live_render_diff" },
              beforeRejected: beforeSnap.observation,
              afterKept: afterSnap.observation,
              diff,
              synthesizedChecks: activated
            };
          }
        }

        store.recordTrajectory(enriched, "dissector");
        result.trajectoriesRecorded++;
        result.recordedIds.push(enriched.id);
      }

      for (const turn of parsedTurns) {
        processedSet.add(turn.id);
      }

      store.setWatcherOffset({
        fileKey,
        byteOffset: nextOffset,
        fileSize: stat.size,
        humanTurnCount: extraction.humanTurnCount,
        processedTurnIds: [...processedSet],
        updatedAt: new Date().toISOString()
      });
    }
  } finally {
    if (ownsStore) store.close();
  }

  options.onScan?.(result);
  return result;
}

/**
 * Starts a continuous opt-in read-only watcher over a local session transcript directory.
 * Uses a safe polling interval plus debounced fs.watch notifications and never modifies transcripts.
 */
export function watchSessionDirectory(options: SessionWatcherOptions): SessionWatchHandle {
  const intervalMs = Math.max(250, options.pollIntervalMs ?? 2000);
  let closed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let fsWatcher: FSWatcher | null = null;

  const scanNow = (): SessionWatchScanResult => scanSessionDirectory(options);

  // Initial scan on startup
  scanNow();

  const pollTimer = setInterval(() => {
    if (!closed) scanNow();
  }, intervalMs);
  pollTimer.unref?.();

  try {
    if (existsSync(options.sessionDir)) {
      fsWatcher = watch(options.sessionDir, { persistent: false }, () => {
        if (closed) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          if (!closed) scanNow();
        }, 150);
      });
      fsWatcher.on("error", () => {
        // Ignore transient watch errors; polling remains active
      });
    }
  } catch {
    // Fallback to polling if fs.watch is unavailable
  }

  return {
    scanNow,
    close() {
      closed = true;
      clearInterval(pollTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      try {
        fsWatcher?.close();
      } catch {
        // ignore close errors
      }
    }
  };
}
