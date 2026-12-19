import {
  getObservationPayload,
  parseDesignIR,
  type DesignIR,
  type RenderedBox,
  type RenderedObservation
} from "@palate/ir";
import { computeApcaLc, hexToOklch } from "./color.js";
import type { RenderCheckResult } from "./renderChecks.js";
import { solveIR } from "./solver.js";

export interface SourceFileInput {
  path: string;
  content: string;
}

export interface AppliedRepairNote {
  checkKind: string;
  filePath: string;
  summary: string;
  before?: string;
  after?: string;
}

export interface FilePatch {
  path: string;
  originalContent: string;
  patchedContent: string;
  changed: boolean;
  repairs: AppliedRepairNote[];
  unifiedDiff: string;
}

export interface DeterministicPatchPlan {
  patches: FilePatch[];
  repairs: AppliedRepairNote[];
  unhandledChecks: string[];
}

export interface SynthesizePatchesInput {
  files: readonly SourceFileInput[];
  failingChecks: readonly RenderCheckResult[];
  observation?: RenderedObservation | null;
}

const SUPPORTED_REPAIR_CHECKS = new Set([
  "apca_contrast",
  "min_hit_target",
  "row_same_size",
  "no_em_dash",
  "no_middle_dots",
  "no_banned_filler",
  "typographic_measure_bounds",
  "reduced_motion_declared",
  "motion_zero_layout_shift",
  "hover_wash_only"
]);

function normalizeHex6(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(clean)) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  return clean.slice(0, 7);
}

/**
 * Reconciles a failing foreground hex against a background hex preserving OKLCH hue
 * by running Palate's deterministic `solveIR` engine in `"reconcile"` mode.
 */
export function reconcileHexViaSolveIR(
  fgHex: string,
  bgHex: string,
  minApcaLc = 60
): { hex: string; achievedLc: number } {
  const fgNorm = normalizeHex6(fgHex);
  const bgNorm = normalizeHex6(bgHex);
  const fgOklch = hexToOklch(fgNorm);
  const bgOklch = hexToOklch(bgNorm);
  const isDark = bgOklch[0] < 0.5;
  const makeTok = (hex: string) => ({
    hex,
    oklch: hexToOklch(hex),
    alpha: 1,
    epistemic: "measured" as const
  });

  const minimalIR: DesignIR = parseDesignIR({
    schemaVersion: "palate.ir/v3",
    id: "ir:repair-apca",
    name: "Repair Contrast Pair",
    source: {
      id: "src:repair-apca",
      kind: "live_site",
      name: "Repair Contrast Pair",
      capturedAt: "2026-12-18T00:00:00.000Z",
      license: { spdx: "MIT", redistribution: "permissive" },
      standing: "taste"
    },
    visual: {
      polarity: isDark ? "dark" : "light",
      palette: {
        ground: makeTok(bgNorm),
        surface: makeTok(bgNorm),
        elevated: makeTok(bgNorm),
        ink: makeTok(fgNorm),
        inkSecondary: makeTok(fgNorm),
        inkMuted: makeTok(fgNorm),
        hairline: makeTok(bgNorm),
        accent: makeTok(fgNorm),
        accentMuted: makeTok(fgNorm),
        danger: makeTok("#b53a2a"),
        warning: makeTok("#9c6b1c"),
        success: makeTok("#386a34")
      },
      pairs: [
        {
          id: "pair:repair",
          fgRole: "ink",
          bgRole: "ground",
          usage: "body",
          minApcaLc: Math.max(15, Math.min(105, minApcaLc))
        }
      ],
      surfaceTreatment: {
        elevationModel: "flat_hairline",
        hairlineWidthPx: 1,
        cornerStrategy: "role_laddered",
        radiiByRole: { button: 6 },
        gridUnitPx: 4
      }
    },
    typography: {
      families: {
        sans: { name: "Geist", fallbacks: ["sans-serif"], classification: "neo_grotesque" },
        mono: { name: "Geist Mono", fallbacks: ["monospace"], classification: "technical_mono" }
      },
      hierarchyMode: "editorial_flat",
      roles: {
        display: { familyRole: "sans", sizePx: 36, lineHeightPx: 42, weight: 500, letterSpacingEm: -0.02, epistemic: "measured" },
        h1: { familyRole: "sans", sizePx: 28, lineHeightPx: 34, weight: 500, letterSpacingEm: -0.01, epistemic: "measured" },
        h2: { familyRole: "sans", sizePx: 20, lineHeightPx: 26, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        h3: { familyRole: "sans", sizePx: 16, lineHeightPx: 22, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        lead: { familyRole: "sans", sizePx: 16, lineHeightPx: 24, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        body: { familyRole: "sans", sizePx: 15, lineHeightPx: 22, weight: 400, letterSpacingEm: 0, maxMeasureCh: 68, epistemic: "measured" },
        ui: { familyRole: "sans", sizePx: 14, lineHeightPx: 20, weight: 500, letterSpacingEm: 0, epistemic: "measured" },
        mono: { familyRole: "mono", sizePx: 13, lineHeightPx: 18, weight: 400, letterSpacingEm: 0, epistemic: "measured" },
        caption: { familyRole: "sans", sizePx: 12, lineHeightPx: 16, weight: 400, letterSpacingEm: 0, epistemic: "measured" }
      }
    },
    layout: {
      topology: "canvas_hud",
      grid: { columns: 12, columnGapPx: 16, maxContentWidthPx: 1200, containerPaddingPx: 24, baseUnitPx: 4 },
      spacingScalePx: [0, 4, 8, 12, 16, 24],
      zLayers: [{ name: "base", zIndex: 1, positioning: "static", pointerEvents: "auto" }],
      invariants: { singlePrimarySurface: true, containerlessFigures: true, noNestedCards: true }
    },
    components: {},
    motion: {
      curves: { primary: { kind: "cubic_bezier", value: [0.22, 1, 0.36, 1], epistemic: "measured" } },
      durationsMs: { micro: 120, control: 180, panel: 220, stage: 320 },
      energy: { peakVelocity: 1.5, peakAcceleration: 2, hasOvershoot: false, staggerMs: 0, energyBand: "restrained" }
    },
    voice: {
      register: "systems_frontier",
      casingBySlot: { control: "title_case", heading: "title_case", telemetry: "title_case", body: "sentence_case" },
      punctuation: { allowExclamation: false, allowEmDash: false, separatorGlyph: "none", bracketFraming: false },
      lexicalBounds: { maxControlWords: 3, maxHeadingWords: 7, bannedFillerPatterns: [], requiredStructureNotes: [] }
    },
    exemplars: [],
    rules: []
  });

  // Preserve original OKLCH tuple accurately before reconciliation
  minimalIR.visual.palette.ink.oklch = fgOklch;
  const solved = solveIR(minimalIR, { mode: "reconcile" });
  const repairedHex = solved.resolvedIR.visual.palette.ink.hex;
  return {
    hex: repairedHex,
    achievedLc: Math.abs(computeApcaLc(repairedHex, bgNorm))
  };
}

/**
 * Produces a clean standard unified diff between two text snapshots.
 */
export function buildUnifiedDiff(filePath: string, before: string, after: string): string {
  if (before === after) return "";
  const aLines = before.split(/\r?\n/);
  const bLines = after.split(/\r?\n/);

  let start = 0;
  while (start < aLines.length && start < bLines.length && aLines[start] === bLines[start]) {
    start++;
  }
  let endA = aLines.length - 1;
  let endB = bLines.length - 1;
  while (endA >= start && endB >= start && aLines[endA] === bLines[endB]) {
    endA--;
    endB--;
  }

  const ctxStart = Math.max(0, start - 2);
  const ctxEndA = Math.min(aLines.length - 1, endA + 2);
  const ctxEndB = Math.min(bLines.length - 1, endB + 2);

  const hunkLines: string[] = [];
  for (let i = ctxStart; i < start; i++) hunkLines.push(` ${aLines[i]}`);
  for (let i = start; i <= endA; i++) hunkLines.push(`-${aLines[i]}`);
  for (let i = start; i <= endB; i++) hunkLines.push(`+${bLines[i]}`);
  for (let i = endA + 1; i <= ctxEndA; i++) hunkLines.push(` ${aLines[i]}`);

  const aCount = ctxEndA - ctxStart + 1;
  const bCount = ctxEndB - ctxStart + 1;

  return [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${ctxStart + 1},${aCount} +${ctxStart + 1},${bCount} @@`,
    ...hunkLines,
    ""
  ].join("\n");
}

function isCssFile(filePath: string): boolean {
  return /\.(css|scss|less)$/i.test(filePath);
}

function isHtmlFile(filePath: string): boolean {
  return /\.(html?|htm|tsx|jsx|vue|svelte)$/i.test(filePath);
}

function isProseFile(filePath: string): boolean {
  return /\.(md|mdx|txt|rst)$/i.test(filePath);
}

function injectCssSnippet(filePath: string, content: string, snippet: string): string {
  if (isCssFile(filePath)) {
    const suffix = content.endsWith("\n") ? "" : "\n";
    return `${content}${suffix}${snippet}\n`;
  }
  if (/<\/style>/i.test(content)) {
    return content.replace(/<\/style>/i, `\n${snippet}\n</style>`);
  }
  if (/<\/head>/i.test(content)) {
    return content.replace(/<\/head>/i, `<style>\n${snippet}\n</style>\n</head>`);
  }
  return content;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const FOREGROUND_CSS_VAR_NAME_RE =
  /^--[a-z0-9_-]*(?:ink|text|muted|fg|foreground|copy|label|secondary|subtle)[a-z0-9_-]*$/i;

function collectColorReferencedCssVars(files: readonly SourceFileInput[]): Set<string> {
  const vars = new Set<string>();
  const re = /(?:^|[;{\s])color\s*:\s*var\(\s*(--[a-z0-9_-]+)/gi;
  for (const f of files) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(f.content)) !== null) {
      if (m[1]) vars.add(m[1].toLowerCase());
    }
  }
  return vars;
}

function replaceCssHexColor(
  content: string,
  targetHex: string,
  repairedHex: string,
  referencedColorVars: ReadonlySet<string>
): { next: string; count: number } {
  const norm = normalizeHex6(targetHex);
  const shortHex =
    norm[1] === norm[2] && norm[3] === norm[4] && norm[5] === norm[6]
      ? `#${norm[1]}${norm[3]}${norm[5]}`
      : null;

  const variants = shortHex ? [norm, shortHex] : [norm];
  let next = content;
  let count = 0;

  for (const hex of variants) {
    const colorRe = new RegExp(`((?:^|[;{\\s])color\\s*:\\s*)${escapeRegExp(hex)}\\b`, "gi");
    next = next.replace(colorRe, (_match, prefix: string) => {
      count++;
      return `${prefix}${repairedHex}`;
    });

    const varRe = new RegExp(
      `((?:^|[;{\\s])(--[a-z0-9_-]+)\\s*:\\s*)${escapeRegExp(hex)}\\b`,
      "gi"
    );
    next = next.replace(varRe, (match, prefix: string, varName: string) => {
      const lowerName = varName.toLowerCase();
      if (FOREGROUND_CSS_VAR_NAME_RE.test(lowerName) || referencedColorVars.has(lowerName)) {
        count++;
        return `${prefix}${repairedHex}`;
      }
      return match;
    });
  }
  return { next, count };
}

function mapHeightPxToTailwindClass(heightPx: number): string {
  switch (heightPx) {
    case 24:
      return "h-6";
    case 28:
      return "h-7";
    case 32:
      return "h-8";
    case 36:
      return "h-9";
    case 40:
      return "h-10";
    default:
      return `h-[${heightPx}px]`;
  }
}

function repairTailwindContrastUtilities(
  content: string,
  isDarkBg: boolean
): { next: string; count: number } {
  let count = 0;
  const re = isDarkBg
    ? /\btext-(gray|slate|neutral|zinc|stone)-(500|600|700|800)\b/g
    : /\btext-(gray|slate|neutral|zinc|stone)-(100|200|300|400)\b/g;
  const targetShade = isDarkBg ? "200" : "700";
  const next = content.replace(re, (_m, family: string) => {
    count++;
    return `text-${family}-${targetShade}`;
  });
  return { next, count };
}

function repairTailwindHitTargets(content: string): { next: string; count: number } {
  let count = 0;
  const next = content.replace(
    /(<(?:button|a)\b[^>]*?\bclass(?:Name)?\s*=\s*["'])([^"']*)(["'])/gi,
    (_m, open: string, cls: string, close: string) => {
      let updated = cls;
      updated = updated.replace(/\bsize-[1-5]\b/g, () => {
        count++;
        return "size-6";
      });
      updated = updated.replace(/\bh-[1-5]\b/g, () => {
        count++;
        return "h-6";
      });
      updated = updated.replace(/\bw-[1-5]\b/g, () => {
        count++;
        return "w-6";
      });
      updated = updated.replace(/\bmin-h-[1-5]\b/g, () => {
        count++;
        return "min-h-6";
      });
      updated = updated.replace(/\bmin-w-[1-5]\b/g, () => {
        count++;
        return "min-w-6";
      });
      return `${open}${updated}${close}`;
    }
  );
  return { next, count };
}

function repairTailwindRowHeights(
  content: string,
  targetHeightPx: number
): { next: string; count: number } {
  const twHeight = mapHeightPxToTailwindClass(targetHeightPx);
  const twMinWidth = twHeight.replace(/^h-/, "min-w-");
  let count = 0;
  const next = content.replace(
    /(<button\b[^>]*?\bclass(?:Name)?\s*=\s*["'])([^"']*)(["'])/gi,
    (_m, open: string, cls: string, close: string) => {
      let updated = cls;
      updated = updated.replace(/\bsize-(?:[1-9]|1[0-2])\b/g, (tok) => {
        if (tok === twHeight) return tok;
        count++;
        return `${twHeight} ${twMinWidth}`;
      });
      updated = updated.replace(/\bh-(?:[1-9]|1[0-2]|\[\d+px\])\b/g, (tok) => {
        if (tok === twHeight) return tok;
        count++;
        return twHeight;
      });
      return `${open}${updated}${close}`;
    }
  );
  return { next, count };
}

function repairCssHoverAndFocusShifts(
  content: string,
  isDarkBg: boolean
): { next: string; count: number } {
  let count = 0;
  const washBg = isDarkBg ? "rgba(255, 255, 255, 0.08)" : "rgba(5, 5, 5, 0.06)";

  // Repair :hover rules that shift layout or pop border/shadow
  let next = content.replace(
    /([^{}]*:hover(?![a-z0-9_-])[^{}]*\{)([^}]*)(\})/gi,
    (fullMatch, head: string, body: string, tail: string) => {
      const decls = body
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean);
      const kept: string[] = [];
      let mutated = false;
      let hasBg = false;

      for (const decl of decls) {
        const colonIdx = decl.indexOf(":");
        if (colonIdx === -1) {
          kept.push(decl);
          continue;
        }
        const prop = decl.slice(0, colonIdx).trim().toLowerCase();
        const val = decl.slice(colonIdx + 1).trim().toLowerCase();

        if (
          prop === "border" ||
          prop === "border-width" ||
          prop === "border-color" ||
          prop.startsWith("border-top") ||
          prop.startsWith("border-right") ||
          prop.startsWith("border-bottom") ||
          prop.startsWith("border-left") ||
          prop === "padding" ||
          prop.startsWith("padding-") ||
          prop === "margin" ||
          prop.startsWith("margin-") ||
          prop === "height" ||
          prop === "min-height" ||
          prop === "width" ||
          prop === "min-width" ||
          prop === "font-size" ||
          (prop === "box-shadow" && val !== "none") ||
          (prop === "transform" && val !== "none")
        ) {
          mutated = true;
          continue;
        }
        if (prop === "background" || prop === "background-color") {
          hasBg = true;
        }
        kept.push(decl);
      }

      if (!mutated) return fullMatch;
      count++;
      if (!hasBg) {
        kept.push(`background-color: ${washBg}`);
      }
      return `${head} ${kept.join("; ")}; ${tail}`;
    }
  );

  // Repair :focus / :focus-visible rules that shift layout into crisp 0px-shift outlines
  next = next.replace(
    /([^{}]*:focus(?:-visible)?(?![a-z0-9_-])[^{}]*\{)([^}]*)(\})/gi,
    (fullMatch, head: string, body: string, tail: string) => {
      const decls = body
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean);
      const kept: string[] = [];
      let mutated = false;
      let hasOutline = false;

      for (const decl of decls) {
        const colonIdx = decl.indexOf(":");
        if (colonIdx === -1) {
          kept.push(decl);
          continue;
        }
        const prop = decl.slice(0, colonIdx).trim().toLowerCase();
        if (
          prop === "border" ||
          prop === "border-width" ||
          prop.startsWith("border-top") ||
          prop.startsWith("border-right") ||
          prop.startsWith("border-bottom") ||
          prop.startsWith("border-left") ||
          prop === "padding" ||
          prop.startsWith("padding-") ||
          prop === "margin" ||
          prop.startsWith("margin-") ||
          prop === "height" ||
          prop === "min-height" ||
          prop === "width" ||
          prop === "min-width"
        ) {
          mutated = true;
          continue;
        }
        if (prop === "outline") {
          hasOutline = true;
        }
        kept.push(decl);
      }

      if (!mutated) return fullMatch;
      count++;
      if (!hasOutline) {
        kept.push("outline: 1.5px solid currentColor", "outline-offset: 2px");
      }
      return `${head} ${kept.join("; ")}; ${tail}`;
    }
  );

  return { next, count };
}

function repairTailwindHoverAndFocusShifts(
  content: string,
  isDarkBg: boolean
): { next: string; count: number } {
  let count = 0;
  const washClass = isDarkBg ? "hover:bg-white/10" : "hover:bg-black/5";

  const next = content.replace(
    /(\bclass(?:Name)?\s*=\s*["'])([^"']*)(["'])/gi,
    (fullMatch, open: string, cls: string, close: string) => {
      const tokens = cls.split(/\s+/).filter(Boolean);
      const kept: string[] = [];
      let hoverMutated = false;
      let focusMutated = false;

      for (const tok of tokens) {
        if (
          /^hover:(?:border(?:-[a-z0-9[\]./-]+)?|(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|h|w|scale|translate-[xy])-[a-z0-9[\]./-]+|shadow(?:-[a-z0-9[\]./-]+)?)$/.test(
            tok
          )
        ) {
          hoverMutated = true;
          continue;
        }
        if (
          /^focus(?:-visible)?:(?:border(?:-(?:2|4|8|\[[^\]]+\]))?|(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml)-[a-z0-9[\]./-]+)$/.test(
            tok
          )
        ) {
          focusMutated = true;
          continue;
        }
        kept.push(tok);
      }

      if (!hoverMutated && !focusMutated) return fullMatch;
      count++;
      if (hoverMutated && !kept.some((t) => t.startsWith("hover:bg-"))) {
        kept.push(washClass);
      }
      if (focusMutated && !kept.some((t) => t.includes("outline"))) {
        kept.push("focus-visible:outline", "focus-visible:outline-2", "focus-visible:outline-offset-2");
      }
      return `${open}${kept.join(" ")}${close}`;
    }
  );

  return { next, count };
}

function repairCopyContent(
  content: string,
  checks: Set<string>,
  filePath: string
): { next: string; repairs: AppliedRepairNote[] } {
  let next = content;
  const repairs: AppliedRepairNote[] = [];

  if (checks.has("no_em_dash") && next.includes("\u2014")) {
    const updated = next.replace(/\s*\u2014\s*/g, ", ");
    if (updated !== next) {
      next = updated;
      repairs.push({
        checkKind: "no_em_dash",
        filePath,
        summary: "Replaced em dash (U+2014) characters with clean comma separation."
      });
    }
  }

  if (checks.has("no_middle_dots") && next.includes("\u00b7")) {
    const updated = next.replace(/\s*\u00b7\s*/g, " ");
    if (updated !== next) {
      next = updated;
      repairs.push({
        checkKind: "no_middle_dots",
        filePath,
        summary: "Removed decorative middle dot separators from copy."
      });
    }
  }

  if (checks.has("no_banned_filler")) {
    const before = next;
    next = next
      .replace(/\bWe are delighted to\s+/gi, "We ")
      .replace(/\bdelighted to\s+/gi, "")
      .replace(/\bseamlessly\s+/gi, "")
      .replace(/\bseamless\s+/gi, "")
      .replace(/\bleverage\b/gi, (m) => (m[0] === "L" ? "Use" : "use"))
      .replace(/\bunlock\b/gi, (m) => (m[0] === "U" ? "Enable" : "enable"))
      .replace(/\bplease\s+/gi, "")
      .replace(/\bsorry,\s+/gi, "")
      .replace(/\bmaybe\s+/gi, "")
      .replace(/\bdelighted\b/gi, "ready")
      .replace(/[ \t]{2,}/g, " ");
    if (next !== before) {
      repairs.push({
        checkKind: "no_banned_filler",
        filePath,
        summary: "Removed hype filler words from copy."
      });
    }
  }

  return { next, repairs };
}

function resolveUniformButtonHeight(obs: RenderedObservation | null | undefined, failingKeys: readonly string[]): number {
  if (!obs) return 34;
  const payload = getObservationPayload(obs);
  const boxes: readonly RenderedBox[] = payload.medium === "web_dom" ? payload.boxes : obs.boxes;
  const keySet = new Set(failingKeys);
  const targets = boxes.filter(
    (b) => (keySet.size > 0 ? keySet.has(b.key) : b.role === "button" || b.tag === "button") && b.rect.h > 0
  );
  if (targets.length === 0) return 34;
  const maxH = Math.max(...targets.map((b) => b.rect.h));
  const clamped = Math.max(28, Math.min(40, Math.round(maxH / 2) * 2));
  return clamped;
}

/**
 * Deterministic Tier 0 patch synthesizer: converts failing physical/perceptual checks
 * and local CSS/HTML/Markdown sources into minimal exact patches and unified diffs at $0.
 */
export function synthesizeDeterministicPatches(
  input: SynthesizePatchesInput
): DeterministicPatchPlan {
  const failing = input.failingChecks.filter((c) => !c.pass);
  const failingKinds = new Set(failing.map((c) => c.kind));
  const unhandledChecks = [...failingKinds].filter((k) => !SUPPORTED_REPAIR_CHECKS.has(k));

  const obs = input.observation;
  const obsPayload = obs ? getObservationPayload(obs) : null;
  const obsBoxes: readonly RenderedBox[] =
    obsPayload && obsPayload.medium === "web_dom" ? obsPayload.boxes : (obs?.boxes ?? []);
  const pageBg =
    obsPayload && obsPayload.medium === "web_dom"
      ? obsPayload.pageBackgroundHex
      : (obs?.pageBackgroundHex ?? "#ffffff");

  // Pre-compute APCA color repairs via solveIR for every failing text box
  const apcaCheck = failing.find((c) => c.kind === "apca_contrast");
  const colorRepairs = new Map<string, { bgHex: string; repairedHex: string; achievedLc: number }>();
  if (apcaCheck) {
    const minLc = Number(apcaCheck.measured?.minRequiredLc ?? 60);
    const keySet = new Set(apcaCheck.failingBoxKeys);
    const failingBoxes = obsBoxes.filter((b) => keySet.has(b.key) && b.colorHex);
    for (const box of failingBoxes) {
      const fg = normalizeHex6(box.colorHex!);
      if (colorRepairs.has(fg)) continue;
      const bg = normalizeHex6(box.filled && box.bgHex ? box.bgHex : pageBg);
      const solved = reconcileHexViaSolveIR(fg, bg, minLc);
      colorRepairs.set(fg, { bgHex: bg, repairedHex: solved.hex, achievedLc: solved.achievedLc });
    }
  }

  const rowCheck = failing.find((c) => c.kind === "row_same_size");
  const targetRowHeight = rowCheck ? resolveUniformButtonHeight(obs, rowCheck.failingBoxKeys) : 34;

  const hasDedicatedCss = input.files.some((f) => isCssFile(f.path));
  const referencedColorVars = collectColorReferencedCssVars(input.files);
  const isDarkBg = hexToOklch(normalizeHex6(pageBg))[0] < 0.5;

  const patches: FilePatch[] = [];
  const allRepairs: AppliedRepairNote[] = [];

  for (const file of input.files) {
    let content = file.content;
    const fileRepairs: AppliedRepairNote[] = [];
    const markupFile = isHtmlFile(file.path);
    const cssCapable = isCssFile(file.path) || (markupFile && !hasDedicatedCss);
    const hasInlineStyle = isCssFile(file.path) || /<style[\s>]/i.test(content) || /style\s*=/i.test(content);

    // 1. APCA Contrast repair via solveIR OKLCH binary search (CSS color, CSS custom properties, Tailwind utilities)
    if (failingKinds.has("apca_contrast")) {
      if (cssCapable || hasInlineStyle) {
        for (const [origHex, info] of colorRepairs.entries()) {
          const res = replaceCssHexColor(content, origHex, info.repairedHex, referencedColorVars);
          if (res.count > 0) {
            content = res.next;
            fileRepairs.push({
              checkKind: "apca_contrast",
              filePath: file.path,
              summary: `Reconciled ${origHex} -> ${info.repairedHex} (${info.achievedLc.toFixed(1)} Lc on ${info.bgHex}) preserving OKLCH hue.`,
              before: origHex,
              after: info.repairedHex
            });
          }
        }
      }
      if (markupFile) {
        const twRes = repairTailwindContrastUtilities(content, isDarkBg);
        if (twRes.count > 0) {
          content = twRes.next;
          fileRepairs.push({
            checkKind: "apca_contrast",
            filePath: file.path,
            summary: `Upgraded ${twRes.count} low-contrast Tailwind text utility class(es) for APCA compliance.`
          });
        }
      }
    }

    // 2. Minimum hit target (>= 24x24 px) across CSS and Tailwind utilities
    if (failingKinds.has("min_hit_target")) {
      if (cssCapable || hasInlineStyle) {
        const before = content;
        content = content.replace(
          /([^{}]*(?:button|btn|link|action|control|nav\s+a|\ba\b)[^{}]*\{)([^}]*)(\})/gi,
          (_m, head: string, body: string, tail: string) => {
            let nextBody = body.replace(
              /\b(height|min-height|width|min-width)\s*:\s*(\d+(?:\.\d+)?)px/gi,
              (decl, prop: string, valStr: string) => {
                const val = parseFloat(valStr);
                if (val > 0 && val < 24) {
                  return `${prop}: 24px`;
                }
                return decl;
              }
            );
            if (!/\bmin-height\s*:/i.test(nextBody) && !/\bheight\s*:/i.test(nextBody)) {
              nextBody = `${nextBody.trimEnd()} min-height: 24px; min-width: 24px; `;
            }
            return `${head}${nextBody}${tail}`;
          }
        );
        if (content === before && cssCapable) {
          content = injectCssSnippet(
            file.path,
            content,
            "button, a[href], [role=\"button\"] { min-width: 24px; min-height: 24px; }"
          );
        }
        if (content !== before) {
          fileRepairs.push({
            checkKind: "min_hit_target",
            filePath: file.path,
            summary: "Raised interactive hit target dimensions to >= 24x24 px."
          });
        }
      }
      if (markupFile) {
        const twHit = repairTailwindHitTargets(content);
        if (twHit.count > 0) {
          content = twHit.next;
          fileRepairs.push({
            checkKind: "min_hit_target",
            filePath: file.path,
            summary: `Upgraded ${twHit.count} tiny Tailwind control size utility class(es) to >= 24px.`
          });
        }
      }
    }

    // 3. Row same size (equalize sibling toolbar control heights across CSS and Tailwind)
    if (failingKinds.has("row_same_size")) {
      if (cssCapable || hasInlineStyle) {
        const before = content;
        content = content.replace(
          /([^{}]*(?:button|\.btn[a-z0-9_-]*|\.toolbar\s+\S+|\.dock\s+\S+)[^{}]*\{)([^}]*)(\})/gi,
          (_m, head: string, body: string, tail: string) => {
            if (!/\bheight\s*:/i.test(body)) return `${head}${body}${tail}`;
            const nextBody = body.replace(
              /\bheight\s*:\s*\d+(?:\.\d+)?px/gi,
              `height: ${targetRowHeight}px`
            );
            return `${head}${nextBody}${tail}`;
          }
        );
        if (content !== before) {
          fileRepairs.push({
            checkKind: "row_same_size",
            filePath: file.path,
            summary: `Equalized sibling control row height to ${targetRowHeight}px.`
          });
        }
      }
      if (markupFile) {
        const twRow = repairTailwindRowHeights(content, targetRowHeight);
        if (twRow.count > 0) {
          content = twRow.next;
          fileRepairs.push({
            checkKind: "row_same_size",
            filePath: file.path,
            summary: `Equalized ${twRow.count} Tailwind button height utility class(es) to ${mapHeightPxToTailwindClass(targetRowHeight)}.`
          });
        }
      }
    }

    // 3b. Motion zero layout shift and hover wash-only repair (CSS + Tailwind)
    if (failingKinds.has("motion_zero_layout_shift") || failingKinds.has("hover_wash_only")) {
      const checkLabel = failingKinds.has("motion_zero_layout_shift")
        ? "motion_zero_layout_shift"
        : "hover_wash_only";
      if (cssCapable || hasInlineStyle) {
        const cssShift = repairCssHoverAndFocusShifts(content, isDarkBg);
        if (cssShift.count > 0) {
          content = cssShift.next;
          fileRepairs.push({
            checkKind: checkLabel,
            filePath: file.path,
            summary: `Rewrote ${cssShift.count} layout-shifting :hover/:focus rule(s) to layout-stable wash/outline.`
          });
        }
      }
      if (markupFile) {
        const twShift = repairTailwindHoverAndFocusShifts(content, isDarkBg);
        if (twShift.count > 0) {
          content = twShift.next;
          fileRepairs.push({
            checkKind: checkLabel,
            filePath: file.path,
            summary: `Rewrote ${twShift.count} layout-shifting Tailwind hover/focus class list(s) to calm wash/outline.`
          });
        }
      }
    }

    // 4. Typographic measure bounds (max-width: 68ch + readable line-height)
    if (failingKinds.has("typographic_measure_bounds") && (cssCapable || hasInlineStyle)) {
      const before = content;
      let matchedParagraphRule = false;
      content = content.replace(
        /((?:^|[}\n\r])\s*(?:p(?:\.[a-z0-9_-]+)?|\.lead|\.article|\.prose)[^{]*\{)([^}]*)(\})/gi,
        (_m, head: string, body: string, tail: string) => {
          matchedParagraphRule = true;
          let nextBody = body;
          // Replace overly wide pixel widths (> 680px) with 68ch measure
          nextBody = nextBody.replace(/\bwidth\s*:\s*(\d+(?:\.\d+)?)px\s*;?/gi, (decl, pxStr: string) => {
            return parseFloat(pxStr) > 680 ? "max-width: 68ch; width: auto;" : decl;
          });
          if (!/\bmax-width\s*:/i.test(nextBody)) {
            nextBody = `${nextBody.trimEnd()} max-width: 68ch; `;
          } else {
            nextBody = nextBody.replace(/\bmax-width\s*:\s*(\d+(?:\.\d+)?)(ch|px)/gi, (decl, nStr: string, unit: string) => {
              const n = parseFloat(nStr);
              if ((unit === "ch" && n > 80) || (unit === "px" && n > 680)) {
                return "max-width: 68ch";
              }
              return decl;
            });
          }
          nextBody = nextBody.replace(/\bline-height\s*:\s*(\d+(?:\.\d+)?)(?!\w)/gi, (decl, lhStr: string) => {
            return parseFloat(lhStr) < 1.25 ? "line-height: 1.5" : decl;
          });
          return `${head}${nextBody}${tail}`;
        }
      );
      if (!matchedParagraphRule && cssCapable) {
        content = injectCssSnippet(file.path, content, "p { max-width: 68ch; line-height: 1.5; }");
      }
      if (content !== before) {
        fileRepairs.push({
          checkKind: "typographic_measure_bounds",
          filePath: file.path,
          summary: "Constrained body paragraph reading measure to max-width: 68ch and readable line-height."
        });
      }
    }

    // 5. Reduced motion media query declaration
    if (
      failingKinds.has("reduced_motion_declared") &&
      cssCapable &&
      !/prefers-reduced-motion/i.test(content)
    ) {
      const reducedSnippet = [
        "@media (prefers-reduced-motion: reduce) {",
        "  *, *::before, *::after {",
        "    animation-duration: 0.01ms !important;",
        "    transition-duration: 0.01ms !important;",
        "  }",
        "}"
      ].join("\n");
      const next = injectCssSnippet(file.path, content, reducedSnippet);
      if (next !== content) {
        content = next;
        fileRepairs.push({
          checkKind: "reduced_motion_declared",
          filePath: file.path,
          summary: "Declared @media (prefers-reduced-motion: reduce) fallback rule."
        });
      }
    }

    // 6. Copy hygiene fixes (em dash, middle dots, banned filler)
    if (
      (isHtmlFile(file.path) || isProseFile(file.path)) &&
      (failingKinds.has("no_em_dash") ||
        failingKinds.has("no_middle_dots") ||
        failingKinds.has("no_banned_filler"))
    ) {
      const copyRes = repairCopyContent(content, failingKinds, file.path);
      content = copyRes.next;
      fileRepairs.push(...copyRes.repairs);
    }

    const changed = content !== file.content;
    const unifiedDiff = changed ? buildUnifiedDiff(file.path, file.content, content) : "";
    if (changed) {
      patches.push({
        path: file.path,
        originalContent: file.content,
        patchedContent: content,
        changed,
        repairs: fileRepairs,
        unifiedDiff
      });
      allRepairs.push(...fileRepairs);
    }
  }

  return {
    patches,
    repairs: allRepairs,
    unhandledChecks
  };
}
