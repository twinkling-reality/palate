import {
  CANONICAL_ONTOLOGY_LINKS,
  CANONICAL_ONTOLOGY_NODES,
  ONTOLOGY_NODE_MAP,
  resolveOntologyAlias,
  resolveTrajectoryMedium,
  type AcceptanceGatedCheck,
  type DesignIR,
  type EvidenceStatus,
  type MediumKind,
  type OntologyLayerId,
  type OntologyLinkType,
  type OntologyNodeSpec,
  type PreferenceTrajectory,
  type RuleNode,
  type SkillArtifact,
  type Standing,
  type TastePosteriorState
} from "@palate/ir";
import {
  DesignGraph,
  type AxiomSkillContradiction,
  type ClaimVerdict,
  type ConnectionAnalysis,
  type CorrectionEvidenceInput,
  type CraftConceptState,
  type OntologyEvidenceStats,
  type OwnerTasteAxiom
} from "@palate/graph";
import {
  createInitialTastePosterior,
  selectNextCalibrationPair,
  solveIR,
  updateTastePosterior,
  type ActiveCalibrationPair,
  type SolveReport
} from "@palate/solver";
import type { PublicFixtureBundle } from "./fixturesData.js";
import {
  buildCalibrationTrajectoryPayload,
  type CalibrationPairSpec
} from "../data/calibrationPairs.js";
import {
  buildActiveCalibrationTrajectoryPayload,
  type ParametricSpecimenPair
} from "../data/parametricSpecimens.js";

export type MediumFilterValue = "all" | "web_dom" | "timeline_cut" | "audio_mix" | "prose_doc";

export interface EnrichedOntologyEvidence extends OntologyEvidenceStats {
  densityScore: number;
}

export interface OntologyGraphLink {
  id: string;
  source: string;
  target: string;
  sourceBranchId: string;
  targetBranchId: string;
  type: OntologyLinkType;
  rationale: string;
  sourceKind: "canonical" | "evidence" | "trajectory";
}

export interface RealGraphModel {
  graph: DesignGraph;
  irs: DesignIR[];
  irMap: Map<string, DesignIR>;
  skills: SkillArtifact[];
  skillMap: Map<string, SkillArtifact>;
  trajectories: PreferenceTrajectory[];
  trajectoryMap: Map<string, PreferenceTrajectory>;
  checks: AcceptanceGatedCheck[];
  checkMap: Map<string, AcceptanceGatedCheck>;
  craftSummary: CraftConceptState[];
  axioms: OwnerTasteAxiom[];
  axiomContradictions: AxiomSkillContradiction[];
  corrections: CorrectionEvidenceInput[];
  connections: ConnectionAnalysis;
  solveReports: Map<string, SolveReport>;
  ontologyNodes: readonly OntologyNodeSpec[];
  ontologyEvidence: Map<string, EnrichedOntologyEvidence>;
  ontologyLinks: OntologyGraphLink[];
  tastePosterior: TastePosteriorState;
  isLocalHydrated: boolean;
  isLocalWritable: boolean;
  ledgerHealth: {
    mode: "local_verified" | "local_broken" | "read_only";
    eventCount: number;
    brokenAtSeq?: number;
  };
  searchIndex: {
    sources: Map<string, string>;
    skills: Map<string, string>;
    ontology: Map<string, string>;
    trajectories: Map<string, string>;
  };
}

export interface RemoteStoreSnapshot {
  isLocalStore: boolean;
  writable?: boolean;
  sources: DesignIR[];
  skills: SkillArtifact[];
  trajectories: PreferenceTrajectory[];
  checks: AcceptanceGatedCheck[];
  tastePosterior?: TastePosteriorState | null;
  ledgerHealth?: {
    chainVerified: boolean;
    eventCount: number;
    brokenAtSeq?: number;
  };
}

let cachedFixturesPromise: Promise<PublicFixtureBundle> | null = null;

export function loadPublicFixtures(): Promise<PublicFixtureBundle> {
  if (!cachedFixturesPromise) {
    cachedFixturesPromise = import("./fixturesData.js").then((m) => m.getPublicFixtureBundle());
  }
  return cachedFixturesPromise;
}

const SECTOR_BY_SOURCE: Record<string, string> = {
  "src:genesis-ai": "Robotics",
  "src:chai-discovery": "Bio Science",
  "src:supermemory": "AI Memory",
  "src:exa": "Neural Search",
  "src:physical-intelligence": "Embodied AI",
  "src:thinking-machines": "AI Research",
  "src:linear": "Product Craft",
  "src:cursor": "AI Editor",
  "src:mercury": "Fintech",
  "src:granola": "Consumer AI",
  "src:teenage-engineering": "Hardware",
  "src:vercel": "Cloud Infra",
  "src:aevion": "Aerospace 3D",
  "src:anatomy": "Editorial"
};

export function sectorTag(ir: DesignIR): string {
  const mapped = SECTOR_BY_SOURCE[ir.source.id];
  if (mapped) return mapped;
  if (ir.source.kind === "repo") return "Local Repo";
  if (ir.facets?.occasion.productType) return formatEnum(ir.facets.occasion.productType);
  return "Reference";
}

export function shortSourceName(ir: DesignIR): string {
  const n = ir.name;
  if (n.startsWith("Aevion")) return "Aevion";
  if (n.startsWith("Anatomy")) return "Anatomy";
  if (n.startsWith("Thinking Machines")) return "Thinking Machines";
  if (n.startsWith("Physical Intelligence")) return "Physical Intelligence";
  if (n.startsWith("Teenage Engineering")) return "teenage engineering";
  return n;
}

export function cleanOrigin(ir: DesignIR): string {
  if (ir.source.url) {
    try {
      const u = new URL(ir.source.url);
      return `${u.hostname}${u.pathname === "/" ? "" : u.pathname}`;
    } catch {
      return ir.source.url;
    }
  }
  return ir.source.handle ?? ir.source.kind.replace(/_/g, " ");
}

export function formatEnum(v: string): string {
  return v
    .split("_")
    .map((p) => (p ? p[0]!.toUpperCase() + p.slice(1) : ""))
    .join(" ");
}

export function mediumLabel(medium: MediumKind): string {
  switch (medium) {
    case "web_dom":
      return "Web";
    case "timeline_cut":
      return "Timeline";
    case "audio_mix":
      return "Audio";
    case "prose_doc":
      return "Prose";
    case "custom":
      return "Custom";
  }
}

export function filterTrajectoriesByMedium(
  trajectories: readonly PreferenceTrajectory[],
  filter: MediumFilterValue
): PreferenceTrajectory[] {
  if (filter === "all") return [...trajectories];
  return trajectories.filter((t) => resolveTrajectoryMedium(t) === filter);
}

export function resolveCanonicalNodeId(rawId: string): string {
  let cur = resolveOntologyAlias(rawId);
  while (cur && !ONTOLOGY_NODE_MAP.has(cur) && cur.includes(".")) {
    cur = cur.slice(0, cur.lastIndexOf("."));
    cur = resolveOntologyAlias(cur);
  }
  return cur;
}

export function branchIdOf(rawId: string): string {
  let cur = resolveCanonicalNodeId(rawId);
  let guard = 0;
  while (guard++ < 8) {
    const spec = ONTOLOGY_NODE_MAP.get(cur);
    if (!spec) return cur;
    if (spec.depth <= 1) return spec.id;
    if (!spec.parent) return spec.id;
    cur = spec.parent;
  }
  return cur;
}

export function layerLabel(layer: OntologyLayerId): string {
  switch (layer) {
    case "dimensions":
      return "Dimensions";
    case "combinations":
      return "Combinations";
    case "quality":
      return "Quality";
    case "practice":
      return "Practice";
    case "facet":
      return "Facets";
  }
}

export function buildRealGraphModel(
  irs: DesignIR[],
  skills: SkillArtifact[] = [],
  trajectories: PreferenceTrajectory[] = [],
  extraChecks: AcceptanceGatedCheck[] = [],
  isLocalHydrated = false,
  isLocalWritable = false,
  tastePosterior: TastePosteriorState | null = null,
  rawLedgerHealth?: { chainVerified: boolean; eventCount: number; brokenAtSeq?: number }
): RealGraphModel {
  const uniqueIRs: DesignIR[] = [];
  const seenIRs = new Set<string>();
  for (const ir of irs) {
    if (!ir?.source?.id || seenIRs.has(ir.source.id)) continue;
    seenIRs.add(ir.source.id);
    uniqueIRs.push(ir);
  }

  const uniqueSkills: SkillArtifact[] = [];
  const seenSkills = new Set<string>();
  for (const sk of skills) {
    if (!sk?.sourceId || seenSkills.has(sk.sourceId)) continue;
    seenSkills.add(sk.sourceId);
    uniqueSkills.push(sk);
  }

  const uniqueTrajs: PreferenceTrajectory[] = [];
  const seenTrajs = new Set<string>();
  for (const t of trajectories) {
    if (!t?.id || seenTrajs.has(t.id)) continue;
    seenTrajs.add(t.id);
    uniqueTrajs.push(t);
  }

  const graph = new DesignGraph({ includeOntology: true });
  const irMap = new Map<string, DesignIR>();
  const skillMap = new Map<string, SkillArtifact>();
  const trajectoryMap = new Map<string, PreferenceTrajectory>();
  const solveReports = new Map<string, SolveReport>();
  const checkMap = new Map<string, AcceptanceGatedCheck>();

  for (const ir of uniqueIRs) {
    irMap.set(ir.source.id, ir);
    graph.ingestIR(ir);
    solveReports.set(ir.source.id, solveIR(ir, { mode: "diagnose" }));
  }

  for (const sk of uniqueSkills) {
    skillMap.set(sk.sourceId, sk);
    graph.ingestSkill(sk);
  }

  for (const traj of uniqueTrajs) {
    trajectoryMap.set(traj.id, traj);
    graph.ingestTrajectory(traj, "met");
    for (const chk of traj.synthesizedChecks) {
      checkMap.set(chk.id, chk);
    }
  }

  for (const chk of extraChecks) {
    checkMap.set(chk.id, chk);
  }

  const connections = graph.analyzeConnections();
  const baseEvidence = graph.computeOntologyEvidence();
  const craftSummary = graph.getCraftSummary();
  const axioms = graph.synthesizeAxioms();
  const axiomContradictions = graph.analyzeAxiomContradictions();

  const ontologyEvidence = new Map<string, EnrichedOntologyEvidence>();
  let maxSignal = 1;

  for (const spec of CANONICAL_ONTOLOGY_NODES) {
    const base = baseEvidence.get(spec.id)!;
    const rawSignal =
      Math.log1p(base.measuredValues) * 1.4 +
      (base.correctionsCount + base.trajectoriesCount) * 1.8 +
      (base.supportsCount + base.contradictsCount) * 2.2 +
      base.rulesCount * 1.2;

    if (spec.depth === 1 && rawSignal > maxSignal) {
      maxSignal = rawSignal;
    }

    let status: EvidenceStatus = base.status;
    if (base.measuredValues > 0 || base.trajectoriesCount > 0 || base.correctionsCount > 0) {
      status = "measured";
    } else if (base.rulesCount > 0 || base.supportsCount > 0 || base.contradictsCount > 0) {
      status = "inferred";
    } else {
      status = "open";
    }

    ontologyEvidence.set(spec.id, {
      ...base,
      status,
      densityScore: rawSignal
    });
  }

  for (const entry of ontologyEvidence.values()) {
    entry.densityScore =
      entry.status === "open"
        ? 0
        : Math.max(0.14, Math.min(1, entry.densityScore / Math.max(1, maxSignal)));
  }

  const ontologyLinks: OntologyGraphLink[] = [];
  const seenLinkKey = new Set<string>();

  const pushLink = (
    source: string,
    target: string,
    type: OntologyLinkType,
    rationale: string,
    sourceKind: OntologyGraphLink["sourceKind"]
  ) => {
    const s = resolveCanonicalNodeId(source);
    const t = resolveCanonicalNodeId(target);
    if (!ONTOLOGY_NODE_MAP.has(s) || !ONTOLOGY_NODE_MAP.has(t) || s === t) return;
    const key = `${type}:${s}:${t}`;
    if (seenLinkKey.has(key)) return;
    seenLinkKey.add(key);
    ontologyLinks.push({
      id: `olk:${ontologyLinks.length}`,
      source: s,
      target: t,
      sourceBranchId: branchIdOf(s),
      targetBranchId: branchIdOf(t),
      type,
      rationale: rationale.replace(/\u2014/g, ", "),
      sourceKind
    });
  };

  for (const lk of CANONICAL_ONTOLOGY_LINKS) {
    pushLink(lk.source, lk.target, lk.type, lk.rationale, "canonical");
  }

  for (const v of connections.touchedClaims) {
    const linkType: OntologyLinkType = v.status === "supports" ? "supports" : "contradicts";
    pushLink(
      "practice.agent_files.skills",
      v.ontologyNodeId,
      linkType,
      `${v.skillName}: ${v.statement} (${v.rationale})`,
      "evidence"
    );
  }

  for (const traj of uniqueTrajs) {
    if (traj.standing === "superseded") continue;
    for (const tag of traj.ontologyTags) {
      pushLink(
        "practice.review.corrections",
        tag,
        "replaces",
        `${traj.beforeSummary} -> ${traj.afterSummary}`,
        "trajectory"
      );
    }
  }

  const sourceSearch = new Map<string, string>();
  for (const ir of uniqueIRs) {
    sourceSearch.set(
      ir.source.id,
      [
        shortSourceName(ir),
        ir.name,
        sectorTag(ir),
        cleanOrigin(ir),
        ir.visual.polarity,
        ir.typography.families.sans.name,
        ir.typography.families.serif?.name ?? "",
        ir.typography.families.mono.name,
        ir.layout.topology,
        ir.voice.register,
        ir.source.standing
      ]
        .join(" ")
        .toLowerCase()
    );
  }

  const skillSearch = new Map<string, string>();
  for (const sk of uniqueSkills) {
    skillSearch.set(
      sk.sourceId,
      [sk.name, sk.sourceId, sk.license.spdx, "skill", ...sk.claims.map((c) => c.statement)]
        .join(" ")
        .toLowerCase()
    );
  }

  const ontologySearch = new Map<string, string>();
  for (const node of CANONICAL_ONTOLOGY_NODES) {
    ontologySearch.set(
      node.id,
      `${node.name} ${node.id} ${node.layer} ${node.what} ${node.measure ?? ""}`.toLowerCase()
    );
  }

  const trajectorySearch = new Map<string, string>();
  for (const t of uniqueTrajs) {
    trajectorySearch.set(
      t.id,
      `${t.ownerWords} ${t.beforeSummary} ${t.afterSummary} ${t.context.surface} ${resolveTrajectoryMedium(t)} ${t.ontologyTags.join(" ")}`.toLowerCase()
    );
  }

  return {
    graph,
    irs: uniqueIRs,
    irMap,
    skills: uniqueSkills,
    skillMap,
    trajectories: uniqueTrajs,
    trajectoryMap,
    checks: [...checkMap.values()],
    checkMap,
    craftSummary,
    axioms,
    axiomContradictions,
    corrections: [],
    connections,
    solveReports,
    ontologyNodes: CANONICAL_ONTOLOGY_NODES,
    ontologyEvidence,
    ontologyLinks,
    tastePosterior: tastePosterior ?? createInitialTastePosterior(),
    isLocalHydrated,
    isLocalWritable,
    ledgerHealth: !isLocalHydrated
      ? { mode: "read_only", eventCount: 0 }
      : rawLedgerHealth && !rawLedgerHealth.chainVerified
        ? {
            mode: "local_broken",
            eventCount: rawLedgerHealth.eventCount,
            brokenAtSeq: rawLedgerHealth.brokenAtSeq
          }
        : {
            mode: "local_verified",
            eventCount: rawLedgerHealth?.eventCount ?? 0
          },
    searchIndex: {
      sources: sourceSearch,
      skills: skillSearch,
      ontology: ontologySearch,
      trajectories: trajectorySearch
    }
  };
}

export function createEmptyGraphModel(): RealGraphModel {
  return buildRealGraphModel([], [], [], [], false, false);
}

export async function loadInitialGraphModel(): Promise<RealGraphModel> {
  const fixtures = await loadPublicFixtures();
  const seedTrajs = fixtures.trajectories.map((t) => ({
    ...t,
    originLayer: t.originLayer ?? ("seed" as const)
  }));
  return buildRealGraphModel(
    fixtures.irs,
    fixtures.skills,
    seedTrajs,
    [],
    false,
    false
  );
}

export async function buildModelFromSnapshot(
  snap: RemoteStoreSnapshot | null
): Promise<RealGraphModel> {
  const fixtures = await loadPublicFixtures();
  const seedTrajs = fixtures.trajectories.map((t) => ({
    ...t,
    originLayer: t.originLayer ?? ("seed" as const)
  }));
  if (!snap || !snap.isLocalStore) {
    return buildRealGraphModel(
      fixtures.irs,
      fixtures.skills,
      seedTrajs,
      [],
      false,
      false
    );
  }

  const localTrajs = (snap.trajectories ?? []).map((t) => ({
    ...t,
    originLayer: t.originLayer ?? ("workspace" as const)
  }));
  const mergedIrs = [...(snap.sources ?? []), ...fixtures.irs];
  const mergedSkills = [...(snap.skills ?? []), ...fixtures.skills];
  const mergedTrajs = [...localTrajs, ...seedTrajs];

  return buildRealGraphModel(
    mergedIrs,
    mergedSkills,
    mergedTrajs,
    snap.checks ?? [],
    true,
    Boolean(snap.writable ?? true),
    snap.tastePosterior ?? null,
    snap.ledgerHealth
  );
}

export async function loadWithLocalStore(): Promise<RealGraphModel> {
  try {
    const res = await fetch("/api/palate/snapshot").catch(() => null);
    if (!res || !res.ok) return loadInitialGraphModel();
    const snap = (await res.json()) as RemoteStoreSnapshot;
    return buildModelFromSnapshot(snap);
  } catch {
    return loadInitialGraphModel();
  }
}

export async function updateLocalSourceStanding(
  ir: DesignIR,
  standing: Extract<Standing, "taste" | "record_only">
): Promise<{ ok: boolean; model?: RealGraphModel }> {
  try {
    const res = await fetch("/api/palate/standing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceId: ir.source.id, standing, ir })
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { ok?: boolean; snapshot?: RemoteStoreSnapshot };
    if (!data.ok || !data.snapshot) return { ok: false };
    return { ok: true, model: await buildModelFromSnapshot(data.snapshot) };
  } catch {
    return { ok: false };
  }
}

export async function supersedeLocalTrajectory(
  trajectory: PreferenceTrajectory
): Promise<{ ok: boolean; model?: RealGraphModel }> {
  try {
    const res = await fetch("/api/palate/supersede", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trajectoryId: trajectory.id,
        supersededBy: "owner:manual-supersede",
        trajectory
      })
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { ok?: boolean; snapshot?: RemoteStoreSnapshot };
    if (!data.ok || !data.snapshot) return { ok: false };
    return { ok: true, model: await buildModelFromSnapshot(data.snapshot) };
  } catch {
    return { ok: false };
  }
}

export async function dissectUrlInLocalStore(url: string): Promise<{
  ok: boolean;
  sourceId?: string;
  name?: string;
  error?: string;
  model?: RealGraphModel;
}> {
  try {
    const res = await fetch("/api/palate/dissect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url })
    });
    const data = (await res.json()) as {
      ok?: boolean;
      sourceId?: string;
      name?: string;
      error?: string;
      snapshot?: RemoteStoreSnapshot;
    };
    if (!res.ok || !data.ok || !data.snapshot) {
      return { ok: false, error: data.error ?? "Failed to dissect URL." };
    }
    return {
      ok: true,
      sourceId: data.sourceId,
      name: data.name,
      model: await buildModelFromSnapshot(data.snapshot)
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error." };
  }
}

export async function recordCalibrationChoice(
  pair: CalibrationPairSpec,
  keptOption: "A" | "B"
): Promise<{
  ok: boolean;
  trajectoryId?: string;
  activatedChecks?: string[];
  error?: string;
  model?: RealGraphModel;
}> {
  try {
    const payload = buildCalibrationTrajectoryPayload(pair, keptOption);
    const res = await fetch("/api/palate/calibrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = (await res.json()) as {
      ok?: boolean;
      trajectoryId?: string;
      activatedChecks?: string[];
      error?: string;
      snapshot?: RemoteStoreSnapshot;
    };
    if (!res.ok || !data.ok || !data.snapshot) {
      return { ok: false, error: data.error ?? "Calibration save failed." };
    }
    return {
      ok: true,
      trajectoryId: data.trajectoryId,
      activatedChecks: data.activatedChecks ?? [],
      model: await buildModelFromSnapshot(data.snapshot)
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error." };
  }
}

export async function fetchNextActiveCalibration(
  fallbackPosterior?: TastePosteriorState | null,
  excludeAxis?: string
): Promise<{
  posterior: TastePosteriorState;
  nextPair: ActiveCalibrationPair;
}> {
  const basePosterior = fallbackPosterior ?? createInitialTastePosterior();
  try {
    const qs = excludeAxis ? `?excludeAxis=${encodeURIComponent(excludeAxis)}` : "";
    const res = await fetch(`/api/palate/calibration/next${qs}`);
    if (res.ok) {
      const data = (await res.json()) as {
        ok?: boolean;
        posterior?: TastePosteriorState;
        nextPair?: ActiveCalibrationPair;
      };
      if (data.ok && data.posterior && data.nextPair) {
        return { posterior: data.posterior, nextPair: data.nextPair };
      }
    }
  } catch {
    // Fallback to deterministic local Bradley-Terry selection
  }
  return {
    posterior: basePosterior,
    nextPair: selectNextCalibrationPair(basePosterior, {
      excludeAxes: excludeAxis ? [excludeAxis as keyof TastePosteriorState["axes"]] : undefined
    })
  };
}

export async function recordActiveCalibrationChoice(
  pair: ParametricSpecimenPair,
  keptOption: "A" | "B",
  currentPosterior: TastePosteriorState
): Promise<{
  ok: boolean;
  trajectoryId?: string;
  activatedChecks?: string[];
  posterior: TastePosteriorState;
  nextPair: ActiveCalibrationPair;
  persistedLocally: boolean;
  error?: string;
  model?: RealGraphModel;
}> {
  const localUpdated = updateTastePosterior(currentPosterior, {
    axis: pair.axis,
    valueA: pair.valueA,
    valueB: pair.valueB,
    kept: keptOption
  });
  const localNext = selectNextCalibrationPair(localUpdated);

  try {
    const payload = buildActiveCalibrationTrajectoryPayload(pair, keptOption);
    const res = await fetch("/api/palate/calibrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = (await res.json()) as {
      ok?: boolean;
      trajectoryId?: string;
      activatedChecks?: string[];
      posterior?: TastePosteriorState;
      nextPair?: ActiveCalibrationPair;
      error?: string;
      snapshot?: RemoteStoreSnapshot;
    };
    if (res.ok && data.ok && data.snapshot) {
      const posterior = data.posterior ?? localUpdated;
      const nextPair = data.nextPair ?? selectNextCalibrationPair(posterior);
      return {
        ok: true,
        trajectoryId: data.trajectoryId,
        activatedChecks: data.activatedChecks ?? [],
        posterior,
        nextPair,
        persistedLocally: true,
        model: await buildModelFromSnapshot({ ...data.snapshot, tastePosterior: posterior })
      };
    }
    return {
      ok: true,
      posterior: localUpdated,
      nextPair: localNext,
      persistedLocally: false,
      error: data.error
    };
  } catch {
    return {
      ok: true,
      posterior: localUpdated,
      nextPair: localNext,
      persistedLocally: false
    };
  }
}

export async function exportDistillationBundle(
  trajectories: readonly PreferenceTrajectory[]
): Promise<{
  ok: boolean;
  pairCount?: number;
  outDir?: string;
  error?: string;
}> {
  try {
    const res = await fetch("/api/palate/distill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trajectories })
    });
    const data = (await res.json()) as {
      ok?: boolean;
      outDir?: string;
      error?: string;
      health?: { totalActiveUniquePairs?: number };
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? "Distillation export failed." };
    }
    return {
      ok: true,
      pairCount: data.health?.totalActiveUniquePairs ?? 0,
      outDir: data.outDir
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error." };
  }
}

export function getRulesForOntologyNode(model: RealGraphModel, nodeId: string): RuleNode[] {
  const target = resolveCanonicalNodeId(nodeId);
  const out: RuleNode[] = [];
  for (const ir of model.irs) {
    for (const r of ir.rules) {
      const rNode = resolveCanonicalNodeId(r.ontologyNodeId ?? r.dimension);
      if (rNode === target || rNode.startsWith(`${target}.`) || branchIdOf(rNode) === target) {
        out.push(r);
      }
    }
  }
  return out;
}

export function getVerdictsForOntologyNode(model: RealGraphModel, nodeId: string): ClaimVerdict[] {
  const target = resolveCanonicalNodeId(nodeId);
  return model.connections.touchedClaims.filter((v) => {
    const vn = resolveCanonicalNodeId(v.ontologyNodeId);
    return vn === target || vn.startsWith(`${target}.`) || branchIdOf(vn) === target;
  });
}

export function getTrajectoriesForOntologyNode(
  model: RealGraphModel,
  nodeId: string
): PreferenceTrajectory[] {
  const target = resolveCanonicalNodeId(nodeId);
  return model.trajectories.filter((t) =>
    t.ontologyTags.some((tag) => {
      const tn = resolveCanonicalNodeId(tag);
      return tn === target || tn.startsWith(`${target}.`) || branchIdOf(tn) === target;
    })
  );
}
