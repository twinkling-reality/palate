import {
  getObservationPayload,
  parseDesignIR,
  type DesignIR,
  type RenderedBox,
  type RenderedObservation
} from "@palate/ir";
import { computeApcaLc, hexToOklch } from "./color.js";
import {
  applySpanEdits,
  collectTransitiveColorCustomProperties,
  extractEmbeddedStyleBlocks,
  hasReducedMotionAtRule,
  parseCssAst,
  walkCssRules,
  type CssRuleNode,
  type CssStylesheet,
  type TextSpanEdit
} from "./cssAst.js";
import { extractJsxClassLiterals } from "./jsxAst.js";
import type { RenderCheckResult } from "./renderChecks.js";
import { solveIR } from "./solver.js";
import {
  formatTailwindDimensionUtility,
  parseTailwindDimensionUtility,
  reconcileTailwindTextUtility
} from "./tailwindPalette.js";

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

const FOREGROUND_CSS_VAR_NAME_RE =
  /^--[a-z0-9_-]*(?:ink|text|muted|fg|foreground|copy|label|secondary|subtle)[a-z0-9_-]*$/i;

const INTERACTIVE_SELECTOR_RE =
  /(?:^|[\s>+~,(])(?:button|a\b|input\b|select\b|\[role=["']?button["']?\]|\.(?:btn|button|link|action|control|tab|dock|toolbar)[a-z0-9_-]*)/i;

const ROW_CONTROL_SELECTOR_RE =
  /(?:^|[\s>+~,(])(?:button\b|\.(?:btn|button|toolbar|dock)[a-z0-9_-]*)/i;

const PARAGRAPH_SELECTOR_RE =
  /(?:^|[\s>+~,(])(?:p(?:\.[a-z0-9_-]+)?(?=$|[\s>+~,:.])|\.(?:lead|article|prose|body|copy)[a-z0-9_-]*)/i;

const HOVER_LAYOUT_SHIFT_PROPS = new Set([
  "border",
  "border-width",
  "border-color",
  "padding",
  "margin",
  "height",
  "min-height",
  "width",
  "min-width",
  "font-size"
]);

const FOCUS_LAYOUT_SHIFT_PROPS = new Set([
  "border",
  "border-width",
  "padding",
  "margin",
  "height",
  "min-height",
  "width",
  "min-width"
]);

function normalizeHex6(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(clean)) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  return clean.slice(0, 7);
}

function isHexColorLiteral(value: string): boolean {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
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

function isMarkupFile(filePath: string): boolean {
  return /\.(html?|htm|tsx|jsx|ts|js|vue|svelte)$/i.test(filePath);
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

function isBorderOrBoxShiftProp(prop: string, valLower: string, isHover: boolean): boolean {
  const table = isHover ? HOVER_LAYOUT_SHIFT_PROPS : FOCUS_LAYOUT_SHIFT_PROPS;
  if (table.has(prop)) return true;
  if (
    prop.startsWith("border-top") ||
    prop.startsWith("border-right") ||
    prop.startsWith("border-bottom") ||
    prop.startsWith("border-left") ||
    prop.startsWith("padding-") ||
    prop.startsWith("margin-")
  ) {
    return true;
  }
  if (isHover && prop === "box-shadow" && valLower !== "none") return true;
  if (isHover && prop === "transform" && valLower !== "none") return true;
  return false;
}

function ruleHasPseudo(rule: CssRuleNode, re: RegExp): boolean {
  return rule.resolvedSelectors.some((sel) => re.test(sel));
}

function detectRuleIndent(source: string, rule: CssRuleNode): string {
  const lineStart = source.lastIndexOf("\n", rule.start) + 1;
  const prefix = source.slice(lineStart, rule.start);
  const ws = /^([ \t]*)/.exec(prefix)?.[1] ?? "";
  return `${ws}  `;
}

function formatDeclReplacement(prop: string, value: string, important: boolean): string {
  return `${value}${important ? " !important" : ""}`;
}

interface CssRepairContext {
  filePath: string;
  failingKinds: ReadonlySet<string>;
  colorRepairs: ReadonlyMap<string, { bgHex: string; repairedHex: string; achievedLc: number }>;
  referencedColorVars: ReadonlySet<string>;
  targetRowHeight: number;
  minHitTargetPx: number;
  isDarkBg: boolean;
  minApcaLc: number;
  pageBgHex: string;
}

/**
 * Lossless AST-based CSS repair pass operating on a single CSS source (either a full `.css`
 * file or an embedded `<style>` block). Preserves comments, `@media`/`@layer` structure, and
 * CSS nesting while emitting exact non-overlapping reverse-offset span edits.
 */
function repairCssStylesheetAst(
  cssSource: string,
  ctx: CssRepairContext
): {
  next: string;
  repairs: AppliedRepairNote[];
  matchedHitTargetRule: boolean;
  matchedParagraphRule: boolean;
  hasReducedMotion: boolean;
} {
  const ast = parseCssAst(cssSource);
  const rules = walkCssRules(ast.nodes);
  const edits: TextSpanEdit[] = [];
  const repairs: AppliedRepairNote[] = [];

  let matchedHitTargetRule = false;
  let matchedParagraphRule = false;
  let hitTargetFixed = false;
  let rowHeightFixed = false;
  let hoverFocusShiftCount = 0;
  let measureFixed = false;

  const washBg = ctx.isDarkBg ? "rgba(255, 255, 255, 0.08)" : "rgba(5, 5, 5, 0.06)";

  for (const rule of rules) {
    const isHoverRule = ruleHasPseudo(rule, /:hover(?![a-z0-9_-])/i);
    const isFocusRule = ruleHasPseudo(rule, /:focus(?:-visible)?(?![a-z0-9_-])/i);
    const isInteractiveRule =
      !isHoverRule &&
      !isFocusRule &&
      rule.resolvedSelectors.some((sel) => INTERACTIVE_SELECTOR_RE.test(sel));
    const isRowControlRule =
      !isHoverRule &&
      !isFocusRule &&
      rule.resolvedSelectors.some((sel) => ROW_CONTROL_SELECTOR_RE.test(sel));
    const isParagraphRule =
      !isHoverRule &&
      !isFocusRule &&
      rule.resolvedSelectors.some((sel) => PARAGRAPH_SELECTOR_RE.test(sel));

    const ruleHandledByShiftRewrite =
      (ctx.failingKinds.has("motion_zero_layout_shift") || ctx.failingKinds.has("hover_wash_only")) &&
      (isHoverRule || isFocusRule);

    // 1. APCA contrast on `color:` declarations and transitively traced / foreground `--*` custom properties
    if (ctx.failingKinds.has("apca_contrast")) {
      for (const decl of rule.declarations) {
        if (!isHexColorLiteral(decl.value)) continue;
        const isForegroundDecl =
          decl.prop === "color" ||
          (decl.prop.startsWith("--") &&
            (ctx.referencedColorVars.has(decl.prop.toLowerCase()) ||
              FOREGROUND_CSS_VAR_NAME_RE.test(decl.prop)));
        if (!isForegroundDecl) continue;

        const normHex = normalizeHex6(decl.value);
        let repairInfo = ctx.colorRepairs.get(normHex);
        if (!repairInfo) {
          const currentLc = Math.abs(computeApcaLc(normHex, ctx.pageBgHex));
          if (currentLc < ctx.minApcaLc) {
            const solved = reconcileHexViaSolveIR(normHex, ctx.pageBgHex, ctx.minApcaLc);
            repairInfo = {
              bgHex: ctx.pageBgHex,
              repairedHex: solved.hex,
              achievedLc: solved.achievedLc
            };
          }
        }
        if (repairInfo) {
          edits.push({
            start: decl.valueStart,
            end: decl.valueEnd,
            replacement: formatDeclReplacement(decl.prop, repairInfo.repairedHex, decl.important)
          });
          repairs.push({
            checkKind: "apca_contrast",
            filePath: ctx.filePath,
            summary: `Reconciled ${decl.prop} (${normHex} -> ${repairInfo.repairedHex}, ${repairInfo.achievedLc.toFixed(1)} Lc on ${repairInfo.bgHex}) preserving OKLCH hue.`,
            before: normHex,
            after: repairInfo.repairedHex
          });
        }
      }
    }

    // 2. Hover & focus layout shift rewrite (`motion_zero_layout_shift` / `hover_wash_only`)
    if (ruleHandledByShiftRewrite) {
      const shiftDecls = rule.declarations.filter((d) =>
        isBorderOrBoxShiftProp(d.prop, d.value.toLowerCase(), isHoverRule)
      );
      if (shiftDecls.length > 0) {
        hoverFocusShiftCount++;
        const hasBg = rule.declarations.some(
          (d) => d.prop === "background" || d.prop === "background-color"
        );
        const hasOutline = rule.declarations.some((d) => d.prop === "outline");
        const indent = detectRuleIndent(cssSource, rule);
        const isMultiline = cssSource.slice(rule.blockStart, rule.blockEnd).includes("\n");

        // Replace first shifting declaration with stable wash/outline, remove the rest
        shiftDecls.forEach((decl, idx) => {
          if (idx === 0) {
            if (isHoverRule && !hasBg) {
              edits.push({
                start: decl.start,
                end: decl.end,
                replacement: `background-color: ${washBg};`
              });
            } else if (isFocusRule && !hasOutline) {
              const sep = isMultiline ? `\n${indent}` : " ";
              edits.push({
                start: decl.start,
                end: decl.end,
                replacement: `outline: 1.5px solid currentColor;${sep}outline-offset: 2px;`
              });
            } else {
              edits.push({ start: decl.start, end: decl.end, replacement: "" });
            }
          } else {
            // Trim leading line indentation and trailing newline belonging solely to the removed declaration
            let removeStart = decl.start;
            while (
              removeStart > rule.blockStart + 1 &&
              (cssSource[removeStart - 1] === " " || cssSource[removeStart - 1] === "\t")
            ) {
              removeStart--;
            }
            let removeEnd = decl.end;
            if (cssSource[removeEnd] === "\r") removeEnd++;
            if (cssSource[removeEnd] === "\n") removeEnd++;
            edits.push({ start: removeStart, end: removeEnd, replacement: "" });
          }
        });
      }
    }

    // 3. Minimum hit target (>= 24x24 px) on interactive rules
    if (ctx.failingKinds.has("min_hit_target") && isInteractiveRule) {
      matchedHitTargetRule = true;
      let hasHeightOrMinHeight = false;
      for (const decl of rule.declarations) {
        if (
          decl.prop === "height" ||
          decl.prop === "min-height" ||
          decl.prop === "width" ||
          decl.prop === "min-width"
        ) {
          if (decl.prop === "height" || decl.prop === "min-height") {
            hasHeightOrMinHeight = true;
          }
          const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(decl.value.trim());
          if (pxMatch) {
            const px = parseFloat(pxMatch[1]!);
            if (px > 0 && px < ctx.minHitTargetPx) {
              // If row_same_size is also active on a height declaration, let row_same_size pick targetRowHeight >= minHitTargetPx
              if (
                decl.prop === "height" &&
                ctx.failingKinds.has("row_same_size") &&
                isRowControlRule
              ) {
                continue;
              }
              edits.push({
                start: decl.valueStart,
                end: decl.valueEnd,
                replacement: formatDeclReplacement(
                  decl.prop,
                  `${ctx.minHitTargetPx}px`,
                  decl.important
                )
              });
              hitTargetFixed = true;
            }
          }
        }
      }
      if (!hasHeightOrMinHeight && rule.declarations.length > 0) {
        const insertAt = rule.blockEnd;
        const indent = detectRuleIndent(cssSource, rule);
        const isMultiline = cssSource.slice(rule.blockStart, rule.blockEnd).includes("\n");
        const insertion = isMultiline
          ? `${indent}min-height: ${ctx.minHitTargetPx}px;\n${indent}min-width: ${ctx.minHitTargetPx}px;\n`
          : ` min-height: ${ctx.minHitTargetPx}px; min-width: ${ctx.minHitTargetPx}px; `;
        edits.push({ start: insertAt, end: insertAt, replacement: insertion });
        hitTargetFixed = true;
      }
    }

    // 4. Row same size (equalize sibling control heights)
    if (ctx.failingKinds.has("row_same_size") && isRowControlRule) {
      for (const decl of rule.declarations) {
        if (decl.prop !== "height") continue;
        const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(decl.value.trim());
        if (pxMatch && Math.abs(parseFloat(pxMatch[1]!) - ctx.targetRowHeight) > 0.5) {
          edits.push({
            start: decl.valueStart,
            end: decl.valueEnd,
            replacement: formatDeclReplacement(
              decl.prop,
              `${ctx.targetRowHeight}px`,
              decl.important
            )
          });
          rowHeightFixed = true;
        }
      }
    }

    // 5. Typographic measure bounds (max-width: 68ch + readable line-height)
    if (ctx.failingKinds.has("typographic_measure_bounds") && isParagraphRule) {
      matchedParagraphRule = true;
      let hasMaxWidth = false;
      for (const decl of rule.declarations) {
        if (decl.prop === "width") {
          const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(decl.value.trim());
          if (pxMatch && parseFloat(pxMatch[1]!) > 680) {
            edits.push({
              start: decl.start,
              end: decl.end,
              replacement: "max-width: 68ch; width: auto;"
            });
            hasMaxWidth = true;
            measureFixed = true;
          }
        } else if (decl.prop === "max-width") {
          hasMaxWidth = true;
          const m = /^(\d+(?:\.\d+)?)(ch|px)$/i.exec(decl.value.trim());
          if (m) {
            const val = parseFloat(m[1]!);
            const unit = m[2]!.toLowerCase();
            if ((unit === "ch" && val > 80) || (unit === "px" && val > 680)) {
              edits.push({
                start: decl.valueStart,
                end: decl.valueEnd,
                replacement: formatDeclReplacement(decl.prop, "68ch", decl.important)
              });
              measureFixed = true;
            }
          }
        } else if (decl.prop === "line-height") {
          const lhMatch = /^(\d+(?:\.\d+)?)$/.exec(decl.value.trim());
          if (lhMatch && parseFloat(lhMatch[1]!) < 1.25) {
            edits.push({
              start: decl.valueStart,
              end: decl.valueEnd,
              replacement: formatDeclReplacement(decl.prop, "1.5", decl.important)
            });
            measureFixed = true;
          }
        }
      }
      if (!hasMaxWidth) {
        const insertAt = rule.blockEnd;
        const indent = detectRuleIndent(cssSource, rule);
        const isMultiline = cssSource.slice(rule.blockStart, rule.blockEnd).includes("\n");
        const insertion = isMultiline ? `${indent}max-width: 68ch;\n` : " max-width: 68ch; ";
        edits.push({ start: insertAt, end: insertAt, replacement: insertion });
        measureFixed = true;
      }
    }
  }

  if (hitTargetFixed) {
    repairs.push({
      checkKind: "min_hit_target",
      filePath: ctx.filePath,
      summary: `Raised interactive hit target dimensions to >= ${ctx.minHitTargetPx}x${ctx.minHitTargetPx} px.`
    });
  }
  if (rowHeightFixed) {
    repairs.push({
      checkKind: "row_same_size",
      filePath: ctx.filePath,
      summary: `Equalized sibling control row height to ${ctx.targetRowHeight}px.`
    });
  }
  if (hoverFocusShiftCount > 0) {
    const label = ctx.failingKinds.has("motion_zero_layout_shift")
      ? "motion_zero_layout_shift"
      : "hover_wash_only";
    repairs.push({
      checkKind: label,
      filePath: ctx.filePath,
      summary: `Rewrote ${hoverFocusShiftCount} layout-shifting :hover/:focus rule(s) to layout-stable wash/outline.`
    });
  }
  if (measureFixed) {
    repairs.push({
      checkKind: "typographic_measure_bounds",
      filePath: ctx.filePath,
      summary: "Constrained body paragraph reading measure to max-width: 68ch and readable line-height."
    });
  }

  return {
    next: applySpanEdits(cssSource, edits),
    repairs,
    matchedHitTargetRule,
    matchedParagraphRule,
    hasReducedMotion: hasReducedMotionAtRule(ast.nodes)
  };
}

/**
 * Lossless AST-based JSX/TSX/HTML/Vue/Svelte Tailwind class literal repair pass.
 * Handles `className="..."`, `class="..."`, template literals, ternaries, `cn(...)`,
 * `clsx(...)`, `twMerge(...)`, `cva(...)`, `tv(...)`, and object class maps while never
 * touching comments, imports, or non-class strings.
 */
function repairMarkupTailwindAst(
  content: string,
  ctx: CssRepairContext
): { next: string; repairs: AppliedRepairNote[] } {
  const spans = extractJsxClassLiterals(content);
  if (spans.length === 0) return { next: content, repairs: [] };

  const edits: TextSpanEdit[] = [];
  const repairs: AppliedRepairNote[] = [];
  let contrastFixCount = 0;
  let hitTargetFixCount = 0;
  let rowHeightFixCount = 0;
  let shiftFixCount = 0;

  const washClass = ctx.isDarkBg ? "hover:bg-white/10" : "hover:bg-black/5";
  const wantContrast = ctx.failingKinds.has("apca_contrast");
  const wantHit = ctx.failingKinds.has("min_hit_target");
  const wantRow = ctx.failingKinds.has("row_same_size");
  const wantShift =
    ctx.failingKinds.has("motion_zero_layout_shift") || ctx.failingKinds.has("hover_wash_only");

  for (const span of spans) {
    const raw = span.raw;
    if (!raw.trim()) continue;
    const leadingWs = /^\s*/.exec(raw)?.[0] ?? "";
    const trailingWs = /\s*$/.exec(raw)?.[0] ?? "";
    const tokens = raw.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    const updated: string[] = [];
    let spanChanged = false;
    let hoverMutated = false;
    let focusMutated = false;

    for (const tok of tokens) {
      let current = tok;

      // 1. Algorithmic full-palette Tailwind APCA contrast repair
      if (wantContrast) {
        const fix = reconcileTailwindTextUtility(current, ctx.pageBgHex, ctx.minApcaLc);
        if (fix) {
          current = fix.repairedClass;
          contrastFixCount++;
          spanChanged = true;
        }
      }

      // 2. Layout-shifting hover/focus Tailwind utilities
      if (wantShift) {
        if (
          /^hover:(?:border(?:-[a-z0-9[\]./-]+)?|(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|h|w|scale|translate-[xy])-[a-z0-9[\]./-]+|shadow(?:-[a-z0-9[\]./-]+)?)$/.test(
            current
          )
        ) {
          hoverMutated = true;
          spanChanged = true;
          continue;
        }
        if (
          /^focus(?:-visible)?:(?:border(?:-(?:2|4|8|\[[^\]]+\]))?|(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml)-[a-z0-9[\]./-]+)$/.test(
            current
          )
        ) {
          focusMutated = true;
          spanChanged = true;
          continue;
        }
      }

      // 3. Interactive hit-target & row-height numeric Tailwind dimensions
      if (span.isInteractive && (wantHit || wantRow)) {
        const dim = parseTailwindDimensionUtility(current);
        if (dim && dim.variantPrefix === "") {
          if (wantRow && (span.tagName?.toLowerCase() === "button" || span.tagName === "cva")) {
            if (dim.propPrefix === "size" && dim.px <= 48 && Math.abs(dim.px - ctx.targetRowHeight) > 0.5) {
              const targetH = formatTailwindDimensionUtility("", "h", ctx.targetRowHeight);
              const targetMinW = formatTailwindDimensionUtility("", "min-w", ctx.targetRowHeight);
              updated.push(targetH, targetMinW);
              rowHeightFixCount++;
              spanChanged = true;
              continue;
            }
            if (dim.propPrefix === "h" && dim.px <= 48 && Math.abs(dim.px - ctx.targetRowHeight) > 0.5) {
              current = formatTailwindDimensionUtility("", "h", ctx.targetRowHeight);
              rowHeightFixCount++;
              spanChanged = true;
            }
          }
          if (wantHit && dim.px > 0 && dim.px < ctx.minHitTargetPx) {
            const raised = formatTailwindDimensionUtility("", dim.propPrefix, ctx.minHitTargetPx);
            if (raised !== current) {
              current = raised;
              hitTargetFixCount++;
              spanChanged = true;
            }
          }
        }
      }

      updated.push(current);
    }

    if (hoverMutated) {
      shiftFixCount++;
      if (!updated.some((t) => t.startsWith("hover:bg-"))) {
        updated.push(washClass);
      }
    }
    if (focusMutated) {
      shiftFixCount++;
      if (!updated.some((t) => t.includes("outline"))) {
        updated.push(
          "focus-visible:outline",
          "focus-visible:outline-2",
          "focus-visible:outline-offset-2"
        );
      }
    }

    if (spanChanged) {
      edits.push({
        start: span.start,
        end: span.end,
        replacement: `${leadingWs}${updated.join(" ")}${trailingWs}`
      });
    }
  }

  if (contrastFixCount > 0) {
    repairs.push({
      checkKind: "apca_contrast",
      filePath: ctx.filePath,
      summary: `Reconciled ${contrastFixCount} low-contrast Tailwind text utility class(es) via OKLCH/APCA math.`
    });
  }
  if (hitTargetFixCount > 0) {
    repairs.push({
      checkKind: "min_hit_target",
      filePath: ctx.filePath,
      summary: `Upgraded ${hitTargetFixCount} tiny Tailwind interactive target utility class(es) to >= ${ctx.minHitTargetPx}px.`
    });
  }
  if (rowHeightFixCount > 0) {
    repairs.push({
      checkKind: "row_same_size",
      filePath: ctx.filePath,
      summary: `Equalized ${rowHeightFixCount} Tailwind button height utility class(es) to ${formatTailwindDimensionUtility("", "h", ctx.targetRowHeight)}.`
    });
  }
  if (shiftFixCount > 0) {
    const label = ctx.failingKinds.has("motion_zero_layout_shift")
      ? "motion_zero_layout_shift"
      : "hover_wash_only";
    repairs.push({
      checkKind: label,
      filePath: ctx.filePath,
      summary: `Rewrote ${shiftFixCount} layout-shifting Tailwind hover/focus class expression(s) to calm wash/outline.`
    });
  }

  return {
    next: applySpanEdits(content, edits),
    repairs
  };
}

function repairCopyContent(
  content: string,
  checks: ReadonlySet<string>,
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

function resolveUniformButtonHeight(
  obs: RenderedObservation | null | undefined,
  failingKeys: readonly string[]
): number {
  if (!obs) return 34;
  const payload = getObservationPayload(obs);
  const boxes: readonly RenderedBox[] = payload.medium === "web_dom" ? payload.boxes : obs.boxes;
  const keySet = new Set(failingKeys);
  const targets = boxes.filter(
    (b) =>
      (keySet.size > 0 ? keySet.has(b.key) : b.role === "button" || b.tag === "button") &&
      b.rect.h > 0
  );
  if (targets.length === 0) return 34;
  const maxH = Math.max(...targets.map((b) => b.rect.h));
  return Math.max(28, Math.min(40, Math.round(maxH / 2) * 2));
}

/**
 * Deterministic AST-based Tier 0 patch synthesizer: converts failing physical/perceptual
 * checks and local CSS, HTML, TSX/JSX, Vue, Svelte, or Markdown sources into minimal
 * lossless patches and unified diffs at $0.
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
  const pageBg = normalizeHex6(
    obsPayload && obsPayload.medium === "web_dom"
      ? obsPayload.pageBackgroundHex
      : (obs?.pageBackgroundHex ?? "#ffffff")
  );

  // Pre-compute APCA color repairs via solveIR for every failing text box
  const apcaCheck = failing.find((c) => c.kind === "apca_contrast");
  const minApcaLc = Number(apcaCheck?.measured?.minRequiredLc ?? 60);
  const colorRepairs = new Map<string, { bgHex: string; repairedHex: string; achievedLc: number }>();
  if (apcaCheck) {
    const keySet = new Set(apcaCheck.failingBoxKeys);
    const failingBoxes = obsBoxes.filter((b) => keySet.has(b.key) && b.colorHex);
    for (const box of failingBoxes) {
      const fg = normalizeHex6(box.colorHex!);
      if (colorRepairs.has(fg)) continue;
      const bg = normalizeHex6(box.filled && box.bgHex ? box.bgHex : pageBg);
      const solved = reconcileHexViaSolveIR(fg, bg, minApcaLc);
      colorRepairs.set(fg, { bgHex: bg, repairedHex: solved.hex, achievedLc: solved.achievedLc });
    }
  }

  const hitCheck = failing.find((c) => c.kind === "min_hit_target");
  const minHitTargetPx = Math.max(24, Number(hitCheck?.measured?.minRequiredPx ?? 24));

  const rowCheck = failing.find((c) => c.kind === "row_same_size");
  const targetRowHeight = Math.max(
    minHitTargetPx,
    rowCheck ? resolveUniformButtonHeight(obs, rowCheck.failingBoxKeys) : 34
  );

  // Parse all stylesheets + embedded <style> blocks upfront to trace transitive var(--*) chains across files
  const allStylesheets: CssStylesheet[] = [];
  for (const f of input.files) {
    if (isCssFile(f.path)) {
      allStylesheets.push(parseCssAst(f.content));
    } else if (isMarkupFile(f.path)) {
      for (const block of extractEmbeddedStyleBlocks(f.content)) {
        allStylesheets.push(parseCssAst(block.content));
      }
    }
  }
  const referencedColorVars = collectTransitiveColorCustomProperties(allStylesheets);
  const hasDedicatedCss = input.files.some((f) => isCssFile(f.path));
  const isDarkBg = hexToOklch(pageBg)[0] < 0.5;

  const patches: FilePatch[] = [];
  const allRepairs: AppliedRepairNote[] = [];

  for (const file of input.files) {
    let content = file.content;
    const fileRepairs: AppliedRepairNote[] = [];
    const markupFile = isMarkupFile(file.path);
    const cssFile = isCssFile(file.path);
    const cssCapable = cssFile || (markupFile && !hasDedicatedCss);

    const repairCtx: CssRepairContext = {
      filePath: file.path,
      failingKinds,
      colorRepairs,
      referencedColorVars,
      targetRowHeight,
      minHitTargetPx,
      isDarkBg,
      minApcaLc,
      pageBgHex: pageBg
    };

    let matchedHitTargetRule = false;
    let matchedParagraphRule = false;
    let hasReducedMotion = false;

    // 1. AST CSS repairs on standalone stylesheets or embedded `<style>` blocks
    if (cssFile) {
      const cssRes = repairCssStylesheetAst(content, repairCtx);
      content = cssRes.next;
      fileRepairs.push(...cssRes.repairs);
      matchedHitTargetRule = cssRes.matchedHitTargetRule;
      matchedParagraphRule = cssRes.matchedParagraphRule;
      hasReducedMotion = cssRes.hasReducedMotion;
    } else if (markupFile) {
      const styleBlocks = extractEmbeddedStyleBlocks(content);
      if (styleBlocks.length > 0) {
        const blockEdits: TextSpanEdit[] = [];
        for (const block of styleBlocks) {
          const blockRes = repairCssStylesheetAst(block.content, repairCtx);
          if (blockRes.next !== block.content) {
            blockEdits.push({
              start: block.contentStart,
              end: block.contentEnd,
              replacement: blockRes.next
            });
          }
          fileRepairs.push(...blockRes.repairs);
          matchedHitTargetRule = matchedHitTargetRule || blockRes.matchedHitTargetRule;
          matchedParagraphRule = matchedParagraphRule || blockRes.matchedParagraphRule;
          hasReducedMotion = hasReducedMotion || blockRes.hasReducedMotion;
        }
        content = applySpanEdits(content, blockEdits);
      }

      // 2. AST JSX/TSX/HTML/Vue/Svelte Tailwind repairs
      const twRes = repairMarkupTailwindAst(content, repairCtx);
      content = twRes.next;
      fileRepairs.push(...twRes.repairs);
    }

    // 3. Fallback CSS injections when no existing rule matched a required physical invariant
    if (
      failingKinds.has("min_hit_target") &&
      cssCapable &&
      !matchedHitTargetRule &&
      !fileRepairs.some((r) => r.checkKind === "min_hit_target")
    ) {
      const next = injectCssSnippet(
        file.path,
        content,
        `button, a[href], [role="button"] { min-width: ${minHitTargetPx}px; min-height: ${minHitTargetPx}px; }`
      );
      if (next !== content) {
        content = next;
        fileRepairs.push({
          checkKind: "min_hit_target",
          filePath: file.path,
          summary: `Raised interactive hit target dimensions to >= ${minHitTargetPx}x${minHitTargetPx} px.`
        });
      }
    }

    if (
      failingKinds.has("typographic_measure_bounds") &&
      cssCapable &&
      !matchedParagraphRule &&
      !fileRepairs.some((r) => r.checkKind === "typographic_measure_bounds")
    ) {
      const next = injectCssSnippet(file.path, content, "p { max-width: 68ch; line-height: 1.5; }");
      if (next !== content) {
        content = next;
        fileRepairs.push({
          checkKind: "typographic_measure_bounds",
          filePath: file.path,
          summary: "Constrained body paragraph reading measure to max-width: 68ch and readable line-height."
        });
      }
    }

    if (failingKinds.has("reduced_motion_declared") && cssCapable && !hasReducedMotion) {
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

    // 4. Copy hygiene repairs (em dash, middle dots, banned filler)
    if (
      (markupFile || isProseFile(file.path)) &&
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
