import {
  CANONICAL_ONTOLOGY_NODES,
  ONTOLOGY_NODE_MAP,
  type DesignIR,
  type OntologyLayerId,
  type OntologyNodeSpec
} from "@palate/ir";
import { computeApcaLc } from "@palate/solver";
import {
  branchIdOf,
  resolveCanonicalNodeId,
  sectorTag,
  shortSourceName,
  type OntologyGraphLink,
  type RealGraphModel
} from "./realStore.js";

/**
 * Verified public sites whose HTTP headers allow official live iframe embedding
 * (no X-Frame-Options: DENY/SAMEORIGIN and no restrictive CSP frame-ancestors).
 */
export const EMBEDDABLE_SOURCE_IDS = new Set<string>([
  "src:chai-discovery",
  "src:thinking-machines",
  "src:teenage-engineering",
  "src:physical-intelligence",
  "src:anatomy"
]);

export type Vec3 = [number, number, number];
export type ContinuumTopology = "cloud" | "mosaic" | "ontology";

export interface SourceManifoldPoint {
  sourceId: string;
  ir: DesignIR;
  name: string;
  sector: string;
  likenessPos: Vec3;
  mosaicPos: Vec3;
  strataPos: Vec3;
  featureVector: number[];
  groundHex: string;
  surfaceHex: string;
  elevatedHex: string;
  inkHex: string;
  accentHex: string;
  hairlineHex: string;
  signatureHex: string;
  groundRgb: [number, number, number];
  accentRgb: [number, number, number];
  inkRgb: [number, number, number];
  isDark: boolean;
  apcaLc: number;
  agreementCount: number;
  contradictionCount: number;
  primaryBranchId: string;
  touchedBranchIds: string[];
}

export interface OntologyManifoldNode {
  spec: OntologyNodeSpec;
  layerIndex: number;
  likenessPos: Vec3;
  mosaicPos: Vec3;
  strataPos: Vec3;
  densityScore: number;
  status: "measured" | "inferred" | "open";
  measuredValues: number;
  correctionsCount: number;
  contradictionsCount: number;
  agreementsCount: number;
  rgb: [number, number, number];
}

export interface MicroSpecimenTile {
  id: string;
  sourceId: string | null;
  ontologyNodeId: string;
  cloudPos: Vec3;
  mosaicPos: Vec3;
  ontologyPos: Vec3;
  fillRgb: [number, number, number];
  innerRgb: [number, number, number];
  scale: number;
  sortKey: number;
}

export interface ManifoldLink3D {
  id: string;
  fromCloud: Vec3;
  toCloud: Vec3;
  fromMosaic: Vec3;
  toMosaic: Vec3;
  fromOntology: Vec3;
  toOntology: Vec3;
  fromKey: string;
  toKey: string;
  linkType: OntologyGraphLink["type"] | "likeness" | "participates";
  rationale: string;
  rgb: [number, number, number];
}

export interface NeighborMatch {
  sourceId: string;
  name: string;
  sector: string;
  similarityPct: number;
  sharedTraits: string[];
  accentHex: string;
  groundHex: string;
}

export interface ManifoldSceneData {
  sources: SourceManifoldPoint[];
  sourceMap: Map<string, SourceManifoldPoint>;
  ontologyNodes: OntologyManifoldNode[];
  ontologyNodeMap: Map<string, OntologyManifoldNode>;
  particles: MicroSpecimenTile[];
  links: ManifoldLink3D[];
  strataBands: Array<{
    layer: OntologyLayerId;
    label: string;
    y: number;
    radius: number;
  }>;
}

const LAYER_ORDER: OntologyLayerId[] = [
  "dimensions",
  "combinations",
  "quality",
  "practice",
  "facet"
];

const LAYER_LABELS: Record<OntologyLayerId, string> = {
  dimensions: "Dimensions",
  combinations: "Combinations",
  quality: "Quality",
  practice: "Practice",
  facet: "Facets"
};

const LAYER_Y: Record<OntologyLayerId, number> = {
  dimensions: 3.1,
  combinations: 1.55,
  quality: 0.0,
  practice: -1.55,
  facet: -3.1
};

const LAYER_RADIUS: Record<OntologyLayerId, number> = {
  dimensions: 6.2,
  combinations: 4.3,
  quality: 5.6,
  practice: 5.2,
  facet: 4.1
};

export function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.slice(0, 6);
  const n = Number.parseInt(full, 16);
  if (Number.isNaN(n)) return [0.14, 0.14, 0.15];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
}

function deterministicHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function signedHash(seed: string): number {
  return deterministicHash(seed) * 2 - 1;
}

function gaussHash(seed: string): number {
  const u1 = Math.max(0.0001, deterministicHash(`${seed}:u1`));
  const u2 = deterministicHash(`${seed}:u2`);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function medianRadius(ir: DesignIR): number {
  const vals = Object.values(ir.visual.surfaceTreatment.radiiByRole)
    .map((r) => (r >= 999 ? 28 : Math.min(28, r)))
    .sort((a, b) => a - b);
  if (vals.length === 0) return 4;
  return vals[Math.floor(vals.length / 2)] ?? 4;
}

function computeSourceFeatureVector(ir: DesignIR): number[] {
  const groundL = ir.visual.palette.ground.oklch?.[0] ?? (ir.visual.polarity === "dark" ? 0.14 : 0.96);
  const accentC = ir.visual.palette.accent.oklch?.[1] ?? 0.08;
  const accentH = ((ir.visual.palette.accent.oklch?.[2] ?? 220) % 360) * (Math.PI / 180);
  const apca =
    Math.min(108, Math.abs(computeApcaLc(ir.visual.palette.ink.hex, ir.visual.palette.ground.hex))) /
    108;
  const radNorm = Math.min(1, medianRadius(ir) / 24);
  const hasSerif = ir.typography.families.serif ? 1 : 0;
  const displayRatio =
    ir.typography.roles.display.sizePx / Math.max(12, ir.typography.roles.body.sizePx);
  const isMonoHeavy =
    ir.typography.hierarchyMode === "editorial_flat" || displayRatio < 2.1 ? 0.8 : 0.25;
  const voiceEditorial =
    ir.voice.register === "editorial_workshop"
      ? 1
      : ir.voice.register === "telemetry_technical"
        ? 0.2
        : 0.55;
  const darkFlag = ir.visual.polarity === "dark" ? 0 : 1;

  return [
    groundL * 1.45,
    darkFlag * 0.9,
    radNorm * 0.95,
    hasSerif * 0.85,
    accentC * 3.2,
    Math.cos(accentH) * 0.55,
    Math.sin(accentH) * 0.55,
    apca * 0.65,
    isMonoHeavy * 0.45,
    voiceEditorial * 0.65
  ];
}

function euclidean(a: number[], b: number[]): number {
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function relaxPositions(points: Vec3[], minDist: number, iterations = 36): void {
  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i]!;
        const b = points[j]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const dz = b[2] - a[2];
        const dist = Math.hypot(dx, dy, dz) || 0.001;
        if (dist < minDist) {
          const push = ((minDist - dist) / dist) * 0.34;
          a[0] -= dx * push;
          a[1] -= dy * push * 0.68;
          a[2] -= dz * push;
          b[0] += dx * push;
          b[1] += dy * push * 0.68;
          b[2] += dz * push;
        }
      }
    }
  }
}

function calibrateTilePigment(rgb: [number, number, number]): [number, number, number] {
  const lum = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
  if (lum > 0.91) {
    return [rgb[0] * 0.94, rgb[1] * 0.935, rgb[2] * 0.92];
  }
  return rgb;
}

function rgbToHueLightness2D(rgb: [number, number, number]): { hx: number; ly: number } {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = max === 0 ? 0 : d / max;

  if (sat < 0.11) {
    return { hx: 0.04 + lum * 0.34, ly: lum };
  }
  let hue = 0;
  if (d > 0) {
    if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) hue = ((b - r) / d + 2) / 6;
    else hue = ((r - g) / d + 4) / 6;
  }
  return { hx: 0.38 + hue * 0.6, ly: lum };
}

export function buildManifoldScene(model: RealGraphModel): ManifoldSceneData {
  const prelimSources = model.irs.map((ir) => {
    const pal = ir.visual.palette;
    const groundL = pal.ground.oklch?.[0] ?? (ir.visual.polarity === "dark" ? 0.14 : 0.96);
    const accentC = pal.accent.oklch?.[1] ?? 0.08;
    const accentH = ((pal.accent.oklch?.[2] ?? 200) % 360) * (Math.PI / 180);
    const rad = medianRadius(ir);
    const apcaLc = Math.round(Math.abs(computeApcaLc(pal.ink.hex, pal.ground.hex)));
    const isDark = groundL < 0.52;
    const hasSerif = Boolean(ir.typography.families.serif);

    const verdicts = model.connections.touchedClaims.filter(
      (v) =>
        v.supportingSources.includes(ir.source.id) || v.contradictingSources.includes(ir.source.id)
    );
    const agreements = verdicts.filter((v) => v.supportingSources.includes(ir.source.id)).length;
    const contradictions = verdicts.filter((v) =>
      v.contradictingSources.includes(ir.source.id)
    ).length;

    const branchCounts = new Map<string, number>();
    for (const r of ir.rules) {
      const b = branchIdOf(r.ontologyNodeId ?? r.dimension);
      branchCounts.set(b, (branchCounts.get(b) ?? 0) + 1);
    }
    const touchedBranches = Array.from(
      new Set(["look", "layout", "words", "motion", ...branchCounts.keys()])
    );
    let primaryBranchId = "look";
    let bestCount = -1;
    for (const [b, c] of branchCounts.entries()) {
      if (c > bestCount) {
        bestCount = c;
        primaryBranchId = b;
      }
    }

    return {
      ir,
      vec: computeSourceFeatureVector(ir),
      groundL,
      rad,
      hasSerif,
      accentC,
      accentH,
      apcaLc,
      isDark,
      agreements,
      contradictions,
      touchedBranches,
      primaryBranchId
    };
  });

  const orderByLum = prelimSources
    .map((s, idx) => ({
      idx,
      key: s.groundL + s.accentC * 0.14 + deterministicHash(s.ir.source.id) * 0.03
    }))
    .sort((a, b) => a.key - b.key);
  const rankX = new Array<number>(prelimSources.length).fill(0);
  orderByLum.forEach((entry, rank) => {
    const norm = prelimSources.length > 1 ? (rank / (prelimSources.length - 1)) * 2 - 1 : 0;
    rankX[entry.idx] = norm;
  });

  const rawCloud: Vec3[] = prelimSources.map((s, idx) => {
    const rx = rankX[idx] ?? 0;
    const x = rx * 5.8 + (s.isDark ? -0.45 : 0.1);
    const y =
      (1 - Math.min(1, s.rad / 20)) * 2.6 -
      1.1 +
      (s.hasSerif ? 0.55 : -0.3) +
      signedHash(`${s.ir.source.id}:y`) * 0.9;
    const z =
      (s.hasSerif ? 2.1 : -1.4) +
      Math.sin(s.accentH) * (2.3 + s.accentC * 7.2) +
      signedHash(`${s.ir.source.id}:z`) * 1.4;
    return [x, y, z];
  });

  relaxPositions(rawCloud, 3.25, 38);

  if (rawCloud.length > 0) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of rawCloud) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    cx /= rawCloud.length;
    cy /= rawCloud.length;
    cz /= rawCloud.length;
    for (const p of rawCloud) {
      p[0] = Math.max(-6.2, Math.min(6.2, p[0] - cx));
      p[1] = Math.max(-2.7, Math.min(2.8, p[1] - cy));
      p[2] = Math.max(-5.2, Math.min(5.2, p[2] - cz));
    }
  }

  const sources: SourceManifoldPoint[] = prelimSources.map((item, idx) => {
    const pal = item.ir.visual.palette;
    const angle = (idx / Math.max(1, prelimSources.length)) * Math.PI * 2 - Math.PI / 2;
    const ringR = idx % 2 === 0 ? 8.3 : 9.1;
    const strataY = ((idx % 4) - 1.5) * 0.95;
    const accentL = pal.accent.oklch?.[0] ?? 0.5;
    const accentC = pal.accent.oklch?.[1] ?? 0.05;
    const signatureHex =
      accentC >= 0.04 && accentL < 0.88
        ? pal.accent.hex
        : item.isDark
          ? pal.ground.hex
          : pal.ink.hex;

    return {
      sourceId: item.ir.source.id,
      ir: item.ir,
      name: shortSourceName(item.ir),
      sector: sectorTag(item.ir),
      likenessPos: rawCloud[idx]!,
      mosaicPos: [0, 0, 0],
      strataPos: [Math.cos(angle) * ringR, strataY, Math.sin(angle) * ringR],
      featureVector: item.vec,
      groundHex: pal.ground.hex,
      surfaceHex: pal.surface.hex,
      elevatedHex: pal.elevated.hex,
      inkHex: pal.ink.hex,
      accentHex: pal.accent.hex,
      hairlineHex: pal.hairline.hex,
      signatureHex,
      groundRgb: hexToRgbNorm(pal.ground.hex),
      accentRgb: hexToRgbNorm(pal.accent.hex),
      inkRgb: hexToRgbNorm(pal.ink.hex),
      isDark: item.isDark,
      apcaLc: item.apcaLc,
      agreementCount: item.agreements,
      contradictionCount: item.contradictions,
      primaryBranchId: item.primaryBranchId,
      touchedBranchIds: item.touchedBranches
    };
  });

  const sourceMap = new Map<string, SourceManifoldPoint>(sources.map((s) => [s.sourceId, s]));

  const depth1ByLayer = new Map<OntologyLayerId, OntologyNodeSpec[]>();
  for (const layer of LAYER_ORDER) depth1ByLayer.set(layer, []);
  for (const spec of CANONICAL_ONTOLOGY_NODES) {
    if (spec.depth === 1) depth1ByLayer.get(spec.layer)?.push(spec);
  }

  const ontologyNodes: OntologyManifoldNode[] = [];
  const ontologyNodeMap = new Map<string, OntologyManifoldNode>();

  for (let layerIdx = 0; layerIdx < LAYER_ORDER.length; layerIdx++) {
    const layer = LAYER_ORDER[layerIdx]!;
    const specs = depth1ByLayer.get(layer) ?? [];
    const yStrata = LAYER_Y[layer];
    const rStrata = LAYER_RADIUS[layer];

    specs.forEach((spec, idx) => {
      const ev = model.ontologyEvidence.get(spec.id);
      const densityScore = ev?.densityScore ?? 0;
      const status = ev?.status ?? "open";
      const contradictionsCount = ev?.contradictsCount ?? 0;
      const agreementsCount = ev?.supportsCount ?? 0;
      const trajCount = ev?.trajectoriesCount ?? 0;

      const theta = (idx / Math.max(1, specs.length)) * Math.PI * 2 + layerIdx * 0.44;
      const strataPos: Vec3 = [Math.cos(theta) * rStrata, yStrata, Math.sin(theta) * rStrata];
      const haloR = 7.4 + (layerIdx % 2) * 0.9;
      const likenessPos: Vec3 = [
        Math.cos(theta) * haloR,
        (2 - layerIdx) * 1.4 + signedHash(`${spec.id}:ly`) * 0.25,
        Math.sin(theta) * haloR
      ];
      const mosaicX = (idx / Math.max(1, specs.length - 1) - 0.5) * 10.4;
      const mosaicPos: Vec3 = [mosaicX, (2 - layerIdx) * 1.35, 0];

      let rgb: [number, number, number] = [0.55, 0.56, 0.58];
      if (contradictionsCount > 0) rgb = [0.71, 0.23, 0.16];
      else if (agreementsCount > 0 || trajCount > 0 || (ev?.correctionsCount ?? 0) > 0)
        rgb = [0.22, 0.42, 0.2];
      else if (status === "measured") rgb = [0.08, 0.09, 0.1];
      else if (status === "inferred") rgb = [0.34, 0.35, 0.38];

      const node: OntologyManifoldNode = {
        spec,
        layerIndex: layerIdx,
        likenessPos,
        mosaicPos,
        strataPos,
        densityScore,
        status,
        measuredValues: ev?.measuredValues ?? 0,
        correctionsCount: (ev?.correctionsCount ?? 0) + trajCount,
        contradictionsCount,
        agreementsCount,
        rgb
      };
      ontologyNodes.push(node);
      ontologyNodeMap.set(spec.id, node);
    });
  }

  const particles: MicroSpecimenTile[] = [];

  for (const src of sources) {
    const pal = src.ir.visual.palette;
    const tokenRecipe = [
      {
        role: "ground",
        fill: calibrateTilePigment(hexToRgbNorm(pal.ground.hex)),
        inner: hexToRgbNorm(pal.ink.hex),
        count: 58,
        branches: ["look", "quality.accessibility", "combinations.occasion"]
      },
      {
        role: "surface",
        fill: calibrateTilePigment(hexToRgbNorm(pal.surface.hex)),
        inner: hexToRgbNorm(pal.inkSecondary.hex),
        count: 42,
        branches: ["look", "combinations.pairing", "quality.coherence"]
      },
      {
        role: "elevated",
        fill: calibrateTilePigment(hexToRgbNorm(pal.elevated.hex)),
        inner: hexToRgbNorm(pal.accent.hex),
        count: 30,
        branches: ["layout", "combinations.proportion", "combinations.form_factor"]
      },
      {
        role: "ink",
        fill: hexToRgbNorm(pal.ink.hex),
        inner: calibrateTilePigment(hexToRgbNorm(pal.surface.hex)),
        count: 46,
        branches: ["words", "quality.craft", "practice.review"]
      },
      {
        role: "inkMuted",
        fill: hexToRgbNorm(pal.inkMuted.hex),
        inner: calibrateTilePigment(hexToRgbNorm(pal.ground.hex)),
        count: 32,
        branches: ["information", "practice.process", "provenance"]
      },
      {
        role: "accent",
        fill: hexToRgbNorm(pal.accent.hex),
        inner: calibrateTilePigment(hexToRgbNorm(pal.ground.hex)),
        count: 56,
        branches: ["motion", "combinations.personality", "practice.agent_files"]
      },
      {
        role: "hairline",
        fill: calibrateTilePigment(hexToRgbNorm(pal.hairline.hex)),
        inner: hexToRgbNorm(pal.ink.hex),
        count: 20,
        branches: ["behaviour", "practice.references", "time"]
      }
    ];

    const lobeAngle = deterministicHash(`${src.sourceId}:ang`) * Math.PI * 2;
    const cosL = Math.cos(lobeAngle);
    const sinL = Math.sin(lobeAngle);

    for (const spec of tokenRecipe) {
      for (let k = 0; k < spec.count; k++) {
        const seed = `${src.sourceId}:${spec.role}:${k}`;
        const branchId = spec.branches[k % spec.branches.length]!;
        const targetBranch = ontologyNodeMap.get(branchId) ?? ontologyNodeMap.get("look")!;
        const gx = gaussHash(`${seed}:gx`) * 0.88;
        const gy = gaussHash(`${seed}:gy`) * 0.56;
        const gz = gaussHash(`${seed}:gz`) * 0.72;
        const rx = gx * cosL - gz * sinL;
        const rz = gx * sinL + gz * cosL;

        const shadeT = deterministicHash(`${seed}:sh`) * 0.14;
        const fillRgb = mixRgb(spec.fill, spec.inner, shadeT);

        const cloudPos: Vec3 = [
          src.likenessPos[0] + rx,
          src.likenessPos[1] + gy,
          src.likenessPos[2] + rz
        ];

        const ontologyPos: Vec3 = [
          targetBranch.strataPos[0] + gaussHash(`${seed}:ogx`) * 0.52,
          targetBranch.strataPos[1] + gaussHash(`${seed}:ogy`) * 0.13,
          targetBranch.strataPos[2] + gaussHash(`${seed}:ogz`) * 0.52
        ];

        const hl = rgbToHueLightness2D(fillRgb);
        particles.push({
          id: `tile:${seed}`,
          sourceId: src.sourceId,
          ontologyNodeId: branchId,
          cloudPos,
          mosaicPos: [0, 0, 0],
          ontologyPos,
          fillRgb,
          innerRgb: spec.inner,
          scale: spec.role === "accent" ? 1.04 : 0.78 + deterministicHash(`${seed}:sc`) * 0.3,
          sortKey: hl.hx * 10 + hl.ly
        });
      }
    }
  }

  for (const node of ontologyNodes) {
    const count = node.status === "open" ? 8 : Math.round(14 + node.densityScore * 40);
    const matchingSources = sources.filter((s) => s.touchedBranchIds.includes(node.spec.id));
    for (let k = 0; k < count; k++) {
      const seed = `onto:${node.spec.id}:${k}`;
      const fillRgb = mixRgb(node.rgb, [0.92, 0.92, 0.91], deterministicHash(`${seed}:v`) * 0.22);

      const host =
        matchingSources.length > 0
          ? matchingSources[k % matchingSources.length]!
          : sources[k % Math.max(1, sources.length)];
      const cloudOrigin: Vec3 = host ? host.likenessPos : node.likenessPos;
      const hl = rgbToHueLightness2D(fillRgb);

      particles.push({
        id: seed,
        sourceId: null,
        ontologyNodeId: node.spec.id,
        cloudPos: [
          cloudOrigin[0] + gaussHash(`${seed}:cx`) * 1.25,
          cloudOrigin[1] + gaussHash(`${seed}:cy`) * 0.68,
          cloudOrigin[2] + gaussHash(`${seed}:cz`) * 1.1
        ],
        mosaicPos: [0, 0, 0],
        ontologyPos: [
          node.strataPos[0] + gaussHash(`${seed}:x`) * (0.38 + node.densityScore * 0.28),
          node.strataPos[1] + gaussHash(`${seed}:y`) * 0.13,
          node.strataPos[2] + gaussHash(`${seed}:z`) * (0.38 + node.densityScore * 0.28)
        ],
        fillRgb,
        innerRgb: [0.95, 0.95, 0.94],
        scale: node.status === "open" ? 0.58 : 0.84 + node.densityScore * 0.24,
        sortKey: hl.hx * 10 + hl.ly
      });
    }
  }

  const cols = Math.ceil(Math.sqrt(particles.length * 1.72));
  const rows = Math.ceil(particles.length / cols);
  const cellW = 14.8 / cols;
  const cellH = 8.4 / rows;

  const byHueX = [...particles].sort(
    (a, b) => rgbToHueLightness2D(a.fillRgb).hx - rgbToHueLightness2D(b.fillRgb).hx
  );
  const sourceMosaicAccum = new Map<string, { x: number; y: number; count: number }>();

  for (let col = 0; col < cols; col++) {
    const start = col * rows;
    const slice = byHueX.slice(start, Math.min(byHueX.length, start + rows));
    slice.sort((a, b) => rgbToHueLightness2D(b.fillRgb).ly - rgbToHueLightness2D(a.fillRgb).ly);
    slice.forEach((tile, row) => {
      const mx = (col - (cols - 1) / 2) * cellW;
      const my = ((rows - 1) / 2 - row) * cellH;
      tile.mosaicPos = [mx, my, 0];
      if (tile.sourceId) {
        const acc = sourceMosaicAccum.get(tile.sourceId) ?? { x: 0, y: 0, count: 0 };
        acc.x += mx;
        acc.y += my;
        acc.count += 1;
        sourceMosaicAccum.set(tile.sourceId, acc);
      }
    });
  }

  const mosaicAnchors: Vec3[] = sources.map((s) => {
    const acc = sourceMosaicAccum.get(s.sourceId);
    if (!acc || acc.count === 0) return [0, 0, 0.1];
    return [acc.x / acc.count, acc.y / acc.count, 0.15];
  });
  relaxPositions(mosaicAnchors, 1.55, 22);
  sources.forEach((s, idx) => {
    const p = mosaicAnchors[idx]!;
    s.mosaicPos = [Math.max(-6.4, Math.min(6.4, p[0])), Math.max(-3.6, Math.min(3.6, p[1])), 0.15];
  });

  // Semantic links drawn strictly on hover/selection so resting view stays clean.
  const links: ManifoldLink3D[] = [];
  const seenEdge = new Set<string>();

  for (const a of sources) {
    const ranked = sources
      .filter((b) => b.sourceId !== a.sourceId)
      .map((b) => ({ b, dist: euclidean(a.featureVector, b.featureVector) }))
      .sort((x, y) => x.dist - y.dist)
      .slice(0, 3);

    for (const { b, dist } of ranked) {
      const pairKey = [a.sourceId, b.sourceId].sort().join("--");
      if (seenEdge.has(`like:${pairKey}`)) continue;
      seenEdge.add(`like:${pairKey}`);
      const sim = Math.max(48, Math.round((1 - Math.min(1, dist / 2.9)) * 100));
      links.push({
        id: `lk:like:${pairKey}`,
        fromCloud: a.likenessPos,
        toCloud: b.likenessPos,
        fromMosaic: a.mosaicPos,
        toMosaic: b.mosaicPos,
        fromOntology: a.strataPos,
        toOntology: b.strataPos,
        fromKey: a.sourceId,
        toKey: b.sourceId,
        linkType: "likeness",
        rationale: `${sim}% measured proximity`,
        rgb: [0.22, 0.42, 0.2]
      });
    }
  }

  for (const lk of model.ontologyLinks) {
    const a = ontologyNodeMap.get(lk.sourceBranchId);
    const b = ontologyNodeMap.get(lk.targetBranchId);
    if (!a || !b || lk.sourceBranchId === lk.targetBranchId) continue;
    const key = `ont:${lk.type}:${lk.sourceBranchId}:${lk.targetBranchId}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);

    let rgb: [number, number, number] = [0.16, 0.17, 0.19];
    if (lk.type === "supports" || lk.type === "replaces") rgb = [0.22, 0.42, 0.2];
    else if (lk.type === "contradicts") rgb = [0.71, 0.23, 0.16];
    else if (lk.type === "pairs_with") rgb = [0.14, 0.34, 0.56];
    else if (lk.type === "judges") rgb = [0.54, 0.34, 0.12];

    links.push({
      id: `lk:${lk.id}`,
      fromCloud: a.likenessPos,
      toCloud: b.likenessPos,
      fromMosaic: a.mosaicPos,
      toMosaic: b.mosaicPos,
      fromOntology: a.strataPos,
      toOntology: b.strataPos,
      fromKey: lk.sourceBranchId,
      toKey: lk.targetBranchId,
      linkType: lk.type,
      rationale: lk.rationale,
      rgb
    });
  }

  for (const src of sources) {
    for (const branchId of src.touchedBranchIds.slice(0, 5)) {
      const bNode = ontologyNodeMap.get(branchId);
      if (!bNode) continue;
      links.push({
        id: `lk:part:${src.sourceId}:${branchId}`,
        fromCloud: src.likenessPos,
        toCloud: bNode.likenessPos,
        fromMosaic: src.mosaicPos,
        toMosaic: bNode.mosaicPos,
        fromOntology: src.strataPos,
        toOntology: bNode.strataPos,
        fromKey: src.sourceId,
        toKey: branchId,
        linkType: "participates",
        rationale: `${src.name} measured in ${bNode.spec.name}`,
        rgb: [0.36, 0.37, 0.4]
      });
    }
  }

  return {
    sources,
    sourceMap,
    ontologyNodes,
    ontologyNodeMap,
    particles,
    links,
    strataBands: LAYER_ORDER.map((layer) => ({
      layer,
      label: LAYER_LABELS[layer],
      y: LAYER_Y[layer],
      radius: LAYER_RADIUS[layer]
    }))
  };
}

export function getNearestNeighbors(
  scene: ManifoldSceneData,
  sourceId: string,
  limit = 3
): NeighborMatch[] {
  const origin = scene.sourceMap.get(sourceId);
  if (!origin) return [];

  return scene.sources
    .filter((s) => s.sourceId !== sourceId)
    .map((candidate) => {
      const dist = euclidean(origin.featureVector, candidate.featureVector);
      const similarityPct = Math.max(
        42,
        Math.min(98, Math.round((1 - Math.min(1, dist / 3.1)) * 100))
      );
      const sharedTraits: string[] = [];
      if (origin.isDark === candidate.isDark) {
        sharedTraits.push(origin.isDark ? "Dark ground" : "Light ground");
      }
      if (
        Boolean(origin.ir.typography.families.serif) ===
        Boolean(candidate.ir.typography.families.serif)
      ) {
        sharedTraits.push(origin.ir.typography.families.serif ? "Editorial serif" : "Grotesque sans");
      }
      if (Math.abs(medianRadius(origin.ir) - medianRadius(candidate.ir)) <= 4) {
        sharedTraits.push("Matched radii");
      }
      if (sharedTraits.length === 0) {
        sharedTraits.push(`${candidate.apcaLc} Lc`);
      }
      return {
        sourceId: candidate.sourceId,
        name: candidate.name,
        sector: candidate.sector,
        similarityPct,
        sharedTraits: sharedTraits.slice(0, 2),
        accentHex: candidate.accentHex,
        groundHex: candidate.groundHex
      };
    })
    .sort((a, b) => b.similarityPct - a.similarityPct)
    .slice(0, limit);
}

export function resolveOntologyDisplaySpec(rawId: string): OntologyNodeSpec | undefined {
  return ONTOLOGY_NODE_MAP.get(resolveCanonicalNodeId(rawId));
}
