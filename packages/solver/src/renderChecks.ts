import {
  getObservationMedium,
  getObservationPayload,
  type AcceptanceGatedCheck,
  type Rect,
  type RenderedBox,
  type RenderedObservation
} from "@palate/ir";
import { computeApcaLc } from "./color.js";
import { computePerceptualField } from "./perceptual.js";
import { DEFAULT_MEDIUM_REGISTRY, type MediumAdapterRegistry } from "./adapters.js";

export const RENDER_CHECK_PARAMS = Object.freeze({
  ALIGN_TOL_PX: 2,
  SIZE_TOL_PX: 1,
  MOVE_TOL_PX: 2,
  ROW_TOL_PX: 4,
  MIN_HIT_TARGET_PX: 24,
  MIN_APCA_LC: 60
});

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "checkbox",
  "radio",
  "combobox",
  "slider",
  "tab",
  "menuitem",
  "option",
  "switch",
  "searchbox"
]);

const EYEBROW_COUNT_RE = /^\s*\d+\s+(items?|trips?|layers?|results?|files?|tasks?|systems?|cards?|elements?)\s*$/i;

function isVisible(box: RenderedBox): boolean {
  return box.opacity > 0.05 && box.visibleShare > 0.5 && box.rect.w > 0.5 && box.rect.h > 0.5;
}

function isInteractive(box: RenderedBox): boolean {
  return (box.role !== null && INTERACTIVE_ROLES.has(box.role)) || box.tag === "button" || box.tag === "a";
}

function intersectionArea(a: Rect, b: Rect): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return w * h;
}

function r1(v: number): number {
  return Math.round(v * 10) / 10;
}

export interface RenderCheckSpec {
  kind: string;
  params: Record<string, number | string | boolean | string[]>;
}

export interface RenderCheckResult {
  kind: string;
  pass: boolean;
  measured: Record<string, number | string | boolean>;
  failingBoxKeys: string[];
  message: string;
}

export function evaluateWebDomRenderCheck(
  check: RenderCheckSpec,
  obs: RenderedObservation,
  baselineRest?: RenderedObservation
): RenderCheckResult {
  const payload = getObservationPayload(obs);
  const boxes = payload.medium === "web_dom" ? payload.boxes : obs.boxes;
  const copyLines = payload.medium === "web_dom" ? payload.copyLines : obs.copyLines;
  const pageBg = payload.medium === "web_dom" ? payload.pageBackgroundHex : obs.pageBackgroundHex;
  const interactiveStates =
    payload.medium === "web_dom"
      ? payload.interactiveStates.length > 0
        ? payload.interactiveStates
        : (obs.interactiveStates ?? [])
      : (obs.interactiveStates ?? []);
  const reducedMotionDeclared =
    payload.medium === "web_dom"
      ? (payload.reducedMotionDeclared ?? obs.reducedMotionDeclared)
      : obs.reducedMotionDeclared;
  const vis = boxes.filter(isVisible);

  switch (check.kind) {
    case "actions_on_one_axis": {
      const maxSpread = Number(check.params.maxSpreadPx ?? RENDER_CHECK_PARAMS.ROW_TOL_PX);
      const buttons = vis.filter((b) => b.role === "button");
      if (buttons.length < 2) {
        return {
          kind: check.kind,
          pass: true,
          measured: { buttonCount: buttons.length, rowSpreadPx: 0, colSpreadPx: 0 },
          failingBoxKeys: [],
          message: "Fewer than 2 visible actions."
        };
      }
      const ys = buttons.map((b) => b.rect.y + b.rect.h / 2);
      const xs = buttons.map((b) => b.rect.x);
      const rowSpreadPx = r1(Math.max(...ys) - Math.min(...ys));
      const colSpreadPx = r1(Math.max(...xs) - Math.min(...xs));
      const pass = rowSpreadPx <= maxSpread || colSpreadPx <= RENDER_CHECK_PARAMS.ALIGN_TOL_PX;
      return {
        kind: check.kind,
        pass,
        measured: { buttonCount: buttons.length, rowSpreadPx, colSpreadPx },
        failingBoxKeys: pass ? [] : buttons.map((b) => b.key),
        message: pass
          ? `Actions align on one axis (rowSpread=${rowSpreadPx}px, colSpread=${colSpreadPx}px).`
          : `Actions are split across axes (rowSpread=${rowSpreadPx}px, colSpread=${colSpreadPx}px).`
      };
    }

    case "row_same_size": {
      const maxSpread = Number(check.params.maxSpreadPx ?? RENDER_CHECK_PARAMS.SIZE_TOL_PX);
      const controls = vis.filter(isInteractive);
      // Group controls sitting on the same horizontal band (center y within ROW_TOL_PX)
      const failing: string[] = [];
      let worstSpread = 0;
      for (let i = 0; i < controls.length; i++) {
        const a = controls[i]!;
        const ay = a.rect.y + a.rect.h / 2;
        for (let j = i + 1; j < controls.length; j++) {
          const b = controls[j]!;
          const by = b.rect.y + b.rect.h / 2;
          if (Math.abs(ay - by) <= RENDER_CHECK_PARAMS.ROW_TOL_PX) {
            const spread = Math.abs(a.rect.h - b.rect.h);
            if (spread > worstSpread) worstSpread = spread;
            if (spread > maxSpread) {
              if (!failing.includes(a.key)) failing.push(a.key);
              if (!failing.includes(b.key)) failing.push(b.key);
            }
          }
        }
      }
      const pass = failing.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { worstHeightSpreadPx: r1(worstSpread) },
        failingBoxKeys: failing,
        message: pass
          ? `Sibling controls on shared rows match heights within ${maxSpread}px.`
          : `Controls on a shared row differ by ${r1(worstSpread)}px (limit ${maxSpread}px).`
      };
    }

    case "min_hit_target": {
      const minPx = Number(check.params.minPx ?? RENDER_CHECK_PARAMS.MIN_HIT_TARGET_PX);
      const interactive = vis.filter(isInteractive);
      const failing = interactive.filter((b) => b.rect.w < minPx || b.rect.h < minPx);
      const minFound = interactive.reduce((acc, b) => Math.min(acc, b.rect.w, b.rect.h), Infinity);
      const pass = failing.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: {
          checked: interactive.length,
          minDimensionPx: Number.isFinite(minFound) ? r1(minFound) : minPx,
          minRequiredPx: minPx
        },
        failingBoxKeys: failing.map((b) => b.key),
        message: pass
          ? `All ${interactive.length} interactive hit targets meet >= ${minPx}px.`
          : `${failing.length} interactive target(s) fall below ${minPx}px minimum.`
      };
    }

    case "one_surface": {
      const groups = new Map<number | null, RenderedBox[]>();
      for (const b of vis) {
        if (b.role !== "button" && b.role !== "link" && b.role !== "tab") continue;
        const arr = groups.get(b.parentId) ?? [];
        arr.push(b);
        groups.set(b.parentId, arr);
      }
      let switchers = 0;
      const failing: string[] = [];
      for (const list of groups.values()) {
        if (list.length < 2) continue;
        if (list.some((b) => b.selected !== null && b.selected !== "false")) {
          switchers++;
          failing.push(...list.map((b) => b.key));
        }
      }
      const pass = switchers === 0;
      return {
        kind: check.kind,
        pass,
        measured: { viewSwitchers: switchers },
        failingBoxKeys: failing,
        message: pass
          ? "Single primary surface confirmed with zero competing view switchers."
          : `Detected ${switchers} competing view switcher group(s).`
      };
    }

    case "sections_start_closed": {
      const toggles = vis.filter((b) => b.expanded !== null && b.role === "button");
      const openToggles = toggles.filter((b) => b.expanded === "true");
      const pass = toggles.length > 0 && openToggles.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { toggles: toggles.length, openToggles: openToggles.length },
        failingBoxKeys: openToggles.map((b) => b.key),
        message: pass
          ? `All ${toggles.length} collapsible sections start closed.`
          : `${openToggles.length} section(s) started expanded by default.`
      };
    }

    case "opens_beside": {
      const rest = baselineRest;
      const mainBoxes = vis.filter(
        (b) => b.role === "paragraph" || b.role === "main" || b.role === "heading" || b.role === "listitem"
      );
      const overlayBoxes = vis.filter(
        (b) =>
          (b.role === "dialog" || b.role === "complementary" || b.role === "region") &&
          (b.filled || b.bordered)
      );
      let maxShiftPx = 0;
      if (rest) {
        const restMap = new Map(rest.boxes.map((b) => [b.key, b]));
        for (const m of mainBoxes) {
          const prev = restMap.get(m.key);
          if (!prev) continue;
          const shift = Math.max(Math.abs(m.rect.x - prev.rect.x), Math.abs(m.rect.y - prev.rect.y));
          if (shift > maxShiftPx) maxShiftPx = shift;
        }
      }
      const coveredKeys: string[] = [];
      for (const m of mainBoxes) {
        const targetRect = m.textExtent ?? m.rect;
        for (const ov of overlayBoxes) {
          if (ov.id === m.id) continue;
          if (intersectionArea(targetRect, ov.rect) > 4) {
            if (!coveredKeys.includes(m.key)) coveredKeys.push(m.key);
          }
        }
      }
      const pass = maxShiftPx <= RENDER_CHECK_PARAMS.MOVE_TOL_PX && coveredKeys.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { maxShiftPx: r1(maxShiftPx), coveredBlocks: coveredKeys.length },
        failingBoxKeys: coveredKeys,
        message: pass
          ? `Details open beside content with ${r1(maxShiftPx)}px shift and 0 covered blocks.`
          : `Opened surface shifted content ${r1(maxShiftPx)}px or covered ${coveredKeys.length} block(s).`
      };
    }

    case "opens_on_controls": {
      const panel = vis.find((b) => b.role === "complementary" || b.role === "dialog");
      const candidates = panel
        ? vis.filter(
            (b) =>
              b.id !== panel.id &&
              (b.parentId === panel.id || intersectionArea(b.rect, panel.rect) > 0) &&
              (Boolean(b.textExtent) || isInteractive(b))
          )
        : vis.filter((b) => Boolean(b.textExtent) || isInteractive(b));
      const sorted = [...candidates].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
      const first = sorted[0];
      const pass = Boolean(first && isInteractive(first));
      return {
        kind: check.kind,
        pass,
        measured: { firstElementRole: first?.role ?? "none", candidateCount: sorted.length },
        failingBoxKeys: pass || !first ? [] : [first.key],
        message: pass
          ? "Panel opens straight onto an interactive control."
          : "Non-interactive filler precedes the first control in the panel."
      };
    }

    case "no_em_dash": {
      const badBoxes = vis.filter((b) => Boolean(b.text?.includes("\u2014")) || Boolean(b.name?.includes("\u2014")));
      const badCopy = copyLines.filter((c) => c.text.includes("\u2014"));
      const pass = badBoxes.length === 0 && badCopy.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { boxHits: badBoxes.length, copyHits: badCopy.length },
        failingBoxKeys: badBoxes.map((b) => b.key),
        message: pass ? "Zero em dash characters rendered." : `Found ${badBoxes.length + badCopy.length} em dash occurrence(s).`
      };
    }

    case "no_middle_dots": {
      const badBoxes = vis.filter((b) => Boolean(b.text?.includes("\u00b7")));
      const badCopy = copyLines.filter((c) => c.text.includes("\u00b7"));
      const pass = badBoxes.length === 0 && badCopy.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { boxHits: badBoxes.length, copyHits: badCopy.length },
        failingBoxKeys: badBoxes.map((b) => b.key),
        message: pass ? "Zero decorative middle dots rendered." : `Found ${badBoxes.length + badCopy.length} middle-dot separator(s).`
      };
    }

    case "no_eyebrow_count": {
      const badBoxes = vis.filter((b) => Boolean(b.text && EYEBROW_COUNT_RE.test(b.text)));
      const badCopy = copyLines.filter((c) => EYEBROW_COUNT_RE.test(c.text));
      const pass = badBoxes.length === 0 && badCopy.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { boxHits: badBoxes.length, copyHits: badCopy.length },
        failingBoxKeys: badBoxes.map((b) => b.key),
        message: pass ? "Zero bare count eyebrows rendered." : `Found ${badBoxes.length + badCopy.length} bare count eyebrow label(s).`
      };
    }

    case "apca_contrast": {
      const minLc = Number(check.params.minLc ?? RENDER_CHECK_PARAMS.MIN_APCA_LC);
      const textBoxes = vis.filter((b) => Boolean(b.text) && Boolean(b.colorHex));
      const failing: string[] = [];
      let minObserved = 108;
      for (const b of textBoxes) {
        const bg = b.filled && b.bgHex ? b.bgHex : pageBg;
        const lc = Math.abs(computeApcaLc(b.colorHex!, bg));
        if (lc < minObserved) minObserved = lc;
        if (lc < minLc) failing.push(b.key);
      }
      const pass = failing.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { checked: textBoxes.length, minObservedLc: r1(minObserved), minRequiredLc: minLc },
        failingBoxKeys: failing,
        message: pass
          ? `All ${textBoxes.length} rendered text boxes pass APCA >= ${minLc} Lc.`
          : `${failing.length} rendered text box(es) scored below ${minLc} Lc (min ${r1(minObserved)} Lc).`
      };
    }

    case "no_overlapping_text": {
      const textBoxes = vis.filter((b) => b.textExtent !== null);
      const failing: string[] = [];
      for (let i = 0; i < textBoxes.length; i++) {
        for (let j = i + 1; j < textBoxes.length; j++) {
          const a = textBoxes[i]!;
          const b = textBoxes[j]!;
          if (a.parentId === b.id || b.parentId === a.id) continue;
          if (intersectionArea(a.textExtent!, b.textExtent!) > 4) {
            if (!failing.includes(a.key)) failing.push(a.key);
            if (!failing.includes(b.key)) failing.push(b.key);
          }
        }
      }
      const pass = failing.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: { overlappingBoxes: failing.length },
        failingBoxKeys: failing,
        message: pass ? "Zero overlapping rendered text extents." : `${failing.length} text boxes overlap each other.`
      };
    }

    case "hover_wash_only": {
      const maxShiftPx = Number(check.params.maxShiftPx ?? 0.5);
      if (interactiveStates.length === 0) {
        const requireProbes = Boolean(check.params.requireProbes ?? false);
        return {
          kind: check.kind,
          pass: !requireProbes,
          measured: { probedControls: 0 },
          failingBoxKeys: [],
          message: requireProbes
            ? "No interactive hover state probes captured."
            : "No interactive hover state probes attached."
        };
      }
      const failing = interactiveStates.filter(
        (p) =>
          !p.hoverUsesWashOnly ||
          p.hoverLayoutShiftPx > maxShiftPx ||
          p.focusLayoutShiftPx > maxShiftPx ||
          (p.restBorderHex !== p.hoverBorderHex && p.hoverBorderHex !== null)
      );
      const maxShift = Math.max(
        0,
        ...interactiveStates.map((p) => Math.max(p.hoverLayoutShiftPx, p.focusLayoutShiftPx))
      );
      const pass = failing.length === 0;
      return {
        kind: check.kind,
        pass,
        measured: {
          probedControls: interactiveStates.length,
          failingControls: failing.length,
          maxLayoutShiftPx: r1(maxShift)
        },
        failingBoxKeys: failing.map((p) => p.boxKey),
        message: pass
          ? `All ${interactiveStates.length} probed controls use a calm wash hover with 0px layout shift.`
          : `${failing.length} probed control(s) popped border or shifted layout on hover/focus.`
      };
    }

    case "reduced_motion_declared": {
      const pass = reducedMotionDeclared === true;
      return {
        kind: check.kind,
        pass,
        measured: { reducedMotionDeclared: Boolean(reducedMotionDeclared) },
        failingBoxKeys: pass ? [] : ["document:motion"],
        message: pass
          ? "Stylesheets declare @media (prefers-reduced-motion) support."
          : "Missing @media (prefers-reduced-motion) rule in document stylesheets."
      };
    }

    case "visual_hierarchy_separation": {
      const minFocal = Number(check.params.minFocalDominance ?? 1.45);
      const minScale = Number(check.params.minTypeScaleSpread ?? 1.25);
      const minRms = Number(check.params.minRmsSalience ?? 0.14);
      const field = obs.perceptualField ?? computePerceptualField(obs);
      const enoughElements = vis.length >= 2;
      const pass =
        !enoughElements ||
        (field.focalDominanceRatio >= minFocal &&
          (field.typeScaleSpread >= minScale || field.rmsSalienceContrast >= minRms));
      return {
        kind: check.kind,
        pass,
        measured: {
          focalDominanceRatio: field.focalDominanceRatio,
          rmsSalienceContrast: field.rmsSalienceContrast,
          typeScaleSpread: field.typeScaleSpread,
          chromaticAreaRatio: field.chromaticAreaRatio
        },
        failingBoxKeys: pass ? [] : ["perceptual:hierarchy"],
        message: pass
          ? `Visual hierarchy separates clearly (focal=${field.focalDominanceRatio}x, scale=${field.typeScaleSpread}x, rms=${field.rmsSalienceContrast}).`
          : `Flat visual hierarchy detected (focal=${field.focalDominanceRatio}x < ${minFocal}x or typeScale=${field.typeScaleSpread}x < ${minScale}x).`
      };
    }

    case "alignment_rail_discipline": {
      const minSnap = Number(check.params.minRailSnapRatio ?? 0.65);
      const maxXRails = Number(check.params.maxXRails ?? 10);
      const field = obs.perceptualField ?? computePerceptualField(obs);
      const pass =
        vis.length < 3 || (field.railSnapRatio >= minSnap && field.xRailCount <= maxXRails);
      return {
        kind: check.kind,
        pass,
        measured: {
          railSnapRatio: field.railSnapRatio,
          xRailCount: field.xRailCount,
          yRailCount: field.yRailCount
        },
        failingBoxKeys: pass ? [] : ["perceptual:rails"],
        message: pass
          ? `Alignment discipline passes (snap=${(field.railSnapRatio * 100).toFixed(0)}%, xRails=${field.xRailCount}, yRails=${field.yRailCount}).`
          : `Scattered alignment detected (snap=${(field.railSnapRatio * 100).toFixed(0)}% < ${(minSnap * 100).toFixed(0)}%, xRails=${field.xRailCount}).`
      };
    }

    case "whitespace_breathing_room": {
      const minWhitespace = Number(check.params.minWhitespaceRatio ?? 0.25);
      const maxEntropy = Number(check.params.maxDensityEntropy ?? 0.92);
      const field = obs.perceptualField ?? computePerceptualField(obs);
      const pass =
        field.whitespaceRatio >= minWhitespace && field.quadtreeDensityEntropy <= maxEntropy;
      return {
        kind: check.kind,
        pass,
        measured: {
          whitespaceRatio: field.whitespaceRatio,
          quadtreeDensityEntropy: field.quadtreeDensityEntropy
        },
        failingBoxKeys: pass ? [] : ["perceptual:whitespace"],
        message: pass
          ? `Whitespace breathing room passes (whitespace=${(field.whitespaceRatio * 100).toFixed(1)}%, entropy=${field.quadtreeDensityEntropy}).`
          : `Overcrowded viewport detected (whitespace=${(field.whitespaceRatio * 100).toFixed(1)}% < ${(minWhitespace * 100).toFixed(0)}%, entropy=${field.quadtreeDensityEntropy}).`
      };
    }

    case "typographic_measure_bounds": {
      const minCh = Number(check.params.minCh ?? 35);
      const maxCh = Number(check.params.maxCh ?? 85);
      const minLineHeight = Number(check.params.minLineHeightRatio ?? 1.2);
      const field = obs.perceptualField ?? computePerceptualField(obs);
      const hasBody = field.bodyMeasureCh > 0;
      const measureOk = !hasBody || (field.bodyMeasureCh >= minCh && field.bodyMeasureCh <= maxCh);
      const lhOk =
        !hasBody || field.lineHeightRatio === 0 || field.lineHeightRatio >= minLineHeight;
      const pass = measureOk && lhOk;
      return {
        kind: check.kind,
        pass,
        measured: {
          bodyMeasureCh: field.bodyMeasureCh,
          lineHeightRatio: field.lineHeightRatio,
          minCh,
          maxCh
        },
        failingBoxKeys: pass ? [] : ["perceptual:measure"],
        message: pass
          ? `Body measure (${field.bodyMeasureCh}ch) and line-height (${field.lineHeightRatio}) stay within readable bounds.`
          : `Body measure (${field.bodyMeasureCh}ch, target ${minCh}-${maxCh}ch) or line-height (${field.lineHeightRatio}) out of bounds.`
      };
    }

    case "motion_zero_layout_shift": {
      const maxShiftPx = Number(check.params.maxShiftPx ?? 0.5);
      const telemetryShift =
        (payload.medium === "web_dom"
          ? (payload.motionTelemetry?.transitionLayoutShiftPx ?? obs.motionTelemetry?.transitionLayoutShiftPx)
          : obs.motionTelemetry?.transitionLayoutShiftPx) ?? 0;
      const probeShift = interactiveStates.reduce(
        (maxVal, p) => Math.max(maxVal, p.hoverLayoutShiftPx, p.focusLayoutShiftPx),
        0
      );
      const maxObserved = r1(Math.max(telemetryShift, probeShift));
      const pass = maxObserved <= maxShiftPx;
      return {
        kind: check.kind,
        pass,
        measured: {
          transitionLayoutShiftPx: maxObserved,
          maxAllowedShiftPx: maxShiftPx
        },
        failingBoxKeys: pass
          ? []
          : interactiveStates
              .filter((p) => Math.max(p.hoverLayoutShiftPx, p.focusLayoutShiftPx) > maxShiftPx)
              .map((p) => p.boxKey)
              .concat(telemetryShift > maxShiftPx && probeShift <= maxShiftPx ? ["document:motion"] : []),
        message: pass
          ? `Runtime transitions hold ${maxObserved}px layout shift (<= ${maxShiftPx}px).`
          : `Runtime hover/focus transition caused ${maxObserved}px layout shift (limit ${maxShiftPx}px).`
      };
    }

    default:
      return {
        kind: check.kind,
        pass: true,
        measured: {},
        failingBoxKeys: [],
        message: `Unregistered custom check '${check.kind}' skipped.`
      };
  }
}

export function evaluateRenderCheck(
  check: RenderCheckSpec,
  obs: RenderedObservation,
  baselineRest?: RenderedObservation,
  registry: MediumAdapterRegistry = DEFAULT_MEDIUM_REGISTRY
): RenderCheckResult {
  const medium = getObservationMedium(obs);
  return registry.get(medium).evaluateCheck(check, obs, baselineRest);
}

export interface CandidateCheckInput {
  id: string;
  trajectoryId: string;
  kind: string;
  params?: Record<string, number | string | boolean | string[]>;
}

/**
 * Acceptance-gated check synthesis: tests a candidate predicate against both
 * `beforeRejected` and `afterKept` through the observation's MediumAdapter.
 * Activates (`gateState = "active"`) ONLY if it fails on the rejected state
 * AND passes on the kept state.
 */
export function synthesizeAndGateCheck(
  candidate: CandidateCheckInput,
  beforeRejected: RenderedObservation,
  afterKept: RenderedObservation,
  registry: MediumAdapterRegistry = DEFAULT_MEDIUM_REGISTRY
): AcceptanceGatedCheck {
  const params = candidate.params ?? {};
  const medium = getObservationMedium(afterKept);
  const adapter = registry.get(medium);
  const beforeRes = adapter.evaluateCheck({ kind: candidate.kind, params }, beforeRejected);
  const afterRes = adapter.evaluateCheck({ kind: candidate.kind, params }, afterKept, beforeRejected);

  const failedBefore = !beforeRes.pass;
  const passedAfter = afterRes.pass;
  const separates = failedBefore && passedAfter;

  return {
    id: candidate.id,
    trajectoryId: candidate.trajectoryId,
    kind: candidate.kind,
    medium,
    params,
    gateState: separates ? "active" : "pending",
    verifiedOnTeachingPair: { failedBefore, passedAfter },
    laterKeptEvaluations: { total: 0, falseAlarms: 0 }
  };
}

export function evaluateActiveChecksOnObservation(
  checks: readonly AcceptanceGatedCheck[],
  obs: RenderedObservation,
  baselineRest?: RenderedObservation,
  registry: MediumAdapterRegistry = DEFAULT_MEDIUM_REGISTRY
): Array<{ checkId: string; result: RenderCheckResult }> {
  const medium = getObservationMedium(obs);
  const active = checks.filter(
    (c) => (c.gateState === "active" || c.gateState === "narrowed") && (!c.medium || c.medium === medium)
  );
  return active.map((chk) => ({
    checkId: chk.id,
    result: evaluateRenderCheck({ kind: chk.kind, params: chk.params }, obs, baselineRest, registry)
  }));
}
