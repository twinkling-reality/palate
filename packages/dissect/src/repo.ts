import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import type { CodeTraits, DesignIR, GridUnit, InteractiveStateName, Standing } from "@palate/ir";
import { hexToOklch, type CopySlotSample } from "@palate/solver";
import { dissectWebSnapshot } from "./web.js";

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

const SCAN_EXTS = new Set([".css", ".scss", ".ts", ".tsx", ".jsx", ".html", ".vue", ".svelte", ".swift"]);

export interface DissectRepoOptions {
  slug: string;
  name?: string;
  standing?: Standing;
  maxFiles?: number;
}

function collectFiles(root: string, maxFiles: number): string[] {
  const results: string[] = [];
  const stack: string[] = [root];
  while (stack.length > 0 && results.length < maxFiles) {
    const dir = stack.pop()!;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry) || entry.startsWith(".")) continue;
      const full = join(dir, entry);
      let stat;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        stack.push(full);
      } else if (stat.isFile() && SCAN_EXTS.has(extname(entry).toLowerCase()) && stat.size < 400_000) {
        results.push(full);
        if (results.length >= maxFiles) break;
      }
    }
  }
  return results;
}

function normalizeHex(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return null;
}

function topKeys<T>(counts: Map<T, number>): T[] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/**
 * Dissects a local repository into an opaque `repo:<slug>` DesignIR with 18 static
 * code traits and zero local filesystem paths.
 */
export function dissectRepo(repoDir: string, options: DissectRepoOptions): DesignIR {
  const files = collectFiles(repoDir, options.maxFiles ?? 350);

  const hexCounts = new Map<string, number>();
  const sansFonts = new Map<string, number>();
  const monoFonts = new Map<string, number>();
  const fontSizes = new Map<number, number>();
  const radii = new Map<number, number>();
  const spacings = new Map<number, number>();
  const durations = new Map<number, number>();
  const beziers: Array<[number, number, number, number]> = [];
  const uiStrings: CopySlotSample[] = [];
  const detectedStates = new Set<InteractiveStateName>(["rest"]);
  const detectedHeadings = new Set<number>();

  const traits: CodeTraits = {
    usesGradients: false,
    usesShadows: false,
    usesMiddleDots: false,
    usesAllCaps: false,
    usesWidenedTracking: false,
    usesBackdropBlur: false,
    usesEmDashInUi: false,
    usesColoredSideStripes: false,
    usesSprings: false,
    usesEmojiInUi: false,
    honorsReducedMotion: false,
    usesPillControls: false,
    usesHairlineDividers: false,
    supportsDarkMode: false,
    blocksZoom: false,
    usesTabularNums: false,
    usesTextWrapBalance: false,
    usesOklchInCode: false
  };

  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }

    for (const m of text.matchAll(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
      const hex = normalizeHex(m[0]);
      if (hex) hexCounts.set(hex, (hexCounts.get(hex) ?? 0) + 1);
    }
    for (const m of text.matchAll(/font-family\s*:\s*([^;}\n]+)/gi)) {
      const fam = m[1]!.split(",")[0]?.replace(/['"]/g, "").trim();
      if (!fam || fam.startsWith("var(")) continue;
      if (/mono|code/i.test(fam)) monoFonts.set(fam, (monoFonts.get(fam) ?? 0) + 1);
      else sansFonts.set(fam, (sansFonts.get(fam) ?? 0) + 1);
    }
    for (const m of text.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)) {
      const sz = Math.round(Number(m[1]));
      if (sz >= 10 && sz <= 96) fontSizes.set(sz, (fontSizes.get(sz) ?? 0) + 1);
    }
    for (const m of text.matchAll(/border-radius\s*:\s*(\d+)px/gi)) {
      const r = Number(m[1]);
      radii.set(r, (radii.get(r) ?? 0) + 1);
      if (r >= 999) traits.usesPillControls = true;
    }
    for (const m of text.matchAll(/(?:gap|padding|margin)\s*:\s*(\d+)px/gi)) {
      const sp = Number(m[1]);
      if (sp > 0 && sp <= 128) spacings.set(sp, (spacings.get(sp) ?? 0) + 1);
    }
    for (const m of text.matchAll(/(\d{2,4})ms\b/g)) {
      const ms = Number(m[1]);
      if (ms >= 50 && ms <= 1200) durations.set(ms, (durations.get(ms) ?? 0) + 1);
    }
    for (const m of text.matchAll(/cubic-bezier\(\s*([\d.-]+)\s*,\s*([\d.-]+)\s*,\s*([\d.-]+)\s*,\s*([\d.-]+)\s*\)/gi)) {
      const nums: [number, number, number, number] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
      if (nums.every(Number.isFinite)) beziers.push(nums);
    }

    if (/linear-gradient|radial-gradient|conic-gradient/i.test(text)) traits.usesGradients = true;
    if (/box-shadow\s*:\s*(?!none|0\b)/i.test(text)) traits.usesShadows = true;
    if (/backdrop-filter\s*:\s*blur/i.test(text)) traits.usesBackdropBlur = true;
    if (/text-transform\s*:\s*uppercase/i.test(text)) traits.usesAllCaps = true;
    if (/letter-spacing\s*:\s*0\.0[5-9]em|letter-spacing\s*:\s*0\.[1-9]em/i.test(text)) traits.usesWidenedTracking = true;
    if (/prefers-reduced-motion/i.test(text)) traits.honorsReducedMotion = true;
    if (/border(?:-[a-z]+)?\s*:\s*1px\s+solid/i.test(text)) traits.usesHairlineDividers = true;
    if (/prefers-color-scheme\s*:\s*dark|data-theme=["']dark["']/i.test(text)) traits.supportsDarkMode = true;
    if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?/i.test(text)) traits.blocksZoom = true;
    if (/tabular-nums/i.test(text)) traits.usesTabularNums = true;
    if (/text-wrap\s*:\s*balance/i.test(text)) traits.usesTextWrapBalance = true;
    if (/oklch\(/i.test(text)) traits.usesOklchInCode = true;
    if (/spring\(|stiffness\s*:|type:\s*["']spring["']/i.test(text)) traits.usesSprings = true;
    if (/border-left\s*:\s*[3-9]px\s+solid/i.test(text)) traits.usesColoredSideStripes = true;
    if (/:hover\b/.test(text)) detectedStates.add("hover");
    if (/:focus-visible\b|:focus\b/.test(text)) detectedStates.add("focus");
    if (/:active\b/.test(text)) detectedStates.add("pressed");
    if (/:disabled\b|disabled=/.test(text)) detectedStates.add("disabled");
    for (const hm of text.matchAll(/<h([1-6])\b/gi)) {
      detectedHeadings.add(Number(hm[1]));
    }
    for (const bm of text.matchAll(/<button[^>]*>([^<]{2,40})<\/button>/gi)) {
      const label = bm[1]!.trim();
      if (label) {
        if (label.includes("\u2014")) traits.usesEmDashInUi = true;
        if (label.includes("\u00b7")) traits.usesMiddleDots = true;
        uiStrings.push({ slot: "control", text: label });
      }
    }
  }

  traits.detectedStates = [...detectedStates];
  if (detectedHeadings.size > 0) {
    traits.detectedHeadingLevels = [...detectedHeadings].sort((a, b) => a - b);
  }

  const rankedHex = topKeys(hexCounts);
  const neutralHexes = rankedHex.filter((h) => hexToOklch(h)[1] < 0.03);
  const chromaticHexes = rankedHex.filter((h) => hexToOklch(h)[1] >= 0.04);

  const ground = neutralHexes[0] ?? rankedHex[0] ?? "#eaeaea";
  const groundL = hexToOklch(ground)[0];
  const ink =
    neutralHexes.find((h) => Math.abs(hexToOklch(h)[0] - groundL) > 0.5) ??
    (groundL >= 0.5 ? "#050505" : "#f5f5f5");
  const accent = chromaticHexes[0] ?? ink;

  const spacingList = topKeys(spacings);
  const gridUnitPx: GridUnit = spacingList.some((v) => v % 4 !== 0 && v % 2 === 0) ? 2 : 4;
  const topDur = topKeys(durations)[0] ?? 180;
  const topRadii = topKeys(radii);

  return dissectWebSnapshot({
    id: `ir:repo-${options.slug}`,
    sourceId: `src:repo:${options.slug}`,
    name: options.name ?? options.slug,
    handle: `repo:${options.slug}`,
    kind: "repo",
    standing: options.standing ?? "taste",
    license: { spdx: "Owner-Private", redistribution: "owner" },
    colors: { ground, ink, accent },
    radiiByRole: {
      button: topRadii[0] ?? 8,
      panel: topRadii.find((r) => r > 0 && r < 999) ?? 12
    },
    families: {
      sans: { name: topKeys(sansFonts)[0] ?? "Geist", fallbacks: ["sans-serif"], classification: "neo_grotesque" },
      mono: { name: topKeys(monoFonts)[0] ?? "Geist Mono", fallbacks: ["monospace"], classification: "technical_mono" }
    },
    typeSizes: {
      body: topKeys(fontSizes).find((s) => s >= 13 && s <= 18) ?? 14
    },
    grid: {
      columns: 12,
      columnGapPx: 16,
      maxContentWidthPx: 1200,
      containerPaddingPx: 24,
      baseUnitPx: gridUnitPx
    },
    spacingScalePx: spacingList.length > 0 ? Array.from(new Set([0, ...spacingList.slice(0, 7)])).sort((a, b) => a - b) : [0, 4, 8, 12, 16, 24, 32],
    curves: beziers[0] ? { primary: beziers[0] } : undefined,
    durationsMs: {
      micro: Math.max(80, Math.round(topDur * 0.7)),
      control: topDur,
      panel: Math.round(topDur * 1.25),
      stage: Math.round(topDur * 1.8)
    },
    uiStrings: uiStrings.slice(0, 60),
    codeTraits: traits
  });
}
