import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { extname, join } from "node:path";
import {
  parsePreferenceTrajectory,
  parseRenderedObservation,
  type AcceptanceGatedCheck,
  type DesignIR,
  type RenderedObservation
} from "@palate/ir";
import { PalateStore } from "@palate/store";
import {
  WEB_DOM_CHECK_KINDS,
  computeCrossMediumDiff,
  synthesizeAndGateCheck
} from "@palate/solver";
import {
  captureRenderedObservation,
  dissectLiveUrl,
  redactText,
  sanitizeIRForPublicExport
} from "@palate/dissect";
import { compileDesignBrief } from "./brief.js";
import { dissectUrlWithVlm } from "./vlmDissect.js";
import { loadPalateWorkspace, resolveRepoRoot } from "./workspace.js";

const UI_FILE_EXTS = new Set([".tsx", ".jsx", ".css", ".scss", ".html", ".vue", ".svelte"]);
const DEFAULT_DEV_PORTS = [4173, 5173, 3000, 3001, 8080] as const;

const DESIGN_CUE_RE =
  /\b(ui|ux|layout|align|aligned|height|size|padding|margin|spacing|radius|pill|squircle|shadow|blur|glass|border|divider|line|font|type|heading|eyebrow|button|toolbar|control|modal|sheet|drawer|sidebar|panel|hover|focus|animation|transition|spring|color|colour|contrast|bright|white|dark|copy|text|label|dot|em dash|remove|instead of|replace|too big|too small|overlap|clipped)\b/i;

const REJECTION_INTENT_RE =
  /\b(remove|delete|drop|stop|never|don't|dont|instead of|rather than|why is|why are|move|put|open.*beside|side panel|replace|fix|make.*same|make it|should be|too much|not aligned|clean|tighten)\b/i;

export interface PendingSnapshotEntry {
  id: string;
  capturedAt: string;
  phase: "pre-edit" | "post-edit" | "prompt";
  filePath?: string;
  url: string;
  observation: RenderedObservation;
}

export interface PendingRejectionState {
  id: string;
  recordedAt: string;
  ownerWords: string;
  surface: string;
  platform: string;
  ontologyTags: string[];
  craftConceptIds: string[];
  beforeObservation: RenderedObservation | null;
  beforeSummary: string;
}

export interface HookPayload {
  filePath?: string;
  file_path?: string;
  tool_input?: {
    file_path?: string;
    path?: string;
    target_file?: string;
  };
  prompt?: string;
  user_prompt?: string;
  message?: string;
  surface?: string;
  platform?: string;
  productType?: string;
}

export interface HookExecutionOptions {
  repoRoot?: string;
  storeDir?: string;
  devUrl?: string;
  probePorts?: readonly number[];
  probeTimeoutMs?: number;
  maxSnapshots?: number;
  captureObservationFn?: (
    url: string,
    context: { platform: string; surface: string }
  ) => Promise<RenderedObservation>;
  dissectUrlFn?: (url: string, opts: { useVlm: boolean }) => Promise<DesignIR>;
}

export interface EditHookResult {
  ok: boolean;
  phase: "pre-edit" | "post-edit";
  skipped: boolean;
  reason?: string;
  devUrl?: string;
  snapshotCaptured: boolean;
  snapshotPath?: string;
  trajectoryRecordedId?: string;
  activatedChecks: string[];
  elapsedMs: number;
}

export interface PromptHookResult {
  ok: boolean;
  rejectionArmed: boolean;
  dissectedUrls: string[];
  cachedUrls: string[];
  briefText: string;
  estimatedTokens: number;
  elapsedMs: number;
}

export function isUiFilePath(filePath: string | undefined): boolean {
  if (!filePath) return false;
  return UI_FILE_EXTS.has(extname(filePath).toLowerCase());
}

export function estimateTokenCount(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(Math.ceil(text.length / 4), Math.ceil(words * 1.3));
}

export function extractPublicUrls(text: string): string[] {
  const matches = text.match(/https:\/\/[^\s"'<>)\]]+/gi) ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, "");
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.toLowerCase();
      if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "::1" ||
        host.endsWith(".local") ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        continue;
      }
      const norm = parsed.toString().replace(/\/$/, "");
      if (!seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return out.slice(0, 3);
}

function normalizeUrlForCache(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, "");
  }
}

async function probeUrlReachable(url: string, timeoutMs: number): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      redirect: "manual"
    });
    return res.status < 500 ? url : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes PALATE_DEV_URL or standard local dev ports in parallel with strict short timeouts
 * so hook fast-paths stay well under 500ms when no dev server is running.
 */
export async function discoverLocalDevServer(options?: {
  explicitUrl?: string;
  probePorts?: readonly number[];
  probeTimeoutMs?: number;
}): Promise<string | null> {
  const explicit = options?.explicitUrl ?? process.env.PALATE_DEV_URL;
  if (explicit) {
    const explicitTimeoutMs = Math.max(100, Math.min(2000, options?.probeTimeoutMs ?? 600));
    return probeUrlReachable(explicit, explicitTimeoutMs);
  }
  const timeoutMs = Math.max(40, Math.min(800, options?.probeTimeoutMs ?? 180));

  const ports = options?.probePorts ?? DEFAULT_DEV_PORTS;
  const candidates: string[] = [];
  for (const port of ports) {
    candidates.push(`http://127.0.0.1:${port}`);
    candidates.push(`http://localhost:${port}`);
  }

  const results = await Promise.all(candidates.map((u) => probeUrlReachable(u, timeoutMs)));
  return results.find((r): r is string => Boolean(r)) ?? null;
}

function extractFilePathFromPayload(payload: HookPayload): string | undefined {
  return (
    payload.filePath ??
    payload.file_path ??
    payload.tool_input?.file_path ??
    payload.tool_input?.path ??
    payload.tool_input?.target_file
  );
}

function extractPromptFromPayload(payload: HookPayload): string {
  return (payload.prompt ?? payload.user_prompt ?? payload.message ?? "").trim();
}

function snapshotsDirFor(storeDir: string): string {
  return join(storeDir, "pending-snapshots");
}

function pendingRejectionPathFor(storeDir: string): string {
  return join(snapshotsDirFor(storeDir), "pending-rejection.json");
}

function listSnapshotFiles(snapDir: string): string[] {
  if (!existsSync(snapDir)) return [];
  return readdirSync(snapDir)
    .filter((f) => f.startsWith("snap-") && f.endsWith(".json"))
    .sort();
}

let snapshotSeq = 0;

function writeRollingSnapshot(
  storeDir: string,
  entry: PendingSnapshotEntry,
  maxSnapshots = 12
): string {
  const snapDir = snapshotsDirFor(storeDir);
  mkdirSync(snapDir, { recursive: true });
  const stamp = entry.capturedAt.replace(/[:.]/g, "-");
  const seq = String(++snapshotSeq).padStart(4, "0");
  const shortId = entry.id.slice(-8);
  const filePath = join(snapDir, `snap-${stamp}-${seq}-${shortId}.json`);
  writeFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");

  const files = listSnapshotFiles(snapDir);
  const limit = Math.max(1, maxSnapshots);
  if (files.length > limit) {
    const excess = files.slice(0, files.length - limit);
    for (const old of excess) {
      rmSync(join(snapDir, old), { force: true });
    }
  }
  return filePath;
}

function readLatestSnapshot(storeDir: string): PendingSnapshotEntry | null {
  const snapDir = snapshotsDirFor(storeDir);
  const files = listSnapshotFiles(snapDir);
  for (let i = files.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(readFileSync(join(snapDir, files[i]!), "utf8")) as PendingSnapshotEntry;
      if (parsed?.observation) {
        return {
          ...parsed,
          observation: parseRenderedObservation(parsed.observation)
        };
      }
    } catch {
      // Skip malformed snapshot
    }
  }
  return null;
}

function inferSurfaceAndTags(text: string, fallbackSurface = "primary"): {
  surface: string;
  ontologyTags: string[];
  craftConceptIds: string[];
} {
  const lower = text.toLowerCase();
  const tags = new Set<string>();
  const craft = new Set<string>();
  let surface = fallbackSurface;

  if (/toolbar|header|nav|dock/.test(lower)) {
    surface = fallbackSurface === "primary" ? "header_toolbar" : fallbackSurface;
    tags.add("layout.grouping");
    craft.add("craft:row-height-rhythm");
  }
  if (/sheet|drawer|inspector|side panel|modal/.test(lower)) {
    surface = fallbackSurface === "primary" ? "docked_sheet" : fallbackSurface;
    tags.add("information.disclosure");
    craft.add("craft:opens-beside");
  }
  if (/em dash|copy|text|label|eyebrow|dot|filler/.test(lower)) {
    tags.add("words.voice");
    craft.add("craft:zero-filler-copy");
  }
  if (/shadow|contrast|color|colour|border|divider/.test(lower)) {
    tags.add("look.depth");
    craft.add("craft:space-over-dividers");
  }
  if (/height|size|align|axis|button|control/.test(lower)) {
    tags.add("layout.grouping");
    craft.add("craft:actions-on-one-axis");
  }
  if (tags.size === 0) tags.add("layout.grouping");

  return {
    surface,
    ontologyTags: [...tags],
    craftConceptIds: [...craft]
  };
}

function isHumanVisualRejection(text: string): boolean {
  if (text.length < 10) return false;
  return DESIGN_CUE_RE.test(text) && REJECTION_INTENT_RE.test(text);
}

async function captureLightObservation(
  url: string,
  context: { platform: string; surface: string },
  options: HookExecutionOptions
): Promise<RenderedObservation> {
  if (options.captureObservationFn) {
    return options.captureObservationFn(url, context);
  }
  return captureRenderedObservation(
    { url },
    {
      settleMs: 120,
      probeMobile: false,
      probeInteractiveStates: false,
      context
    }
  );
}

function pairAndRecordTrajectory(
  storeDir: string,
  pending: PendingRejectionState,
  beforeObs: RenderedObservation,
  afterObs: RenderedObservation
): { trajectoryId: string; activatedChecks: string[] } {
  const now = new Date().toISOString();
  const hash = createHash("sha256")
    .update(`${pending.id}|${beforeObs.id}|${afterObs.id}|${now}`)
    .digest("hex")
    .slice(0, 12);
  const trajId = `traj:hook:${hash}`;
  const diff = computeCrossMediumDiff(beforeObs, afterObs);

  const synthesizedChecks: AcceptanceGatedCheck[] = [];
  for (const kind of WEB_DOM_CHECK_KINDS) {
    const check = synthesizeAndGateCheck(
      { id: `chk:hook:${hash}:${kind}`, trajectoryId: trajId, kind },
      beforeObs,
      afterObs
    );
    if (check.gateState === "active") {
      synthesizedChecks.push(check);
    }
  }

  const afterSummary = redactText(
    `Updated ${pending.surface} render (${diff.summary ?? "DOM geometry and copy updated"})${
      synthesizedChecks.length > 0
        ? `; activated checks: ${synthesizedChecks.map((c) => c.kind).join(", ")}`
        : ""
    }.`
  );

  const traj = parsePreferenceTrajectory({
    schemaVersion: "palate.trajectory/v1",
    id: trajId,
    recordedAt: now,
    source: {
      kind: "live_render_diff",
      sessionRef: "hook:auto-flywheel",
      confidence: 0.95
    },
    context: {
      productType: "web_app",
      platform: pending.platform,
      surface: pending.surface,
      formFactor: "laptop",
      occasion: "correction",
      medium: "web_dom"
    },
    beforeRejected: beforeObs,
    afterKept: afterObs,
    beforeSummary: redactText(pending.beforeSummary),
    afterSummary,
    diff,
    ownerWords: redactText(pending.ownerWords),
    scope: {
      level: "surface",
      platform: pending.platform,
      surface: pending.surface
    },
    ontologyTags: pending.ontologyTags,
    craftConceptIds: pending.craftConceptIds,
    standing: "active",
    supersededBy: null,
    synthesizedChecks
  });

  const store = new PalateStore(storeDir);
  try {
    store.recordTrajectory(traj, "agent");
  } finally {
    store.close();
  }

  return {
    trajectoryId: traj.id,
    activatedChecks: synthesizedChecks.map((c) => c.kind)
  };
}

export async function handlePreEditHook(
  payload: HookPayload,
  options: HookExecutionOptions = {}
): Promise<EditHookResult> {
  const started = performance.now();
  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const storeDir = options.storeDir ?? join(repoRoot, ".palate", "store");
  const filePath = extractFilePathFromPayload(payload);

  if (!isUiFilePath(filePath)) {
    return {
      ok: true,
      phase: "pre-edit",
      skipped: true,
      reason: "non_ui_file",
      snapshotCaptured: false,
      activatedChecks: [],
      elapsedMs: Math.round(performance.now() - started)
    };
  }

  try {
    const devUrl = await discoverLocalDevServer({
      explicitUrl: options.devUrl,
      probePorts: options.probePorts,
      probeTimeoutMs: options.probeTimeoutMs
    });
    if (!devUrl) {
      return {
        ok: true,
        phase: "pre-edit",
        skipped: true,
        reason: "no_dev_server",
        snapshotCaptured: false,
        activatedChecks: [],
        elapsedMs: Math.round(performance.now() - started)
      };
    }

    const platform = payload.platform ?? "web";
    const surface = payload.surface ?? "primary";
    const observation = await captureLightObservation(devUrl, { platform, surface }, options);
    const snapEntry: PendingSnapshotEntry = {
      id: observation.id,
      capturedAt: new Date().toISOString(),
      phase: "pre-edit",
      filePath,
      url: devUrl,
      observation
    };
    const snapshotPath = writeRollingSnapshot(storeDir, snapEntry, options.maxSnapshots ?? 12);

    // If a rejection was armed before any snapshot existed, attach this pre-edit observation as beforeRejected
    const pendingPath = pendingRejectionPathFor(storeDir);
    if (existsSync(pendingPath)) {
      try {
        const pending = JSON.parse(readFileSync(pendingPath, "utf8")) as PendingRejectionState;
        if (pending && !pending.beforeObservation) {
          pending.beforeObservation = observation;
          writeFileSync(pendingPath, `${JSON.stringify(pending)}\n`, "utf8");
        }
      } catch {
        // Ignore malformed pending rejection state
      }
    }

    return {
      ok: true,
      phase: "pre-edit",
      skipped: false,
      devUrl,
      snapshotCaptured: true,
      snapshotPath,
      activatedChecks: [],
      elapsedMs: Math.round(performance.now() - started)
    };
  } catch (err) {
    return {
      ok: true,
      phase: "pre-edit",
      skipped: true,
      reason: err instanceof Error ? err.message : "capture_error",
      snapshotCaptured: false,
      activatedChecks: [],
      elapsedMs: Math.round(performance.now() - started)
    };
  }
}

export async function handlePostEditHook(
  payload: HookPayload,
  options: HookExecutionOptions = {}
): Promise<EditHookResult> {
  const started = performance.now();
  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const storeDir = options.storeDir ?? join(repoRoot, ".palate", "store");
  const filePath = extractFilePathFromPayload(payload);

  if (!isUiFilePath(filePath)) {
    return {
      ok: true,
      phase: "post-edit",
      skipped: true,
      reason: "non_ui_file",
      snapshotCaptured: false,
      activatedChecks: [],
      elapsedMs: Math.round(performance.now() - started)
    };
  }

  try {
    const devUrl = await discoverLocalDevServer({
      explicitUrl: options.devUrl,
      probePorts: options.probePorts,
      probeTimeoutMs: options.probeTimeoutMs
    });
    if (!devUrl) {
      return {
        ok: true,
        phase: "post-edit",
        skipped: true,
        reason: "no_dev_server",
        snapshotCaptured: false,
        activatedChecks: [],
        elapsedMs: Math.round(performance.now() - started)
      };
    }

    const platform = payload.platform ?? "web";
    const surface = payload.surface ?? "primary";
    const observation = await captureLightObservation(devUrl, { platform, surface }, options);
    const snapEntry: PendingSnapshotEntry = {
      id: observation.id,
      capturedAt: new Date().toISOString(),
      phase: "post-edit",
      filePath,
      url: devUrl,
      observation
    };
    const snapshotPath = writeRollingSnapshot(storeDir, snapEntry, options.maxSnapshots ?? 12);

    let trajectoryRecordedId: string | undefined;
    let activatedChecks: string[] = [];

    const pendingPath = pendingRejectionPathFor(storeDir);
    if (existsSync(pendingPath)) {
      try {
        const pending = JSON.parse(readFileSync(pendingPath, "utf8")) as PendingRejectionState;
        if (pending && pending.beforeObservation) {
          const beforeObs = parseRenderedObservation(pending.beforeObservation);
          const paired = pairAndRecordTrajectory(storeDir, pending, beforeObs, observation);
          trajectoryRecordedId = paired.trajectoryId;
          activatedChecks = paired.activatedChecks;
          rmSync(pendingPath, { force: true });
        }
      } catch {
        // Fail open; never break host agent
      }
    }

    return {
      ok: true,
      phase: "post-edit",
      skipped: false,
      devUrl,
      snapshotCaptured: true,
      snapshotPath,
      trajectoryRecordedId,
      activatedChecks,
      elapsedMs: Math.round(performance.now() - started)
    };
  } catch (err) {
    return {
      ok: true,
      phase: "post-edit",
      skipped: true,
      reason: err instanceof Error ? err.message : "capture_error",
      snapshotCaptured: false,
      activatedChecks: [],
      elapsedMs: Math.round(performance.now() - started)
    };
  }
}

function buildCompactBriefText(
  prompt: string,
  workspace: ReturnType<typeof loadPalateWorkspace>,
  surface: string,
  platform: string,
  extraRefNames: readonly string[]
): string {
  const compiled = compileDesignBrief(
    {
      task: prompt || "Apply personal taste",
      platform,
      surface,
      limitTrajectories: 3
    },
    workspace
  );

  const lines: string[] = [];
  lines.push("Palate Brief:");
  if (compiled.nearestReference && compiled.coupledTokens) {
    const t = compiled.coupledTokens;
    lines.push(
      `Ref ${compiled.nearestReference.name} (${t.polarity}): ground ${t.groundHex}, surface ${t.surfaceHex}, ink ${t.inkHex}, accent ${t.accentHex}, ${t.sansFamily}/${t.bodySizePx}px.`
    );
  }
  if (extraRefNames.length > 0) {
    lines.push(`Cached URL refs: ${extraRefNames.join(", ")}.`);
  }
  if (compiled.retrievedTrajectories.length > 0) {
    lines.push("Past corrections:");
    for (const item of compiled.retrievedTrajectories.slice(0, 3)) {
      const tr = item.trajectory;
      lines.push(`- ${tr.ownerWords.slice(0, 90)} (${tr.afterSummary.slice(0, 80)})`);
    }
  }
  if (compiled.activeChecks.length > 0) {
    const kinds = [...new Set(compiled.activeChecks.map((c) => c.kind))].slice(0, 8);
    lines.push(`Active checks: ${kinds.join(", ")}.`);
  }
  if (compiled.overriddenSkillClaims.length > 0) {
    lines.push(
      `Overrides: ${compiled.overriddenSkillClaims
        .slice(0, 2)
        .map((ov) => ov.statement.slice(0, 75))
        .join("; ")}.`
    );
  }

  let text = redactText(lines.join("\n"));
  // Strictly enforce <400 token budget
  while (estimateTokenCount(text) >= 390 && text.length > 160) {
    text = `${text.slice(0, Math.floor(text.length * 0.85)).trimEnd()}...`;
  }
  return text;
}

export async function handlePromptHook(
  payload: HookPayload,
  options: HookExecutionOptions = {}
): Promise<PromptHookResult> {
  const started = performance.now();
  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const storeDir = options.storeDir ?? join(repoRoot, ".palate", "store");
  const prompt = extractPromptFromPayload(payload);
  const platform = payload.platform ?? "web";
  const inferred = inferSurfaceAndTags(prompt, payload.surface ?? "primary");

  let rejectionArmed = false;
  const dissectedUrls: string[] = [];
  const cachedUrls: string[] = [];
  const newRefNames: string[] = [];

  try {
    // 1. Arm automatic before/after pairing if human prompt signals a visual/copy rejection
    if (isHumanVisualRejection(prompt)) {
      let beforeObs = readLatestSnapshot(storeDir)?.observation ?? null;
      if (!beforeObs) {
        const devUrl = await discoverLocalDevServer({
          explicitUrl: options.devUrl,
          probePorts: options.probePorts,
          probeTimeoutMs: options.probeTimeoutMs
        });
        if (devUrl) {
          try {
            beforeObs = await captureLightObservation(
              devUrl,
              { platform, surface: inferred.surface },
              options
            );
          } catch {
            // Stay fail-open
          }
        }
      }

      const pending: PendingRejectionState = {
        id: `rej:${createHash("sha256").update(`${Date.now()}|${prompt}`).digest("hex").slice(0, 10)}`,
        recordedAt: new Date().toISOString(),
        ownerWords: redactText(prompt),
        surface: inferred.surface,
        platform,
        ontologyTags: inferred.ontologyTags,
        craftConceptIds: inferred.craftConceptIds,
        beforeObservation: beforeObs,
        beforeSummary: redactText(`Rejected prior render before correction: "${prompt.slice(0, 120)}"`)
      };
      mkdirSync(snapshotsDirFor(storeDir), { recursive: true });
      writeFileSync(pendingRejectionPathFor(storeDir), `${JSON.stringify(pending)}\n`, "utf8");
      rejectionArmed = true;
    }

    // 2. Auto-dissect unseen public HTTPS URLs mentioned in prompt (cached in palate.db)
    const urls = extractPublicUrls(prompt);
    if (urls.length > 0) {
      const wsBefore = loadPalateWorkspace({ repoRoot, storeDir });
      const cachedUrlSet = new Set(
        wsBefore.sources
          .map((s) => s.source.url)
          .filter((u): u is string => typeof u === "string" && u.length > 0)
          .map(normalizeUrlForCache)
      );

      const maxSpend = Number(process.env.PALATE_MAX_SPEND_USD ?? "0");
      const useVlm =
        Boolean(process.env.PALATE_NEBIUS_API_KEY) && Number.isFinite(maxSpend) && maxSpend > 0;

      for (const url of urls) {
        const norm = normalizeUrlForCache(url);
        if (cachedUrlSet.has(norm)) {
          cachedUrls.push(url);
          continue;
        }
        try {
          const ir = options.dissectUrlFn
            ? await options.dissectUrlFn(url, { useVlm })
            : useVlm
              ? (await dissectUrlWithVlm(url)).ir
              : sanitizeIRForPublicExport(await dissectLiveUrl(url));
          const store = new PalateStore(storeDir);
          try {
            store.recordSource(ir, "agent");
          } finally {
            store.close();
          }
          cachedUrlSet.add(norm);
          dissectedUrls.push(url);
          newRefNames.push(ir.name);
        } catch {
          // Fail open on network/URL errors
        }
      }
    }

    // 3. Compile compact <400 token auto-brief
    const ws = loadPalateWorkspace({ repoRoot, storeDir });
    const briefText = buildCompactBriefText(prompt, ws, inferred.surface, platform, newRefNames);

    return {
      ok: true,
      rejectionArmed,
      dissectedUrls,
      cachedUrls,
      briefText,
      estimatedTokens: estimateTokenCount(briefText),
      elapsedMs: Math.round(performance.now() - started)
    };
  } catch {
    const fallback = "Palate Brief: local taste engine active.";
    return {
      ok: true,
      rejectionArmed,
      dissectedUrls,
      cachedUrls,
      briefText: fallback,
      estimatedTokens: estimateTokenCount(fallback),
      elapsedMs: Math.round(performance.now() - started)
    };
  }
}

export function parseHookPayloadSafe(raw: string | undefined): HookPayload {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as HookPayload;
    }
  } catch {
    // Plain text prompt fallback
    return { prompt: raw.trim() };
  }
  return {};
}
