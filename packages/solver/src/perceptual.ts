import {
  getObservationPayload,
  type DesignIR,
  type PerceptualFieldMetrics,
  type PerceptualVector,
  type Rect,
  type RenderedBox,
  type RenderedObservation
} from "@palate/ir";
import { computeApcaLc, hexToOklch } from "./color.js";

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

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function r3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function r4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function isVisibleBox(box: RenderedBox): boolean {
  return box.opacity > 0.05 && box.visibleShare > 0.5 && box.rect.w > 1 && box.rect.h > 1;
}

function isInteractiveBox(box: RenderedBox): boolean {
  return (
    (box.role !== null && INTERACTIVE_ROLES.has(box.role)) ||
    box.tag === "button" ||
    box.tag === "a" ||
    box.tag === "input"
  );
}

function clipRectToViewport(rect: Rect, vw: number, vh: number): Rect | null {
  const x0 = Math.max(0, Math.min(vw, rect.x));
  const y0 = Math.max(0, Math.min(vh, rect.y));
  const x1 = Math.max(0, Math.min(vw, rect.x + rect.w));
  const y1 = Math.max(0, Math.min(vh, rect.y + rect.h));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 1 || h < 1) return null;
  return { x: x0, y: y0, w, h };
}

function isForegroundContentBox(box: RenderedBox, vw: number, vh: number): boolean {
  const clipped = clipRectToViewport(box.rect, vw, vh);
  if (!clipped) return false;
  const areaShare = (clipped.w * clipped.h) / Math.max(1, vw * vh);
  const hasOwnText = Boolean(box.text && box.text.trim().length > 0);
  if (hasOwnText || box.isMedia || isInteractiveBox(box)) return true;
  // Ignore full-bleed background wrappers (like 100% <main> or container divs without own text)
  if (areaShare >= 0.62) return false;
  return box.filled || box.bordered;
}

function clusterRails(values: readonly number[], tolerancePx = 2): number[][] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: number[][] = [];
  for (const val of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && val - last[0]! <= tolerancePx) {
      last.push(val);
    } else {
      clusters.push([val]);
    }
  }
  return clusters;
}

function computeGridEntropy(
  grid32: Uint8Array,
  gridSize: 4 | 8
): number {
  const step = 32 / gridSize;
  const cellCounts: number[] = [];
  let sum = 0;

  for (let gy = 0; gy < gridSize; gy++) {
    for (let gx = 0; gx < gridSize; gx++) {
      let occ = 0;
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) {
          const idx = (gy * step + dy) * 32 + (gx * step + dx);
          occ += grid32[idx]!;
        }
      }
      const frac = occ / (step * step);
      cellCounts.push(frac);
      sum += frac;
    }
  }

  if (sum <= 1e-9) return 0;
  const maxEntropy = Math.log2(gridSize * gridSize);
  let entropy = 0;
  for (const frac of cellCounts) {
    if (frac <= 0) continue;
    const p = frac / sum;
    entropy -= p * Math.log2(p);
  }
  return clamp01(entropy / maxEntropy);
}

/**
 * Computes deterministic Gestalt and information-theoretic Perceptual Field metrics
 * from a RenderedObservation's DOM geometry, computed typography, and OKLCH/APCA luminance.
 */
export function computePerceptualField(obs: RenderedObservation): PerceptualFieldMetrics {
  const payload = getObservationPayload(obs);
  const viewport = payload.medium === "web_dom" ? payload.viewport : obs.viewport;
  const pageBg = payload.medium === "web_dom" ? payload.pageBackgroundHex : obs.pageBackgroundHex;
  const allBoxes = payload.medium === "web_dom" ? payload.boxes : obs.boxes;

  const vw = Math.max(1, viewport.widthPx);
  const vh = Math.max(1, viewport.heightPx);
  const viewportArea = vw * vh;

  const vis = allBoxes.filter(isVisibleBox);
  const fgBoxes = vis.filter((b) => isForegroundContentBox(b, vw, vh));

  // 1. 32x32 union coverage grid for whitespace ratio and 4x4 + 8x8 quadtree density entropy
  const grid32 = new Uint8Array(32 * 32);
  let totalFgArea = 0;
  let chromaticArea = 0;

  for (const box of fgBoxes) {
    const effectiveRect =
      !box.filled && !box.bordered && !box.isMedia && box.textExtent ? box.textExtent : box.rect;
    const clipped = clipRectToViewport(effectiveRect, vw, vh);
    if (!clipped) continue;

    const x0 = Math.max(0, Math.min(31, Math.floor((clipped.x / vw) * 32)));
    const x1 = Math.max(0, Math.min(31, Math.floor(((clipped.x + clipped.w - 0.01) / vw) * 32)));
    const y0 = Math.max(0, Math.min(31, Math.floor((clipped.y / vh) * 32)));
    const y1 = Math.max(0, Math.min(31, Math.floor(((clipped.y + clipped.h - 0.01) / vh) * 32)));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        grid32[y * 32 + x] = 1;
      }
    }

    const area = clipped.w * clipped.h;
    totalFgArea += area;

    const bgChroma = box.filled && box.bgHex ? hexToOklch(box.bgHex)[1] : 0;
    const fgChroma = box.text && box.colorHex ? hexToOklch(box.colorHex)[1] : 0;
    if (bgChroma >= 0.08 || fgChroma >= 0.08) {
      chromaticArea += area;
    }
  }

  let occupiedCells = 0;
  for (let i = 0; i < grid32.length; i++) occupiedCells += grid32[i]!;
  const whitespaceRatio = r4(clamp01(1 - occupiedCells / grid32.length));
  const h4 = r4(computeGridEntropy(grid32, 4));
  const h8 = r4(computeGridEntropy(grid32, 8));
  const quadtreeDensityEntropy = r4(0.5 * h4 + 0.5 * h8);
  const chromaticAreaRatio = r4(totalFgArea > 0 ? clamp01(chromaticArea / totalFgArea) : 0);

  // 2. Alignment rail discipline (2px quantization tolerance)
  const structural = fgBoxes.filter(
    (b) =>
      b.headingLevel !== null ||
      b.role === "paragraph" ||
      b.tag === "p" ||
      b.role === "region" ||
      isInteractiveBox(b) ||
      b.isMedia ||
      b.filled ||
      b.bordered
  );
  const xCoords = structural.map((b) => b.rect.x);
  const yCoords = structural.map((b) => b.rect.y);
  const xClusters = clusterRails(xCoords, 2);
  const yClusters = clusterRails(yCoords, 2);

  let snappedCount = 0;
  for (const box of structural) {
    const xShared = xClusters.some(
      (c) => c.length >= 2 && box.rect.x >= c[0]! - 2 && box.rect.x <= c[c.length - 1]! + 2
    );
    const yShared = yClusters.some(
      (c) => c.length >= 2 && box.rect.y >= c[0]! - 2 && box.rect.y <= c[c.length - 1]! + 2
    );
    if (xShared || yShared) snappedCount++;
  }
  const railSnapRatio =
    structural.length <= 1 ? 1 : r4(clamp01(snappedCount / structural.length));

  // 3. Focal dominance, RMS salience contrast, and typographic scale spread
  const saliences: number[] = [];
  const textSizes: number[] = [];

  for (const box of fgBoxes) {
    const clipped = clipRectToViewport(box.rect, vw, vh);
    if (!clipped) continue;
    const areaShare = clamp01((clipped.w * clipped.h) / viewportArea);
    const bgHex = box.filled && box.bgHex ? box.bgHex : pageBg;
    const contrastWeight =
      box.colorHex && bgHex ? Math.abs(computeApcaLc(box.colorHex, bgHex)) / 106 : 0.35;
    const typeWeight = (box.font.sizePx / 14) * (0.7 + (box.font.weight / 900) * 0.6);
    const bgC = box.filled && box.bgHex ? hexToOklch(box.bgHex)[1] : 0;
    const fgC = box.colorHex ? hexToOklch(box.colorHex)[1] : 0;
    const chromaWeight = 1 + 1.8 * Math.max(bgC, fgC);
    const headingBoost =
      box.headingLevel === 1 ? 1.85 : box.headingLevel === 2 ? 1.35 : box.headingLevel === 3 ? 1.15 : 1.0;

    const salience =
      (0.35 + 1.6 * Math.sqrt(areaShare)) *
      (0.45 + contrastWeight) *
      typeWeight *
      chromaWeight *
      headingBoost;
    saliences.push(salience);

    if (box.text && box.text.trim().length > 0) {
      textSizes.push(box.font.sizePx);
    }
  }

  saliences.sort((a, b) => b - a);
  let focalDominanceRatio = 1;
  let rmsSalienceContrast = 0;
  if (saliences.length >= 2) {
    const top = saliences[0]!;
    const rest = saliences.slice(1);
    const restMean = rest.reduce((acc, v) => acc + v, 0) / rest.length;
    focalDominanceRatio = restMean > 1e-6 ? r3(top / restMean) : 1;

    const mean = saliences.reduce((acc, v) => acc + v, 0) / saliences.length;
    const variance =
      saliences.reduce((acc, v) => acc + (v - mean) ** 2, 0) / saliences.length;
    rmsSalienceContrast = mean > 1e-6 ? r4(Math.sqrt(variance) / mean) : 0;
  }

  const typeScaleSpread =
    textSizes.length >= 2
      ? r3(Math.max(...textSizes) / Math.max(1, Math.min(...textSizes)))
      : 1;

  // 4. Body measure (in ch) and line-height ratio
  const bodyBoxes = fgBoxes.filter(
    (b) =>
      b.role === "paragraph" ||
      b.tag === "p" ||
      (b.headingLevel === null && !isInteractiveBox(b) && (b.text?.length ?? 0) >= 40)
  );
  let bodyMeasureCh = 0;
  const lineHeightRatios: number[] = [];

  for (const b of bodyBoxes) {
    const isMono = /mono|code|courier/i.test(b.font.family);
    const charAdvancePx = Math.max(4, b.font.sizePx * (isMono ? 0.6 : 0.52));
    const boxWidthCh = b.rect.w / charAdvancePx;
    const textLen = (b.text ?? "").trim().length;
    const estCh =
      (b.textLines ?? 1) >= 2
        ? boxWidthCh
        : textLen > 0
          ? Math.min(boxWidthCh, Math.max(textLen, (b.textExtent?.w ?? b.rect.w) / charAdvancePx))
          : boxWidthCh;
    if (estCh > bodyMeasureCh) bodyMeasureCh = estCh;

    if (b.font.lineHeightPx && b.font.lineHeightPx > 0) {
      lineHeightRatios.push(b.font.lineHeightPx / b.font.sizePx);
    } else if (b.textLines && b.textLines >= 2) {
      const innerH = Math.max(b.font.sizePx, b.rect.h - b.paddingPx[0] - b.paddingPx[2]);
      lineHeightRatios.push(innerH / b.textLines / b.font.sizePx);
    }
  }

  const lineHeightRatio =
    lineHeightRatios.length > 0
      ? r3(lineHeightRatios.reduce((s, v) => s + v, 0) / lineHeightRatios.length)
      : bodyBoxes.length > 0
        ? 1.45
        : 0;

  return {
    whitespaceRatio,
    quadtreeDensityEntropy,
    quadtreeDensityEntropy4x4: h4,
    quadtreeDensityEntropy8x8: h8,
    xRailCount: xClusters.length,
    yRailCount: yClusters.length,
    railSnapRatio,
    focalDominanceRatio,
    rmsSalienceContrast,
    typeScaleSpread,
    chromaticAreaRatio,
    bodyMeasureCh: r3(bodyMeasureCh),
    lineHeightRatio
  };
}

function l2Normalize(vec: readonly number[]): PerceptualVector {
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (norm <= 1e-9) {
    return vec.map(() => 0);
  }
  return vec.map((v) => r4(v / norm));
}

/**
 * Computes a normalized 16-float PerceptualVector fingerprint from a RenderedObservation
 * so structurally similar layouts match via cosine similarity even with zero lexical overlap.
 */
export function computePerceptualVector(
  obs: RenderedObservation,
  precomputedField?: PerceptualFieldMetrics
): PerceptualVector {
  const field = precomputedField ?? obs.perceptualField ?? computePerceptualField(obs);
  const payload = getObservationPayload(obs);
  const pageBg = payload.medium === "web_dom" ? payload.pageBackgroundHex : obs.pageBackgroundHex;
  const boxes = (payload.medium === "web_dom" ? payload.boxes : obs.boxes).filter(isVisibleBox);
  const motion =
    payload.medium === "web_dom"
      ? (payload.motionTelemetry ?? obs.motionTelemetry)
      : obs.motionTelemetry;

  const groundL = clamp01(hexToOklch(pageBg)[0]);

  const textBoxes = boxes.filter((b) => Boolean(b.text) && Boolean(b.colorHex));
  let contrastSum = 0;
  for (const b of textBoxes) {
    const bg = b.filled && b.bgHex ? b.bgHex : pageBg;
    contrastSum += Math.abs(computeApcaLc(b.colorHex!, bg)) / 106;
  }
  const meanContrast = textBoxes.length > 0 ? clamp01(contrastSum / textBoxes.length) : 0.7;

  const radii = boxes.filter((b) => b.radiusPx > 0).map((b) => Math.min(24, b.radiusPx));
  const avgRadiusNorm =
    radii.length > 0
      ? clamp01(radii.reduce((a, b) => a + b, 0) / radii.length / 24)
      : 0;

  const interactiveCount = boxes.filter(isInteractiveBox).length;
  const interactiveDensity = clamp01(interactiveCount / Math.max(1, boxes.length));
  const settleMs = motion?.settleMs ?? obs.computedTokens?.durationsMs?.[0] ?? 180;
  const motionPaceNorm = clamp01(settleMs / 600);

  const raw: number[] = [
    clamp01(field.whitespaceRatio),
    clamp01(field.quadtreeDensityEntropy),
    clamp01(field.railSnapRatio),
    clamp01(field.xRailCount / 12),
    clamp01(field.yRailCount / 16),
    clamp01((field.focalDominanceRatio - 1) / 4),
    clamp01(field.rmsSalienceContrast / 1.5),
    clamp01((field.typeScaleSpread - 1) / 3),
    clamp01(field.chromaticAreaRatio),
    clamp01(field.bodyMeasureCh / 120),
    clamp01((field.lineHeightRatio - 1) / 1),
    groundL,
    meanContrast,
    avgRadiusNorm,
    interactiveDensity,
    motionPaceNorm
  ];

  return l2Normalize(raw);
}

/**
 * Computes a normalized 16-float PerceptualVector directly from a DesignIR when
 * measured perceptualField is absent or attached.
 */
export function computeDesignIRPerceptualVector(ir: DesignIR): PerceptualVector {
  if (ir.perceptualVector && ir.perceptualVector.length === 16) {
    return [...ir.perceptualVector];
  }
  const pf = ir.perceptualField;
  const groundL = clamp01(ir.visual.palette.ground.oklch[0]);
  const inkLc = Math.abs(computeApcaLc(ir.visual.palette.ink.hex, ir.visual.palette.ground.hex));
  const typeSpread =
    ir.typography.roles.display.sizePx / Math.max(1, ir.typography.roles.body.sizePx);
  const bodyLhRatio =
    ir.typography.roles.body.lineHeightPx / Math.max(1, ir.typography.roles.body.sizePx);
  const bodyMeasure = pf?.bodyMeasureCh ?? ir.typography.roles.body.maxMeasureCh ?? 65;
  const buttonR = Math.min(24, ir.visual.surfaceTreatment.radiiByRole.button ?? 6);
  const settleMs = ir.motionTelemetry?.settleMs ?? ir.motion.durationsMs.control;

  const raw: number[] = [
    clamp01(pf?.whitespaceRatio ?? 0.6),
    clamp01(pf?.quadtreeDensityEntropy ?? 0.45),
    clamp01(pf?.railSnapRatio ?? 0.9),
    clamp01((pf?.xRailCount ?? 3) / 12),
    clamp01((pf?.yRailCount ?? 5) / 16),
    clamp01(((pf?.focalDominanceRatio ?? 2.2) - 1) / 4),
    clamp01((pf?.rmsSalienceContrast ?? 0.45) / 1.5),
    clamp01((typeSpread - 1) / 3),
    clamp01(pf?.chromaticAreaRatio ?? 0.12),
    clamp01(bodyMeasure / 120),
    clamp01((bodyLhRatio - 1) / 1),
    groundL,
    clamp01(inkLc / 106),
    clamp01(buttonR / 24),
    0.2,
    clamp01(settleMs / 600)
  ];

  return l2Normalize(raw);
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-9) return 0;
  return r4(Math.max(-1, Math.min(1, dot / denom)));
}
