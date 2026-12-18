import type { OklchTuple } from "@palate/ir";

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return { r, g, b };
}

export function rgbToHex(rgb: RGB): string {
  const clampByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${clampByte(rgb.r)}${clampByte(rgb.g)}${clampByte(rgb.b)}`;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

export function hexToOklch(hex: string): OklchTuple {
  const { r, g, b } = hexToRgb(hex);
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bVal = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const C = Math.sqrt(a * a + bVal * bVal);
  let H = C < 1e-6 ? 0 : (Math.atan2(bVal, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  if (H >= 360) H -= 360;

  return [
    Number(Math.max(0, Math.min(1, L)).toFixed(4)),
    Number(Math.max(0, Math.min(0.5, C)).toFixed(4)),
    Number(H.toFixed(2))
  ];
}

function oklchToLinearSrgbRaw(oklch: OklchTuple): RGB {
  const [L, C, H] = oklch;
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  };
}

function isInSrgbGamut(rgb: RGB): boolean {
  const eps = 1e-4;
  return (
    rgb.r >= -eps &&
    rgb.r <= 1 + eps &&
    rgb.g >= -eps &&
    rgb.g <= 1 + eps &&
    rgb.b >= -eps &&
    rgb.b <= 1 + eps
  );
}

export function clampOklchToSrgbGamut(oklch: OklchTuple): OklchTuple {
  const [L, C, H] = oklch;
  const clampedL = Math.max(0, Math.min(1, L));
  const normH = ((H % 360) + 360) % 360;
  if (isInSrgbGamut(oklchToLinearSrgbRaw([clampedL, C, normH]))) {
    return [Number(clampedL.toFixed(4)), Number(C.toFixed(4)), Number(normH.toFixed(2))];
  }

  let lo = 0;
  let hi = C;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (isInSrgbGamut(oklchToLinearSrgbRaw([clampedL, mid, normH]))) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return [Number(clampedL.toFixed(4)), Number(lo.toFixed(4)), Number(normH.toFixed(2))];
}

export function oklchToHex(oklch: OklchTuple): string {
  const safe = clampOklchToSrgbGamut(oklch);
  const lin = oklchToLinearSrgbRaw(safe);
  return rgbToHex({
    r: linearToSrgb(lin.r),
    g: linearToSrgb(lin.g),
    b: linearToSrgb(lin.b)
  });
}

// APCA 0.0.98G-4g (SA98G) exact perceptual contrast algorithm
const APCA = {
  mainTRC: 2.4,
  sRco: 0.2126729,
  sGco: 0.7151522,
  sBco: 0.072175,
  normBG: 0.56,
  normTXT: 0.57,
  revTXT: 0.62,
  revBG: 0.65,
  blkThrs: 0.022,
  blkClmp: 1.414,
  scaleBoW: 1.14,
  scaleWoB: 1.14,
  loBoWoffset: 0.027,
  loWoBoffset: 0.027,
  deltaYmin: 0.0005,
  loClip: 0.1
} as const;

function apcaLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const y =
    APCA.sRco * r ** APCA.mainTRC +
    APCA.sGco * g ** APCA.mainTRC +
    APCA.sBco * b ** APCA.mainTRC;
  return y > APCA.blkThrs ? y : y + (APCA.blkThrs - y) ** APCA.blkClmp;
}

export function computeApcaLc(fgHex: string, bgHex: string): number {
  const txtY = apcaLuminance(fgHex);
  const bgY = apcaLuminance(bgHex);
  if (Math.abs(bgY - txtY) < APCA.deltaYmin) {
    return 0;
  }

  if (bgY > txtY) {
    const sapc = (bgY ** APCA.normBG - txtY ** APCA.normTXT) * APCA.scaleBoW;
    if (sapc < APCA.loClip) return 0;
    return Number(((sapc - APCA.loBoWoffset) * 100).toFixed(2));
  }

  const sapc = (bgY ** APCA.revBG - txtY ** APCA.revTXT) * APCA.scaleWoB;
  if (sapc > -APCA.loClip) return 0;
  return Number(((sapc + APCA.loWoBoffset) * 100).toFixed(2));
}

export interface ReconciledColorResult {
  hex: string;
  oklch: OklchTuple;
  achievedLc: number;
}

export function reconcileColorForApca(
  fgOklch: OklchTuple,
  bgHex: string,
  minApcaLc: number
): ReconciledColorResult {
  const bgOklch = hexToOklch(bgHex);
  const currentHex = oklchToHex(fgOklch);
  const currentLc = computeApcaLc(currentHex, bgHex);
  if (Math.abs(currentLc) >= minApcaLc) {
    return { hex: currentHex, oklch: fgOklch, achievedLc: currentLc };
  }

  const [, baseC, baseH] = fgOklch;
  const searchDarker = bgOklch[0] >= 0.5;

  let lo = searchDarker ? 0.0 : bgOklch[0];
  let hi = searchDarker ? bgOklch[0] : 1.0;
  let best: ReconciledColorResult | null = null;

  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    const candidateOklch = clampOklchToSrgbGamut([mid, baseC, baseH]);
    const candidateHex = oklchToHex(candidateOklch);
    const lc = computeApcaLc(candidateHex, bgHex);

    if (Math.abs(lc) >= minApcaLc) {
      best = { hex: candidateHex, oklch: candidateOklch, achievedLc: lc };
      if (searchDarker) {
        lo = mid;
      } else {
        hi = mid;
      }
    } else {
      if (searchDarker) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
  }

  if (best) {
    return best;
  }

  const fallbackL = searchDarker ? 0.05 : 0.98;
  const fallbackOklch = clampOklchToSrgbGamut([fallbackL, Math.min(baseC, 0.04), baseH]);
  const fallbackHex = oklchToHex(fallbackOklch);
  return {
    hex: fallbackHex,
    oklch: fallbackOklch,
    achievedLc: computeApcaLc(fallbackHex, bgHex)
  };
}

/**
 * Sparse empirical coupling P1: derives polarity-safe neutral ink from a surface fill
 * (L = 0.18 on surfaces with L >= 0.60, else L = 0.97).
 */
export function derivePolarityInk(surfaceHex: string): ReconciledColorResult {
  const [L, , H] = hexToOklch(surfaceHex);
  const targetL = L >= 0.6 ? 0.18 : 0.97;
  const oklch = clampOklchToSrgbGamut([targetL, 0.004, H]);
  const hex = oklchToHex(oklch);
  return {
    hex,
    oklch,
    achievedLc: computeApcaLc(hex, surfaceHex)
  };
}

/**
 * Sparse empirical coupling P3: derives a border color conditioned on fill category,
 * preserving fill hue on tinted fills and stepping lightness darker on light fills
 * (or lighter on dark fills).
 */
export function deriveTintedBorder(fillHex: string): { hex: string; oklch: OklchTuple } {
  const [L, C, H] = hexToOklch(fillHex);
  const nextL = L >= 0.5 ? Math.max(0.12, L - 0.15) : Math.min(0.85, L + 0.14);
  const nextC = C >= 0.02 ? Math.min(0.22, C * 1.1) : C;
  const oklch = clampOklchToSrgbGamut([nextL, nextC, H]);
  return { hex: oklchToHex(oklch), oklch };
}
