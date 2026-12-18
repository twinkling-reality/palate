import type {
  ClaimNode,
  CodeCheckId,
  DimensionName,
  Epistemic,
  EvidenceStatus,
  OntologyLayerId,
  OntologyLinkType,
  OntologyNodeSpec,
  RuleNode,
  SkillArtifact,
  Standing
} from "@palate/ir";

export type GraphNodeKind =
  | "source"
  | "skill"
  | "claim"
  | "correction"
  | "trajectory"
  | "craft_concept"
  | "dimension_module"
  | "token"
  | "component"
  | "exemplar"
  | "rule"
  | "composition"
  | "pattern"
  | "ontology_layer"
  | "ontology_node"
  | "facet_node";

export type GraphEdgeKind =
  | OntologyLinkType
  | "derived_from"
  | "composes"
  | "constrains"
  | "supersedes"
  | "clashes_with";

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  sourceId?: string;
  dimension?: DimensionName;
  layer?: OntologyLayerId;
  ontologyNodeId?: string;
  standing: Standing;
  epistemic?: Epistemic;
  metadata?: Record<string, unknown>;
}

export interface GraphEdge {
  id: string;
  kind: GraphEdgeKind;
  from: string;
  to: string;
  label?: string;
  status?: "active" | "pass" | "warn" | "clash" | "repaired" | "inactive";
  metadata?: Record<string, unknown>;
}

export interface DesignGraphSnapshot {
  schemaVersion: "palate.graph/v3";
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface ReplacementInput {
  id: string;
  sourceId: string;
  dimension: DimensionName;
  before: string;
  after: string;
  scope: string;
  reason?: string;
  ontologyNodeId?: string;
  occurredAt?: string;
}

export interface CorrectionEvidenceInput {
  id: string;
  sourceId: string;
  occurredAt: string;
  ontologyNodeId: string;
  dimension: DimensionName;
  before: string;
  after: string;
  scope: string;
  codeCheckId?: CodeCheckId;
  supportsCheck?: boolean;
  outcome?: "accepted" | "corrected-again" | "unknown";
  reason?: string;
}

export interface SolverEdgeInput {
  id: string;
  code: string;
  severity: "error" | "warning" | "pass";
  dimension: DimensionName;
  ontologyNodeId?: string;
  sourceNodeId: string;
  targetNodeId: string;
  message: string;
  repaired?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ClaimVerdict {
  claimId: string;
  skillId: string;
  skillName: string;
  ontologyNodeId: string;
  layer: OntologyLayerId;
  polarity: ClaimNode["polarity"];
  ruleKind: ClaimNode["ruleKind"];
  statement: string;
  codeCheckId?: CodeCheckId;
  status: "supports" | "contradicts" | "untouched";
  precedenceWinner: "owner_correction" | "measured_code" | "skill_prior" | "none";
  flippedByLatest: boolean;
  supportingSources: string[];
  contradictingSources: string[];
  supportingCorrections: string[];
  contradictingCorrections: string[];
  rationale: string;
}

export interface SkillConflictPair {
  claimAId: string;
  skillAId: string;
  claimBId: string;
  skillBId: string;
  ontologyNodeId: string;
  codeCheckId: CodeCheckId;
  summary: string;
}

export interface IndependenceCluster {
  clusterId: string;
  members: string[];
  maxPairwiseJaccard: number;
}

export interface IndependenceAnalysis {
  mergedClusters: IndependenceCluster[];
  independentCount: number;
  pairwiseJaccard: Array<{ sourceA: string; sourceB: string; jaccard: number }>;
}

export interface ConnectionAnalysis {
  claimVerdicts: ClaimVerdict[];
  touchedClaims: ClaimVerdict[];
  untouchedCount: number;
  agreementsCount: number;
  contradictionsCount: number;
  interSkillConflicts: SkillConflictPair[];
  independence: IndependenceAnalysis;
}

export interface OntologyEvidenceStats {
  nodeId: string;
  status: EvidenceStatus;
  measuredValues: number;
  rulesCount: number;
  correctionsCount: number;
  trajectoriesCount: number;
  supportsCount: number;
  contradictsCount: number;
  sourcesTouching: string[];
  supportingSources: string[];
  contradictingSources: string[];
}

export interface OntologyNodeBreakdown {
  node: OntologyNodeSpec;
  children: OntologyNodeSpec[];
  evidence: OntologyEvidenceStats;
  links: GraphEdge[];
  verdicts: ClaimVerdict[];
  activeRules: RuleNode[];
  sources: Array<{ sourceId: string; name: string; standing: Standing }>;
}

export interface SourceBreakdown {
  sourceId: string;
  kind: "source" | "skill";
  name: string;
  standing: Standing;
  dimensionsCovered: string[];
  facets: Record<string, string | string[]>;
  verdicts: ClaimVerdict[];
  activeRules: RuleNode[];
  links: GraphEdge[];
  skillArtifact?: SkillArtifact;
}

export interface SourceDistanceMatch {
  sourceId: string;
  name: string;
  distance: number;
  similarityPct: number;
}
