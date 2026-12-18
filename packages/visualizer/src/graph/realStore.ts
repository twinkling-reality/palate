import {
  CANONICAL_ONTOLOGY_LINKS,
  CANONICAL_ONTOLOGY_NODES,
  ONTOLOGY_NODE_MAP,
  PreferenceTrajectorySchema,
  resolveOntologyAlias,
  type AcceptanceGatedCheck,
  type DesignIR,
  type EvidenceStatus,
  type OntologyLayerId,
  type OntologyLinkType,
  type OntologyNodeSpec,
  type PreferenceTrajectory,
  type RuleNode,
  type SkillArtifact
} from "@palate/ir";
import {
  DesignGraph,
  type ClaimVerdict,
  type ConnectionAnalysis,
  type CorrectionEvidenceInput,
  type CraftConceptState,
  type OntologyEvidenceStats
} from "@palate/graph";
import { solveIR, type SolveReport } from "@palate/solver";
import genesisAiJson from "@fixtures/dissections/genesis-ai.ir.json";
import chaiDiscoveryJson from "@fixtures/dissections/chai-discovery.ir.json";
import supermemoryJson from "@fixtures/dissections/supermemory.ir.json";
import exaJson from "@fixtures/dissections/exa.ir.json";
import physicalIntelligenceJson from "@fixtures/dissections/physical-intelligence.ir.json";
import thinkingMachinesJson from "@fixtures/dissections/thinking-machines.ir.json";
import linearJson from "@fixtures/dissections/linear.ir.json";
import cursorJson from "@fixtures/dissections/cursor.ir.json";
import mercuryJson from "@fixtures/dissections/mercury.ir.json";
import granolaJson from "@fixtures/dissections/granola.ir.json";
import teenageEngineeringJson from "@fixtures/dissections/teenage-engineering.ir.json";
import vercelJson from "@fixtures/dissections/vercel.ir.json";
import aevionJson from "@fixtures/dissections/aevion.ir.json";
import anatomyJson from "@fixtures/dissections/anatomy.ir.json";
import wcagSkillJson from "@fixtures/skills/w3c-wcag-22.skill.json";
import swissTypeSkillJson from "@fixtures/skills/swiss-editorial-type.skill.json";
import surfaceRestraintSkillJson from "@fixtures/skills/surface-restraint.skill.json";
import sampleTrajectoriesJson from "@fixtures/trajectories/sample-trajectories.json";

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
  craftSummary: CraftConceptState[];
  corrections: CorrectionEvidenceInput[];
  connections: ConnectionAnalysis;
  solveReports: Map<string, SolveReport>;
  ontologyNodes: readonly OntologyNodeSpec[];
  ontologyEvidence: Map<string, EnrichedOntologyEvidence>;
  ontologyLinks: OntologyGraphLink[];
  isLocalHydrated: boolean;
  searchIndex: {
    sources: Map<string, string>;
    skills: Map<string, string>;
    ontology: Map<string, string>;
    trajectories: Map<string, string>;
  };
}

interface RemoteStoreSnapshot {
  isLocalStore: boolean;
  sources: DesignIR[];
  skills: SkillArtifact[];
  trajectories: PreferenceTrajectory[];
  checks: AcceptanceGatedCheck[];
}

const DEFAULT_FIXTURE_IRS: DesignIR[] = [
  genesisAiJson as unknown as DesignIR,
  chaiDiscoveryJson as unknown as DesignIR,
  supermemoryJson as unknown as DesignIR,
  exaJson as unknown as DesignIR,
  physicalIntelligenceJson as unknown as DesignIR,
  thinkingMachinesJson as unknown as DesignIR,
  linearJson as unknown as DesignIR,
  cursorJson as unknown as DesignIR,
  mercuryJson as unknown as DesignIR,
  granolaJson as unknown as DesignIR,
  teenageEngineeringJson as unknown as DesignIR,
  vercelJson as unknown as DesignIR,
  aevionJson as unknown as DesignIR,
  anatomyJson as unknown as DesignIR
];

const DEFAULT_FIXTURE_SKILLS: SkillArtifact[] = [
  wcagSkillJson as unknown as SkillArtifact,
  swissTypeSkillJson as unknown as SkillArtifact,
  surfaceRestraintSkillJson as unknown as SkillArtifact
];

const DEFAULT_FIXTURE_TRAJECTORIES: PreferenceTrajectory[] = (
  sampleTrajectoriesJson as unknown[]
).map((item) => PreferenceTrajectorySchema.parse(item));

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
  skills: SkillArtifact[] = DEFAULT_FIXTURE_SKILLS,
  trajectories: PreferenceTrajectory[] = DEFAULT_FIXTURE_TRAJECTORIES,
  extraChecks: AcceptanceGatedCheck[] = [],
  isLocalHydrated = false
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
      `${t.ownerWords} ${t.beforeSummary} ${t.afterSummary} ${t.context.surface} ${t.ontologyTags.join(" ")}`.toLowerCase()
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
    craftSummary,
    corrections: [],
    connections,
    solveReports,
    ontologyNodes: CANONICAL_ONTOLOGY_NODES,
    ontologyEvidence,
    ontologyLinks,
    isLocalHydrated,
    searchIndex: {
      sources: sourceSearch,
      skills: skillSearch,
      ontology: ontologySearch,
      trajectories: trajectorySearch
    }
  };
}

export function getInitialGraphModel(): RealGraphModel {
  return buildRealGraphModel(
    DEFAULT_FIXTURE_IRS,
    DEFAULT_FIXTURE_SKILLS,
    DEFAULT_FIXTURE_TRAJECTORIES,
    [],
    false
  );
}

export async function loadWithLocalStore(): Promise<RealGraphModel> {
  try {
    const res = await fetch("/api/palate/snapshot").catch(() => null);
    if (!res || !res.ok) return getInitialGraphModel();
    const snap = (await res.json()) as RemoteStoreSnapshot;
    if (!snap || !snap.isLocalStore) return getInitialGraphModel();

    const mergedIrs = [...(snap.sources ?? []), ...DEFAULT_FIXTURE_IRS];
    const mergedSkills = [...(snap.skills ?? []), ...DEFAULT_FIXTURE_SKILLS];
    const mergedTrajs = [...(snap.trajectories ?? []), ...DEFAULT_FIXTURE_TRAJECTORIES];

    return buildRealGraphModel(
      mergedIrs,
      mergedSkills,
      mergedTrajs,
      snap.checks ?? [],
      true
    );
  } catch {
    return getInitialGraphModel();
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
