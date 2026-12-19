import {
  CANONICAL_ONTOLOGY_LINKS,
  CANONICAL_ONTOLOGY_NODES,
  CRAFT_VOCABULARY,
  CRAFT_VOCABULARY_MAP,
  ONTOLOGY_NODE_MAP,
  advanceCraftStage,
  formatQuietCraftNote,
  mapLegacyDimensionToOntology,
  resolveOntologyAlias,
  resolveTrajectoryMedium,
  type CraftConceptSpec,
  type CraftStage,
  type DesignIR,
  type DimensionName,
  type EvidenceStatus,
  type PreferenceTrajectory,
  type RuleNode,
  type SkillArtifact,
  type Standing
} from "@palate/ir";
import { analyzeClaimConnections } from "./contradictions.js";
import {
  detectAxiomSkillContradictions,
  synthesizeOwnerTasteAxioms,
  type AxiomSkillContradiction,
  type AxiomSynthesisOptions,
  type OwnerTasteAxiom
} from "./synthesis.js";
import { detectRegimeForks, type RegimeForkRecord } from "./regimes.js";
import type {
  ConnectionAnalysis,
  CorrectionEvidenceInput,
  DesignGraphSnapshot,
  GraphEdge,
  GraphNode,
  OntologyEvidenceStats,
  OntologyNodeBreakdown,
  ReplacementInput,
  SolverEdgeInput,
  SourceBreakdown,
  SourceDistanceMatch
} from "./types.js";

const DIMENSIONS: readonly DimensionName[] = [
  "visual",
  "typography",
  "layout",
  "components",
  "motion",
  "voice"
];

function oklchDelta(a: [number, number, number], b: [number, number, number]): number {
  const radA = (a[2] * Math.PI) / 180;
  const radB = (b[2] * Math.PI) / 180;
  const dL = a[0] - b[0];
  const da = a[1] * Math.cos(radA) - b[1] * Math.cos(radB);
  const db = a[1] * Math.sin(radA) - b[1] * Math.sin(radB);
  return Math.sqrt(dL * dL + da * da + db * db);
}

/**
 * Circular-hue-safe perceptual distance between two DesignIR systems combining
 * OKLab surface/ink/accent vectors, log body size, button radius ratio, and control timing.
 */
export function computePerceptualSourceDistance(a: DesignIR, b: DesignIR): number {
  const groundD = oklchDelta(a.visual.palette.ground.oklch, b.visual.palette.ground.oklch);
  const inkD = oklchDelta(a.visual.palette.ink.oklch, b.visual.palette.ink.oklch);
  const accentD = oklchDelta(a.visual.palette.accent.oklch, b.visual.palette.accent.oklch);
  const bodySizeD = Math.abs(Math.log2(a.typography.roles.body.sizePx / b.typography.roles.body.sizePx));
  const rA = Math.min(24, a.visual.surfaceTreatment.radiiByRole.button ?? 8);
  const rB = Math.min(24, b.visual.surfaceTreatment.radiiByRole.button ?? 8);
  const radiusD = Math.abs(rA - rB) / 24;
  const durA = Math.max(40, a.motion.durationsMs.control);
  const durB = Math.max(40, b.motion.durationsMs.control);
  const motionD = Math.abs(Math.log2(durA / durB));

  const weighted =
    groundD * 1.4 +
    inkD * 0.7 +
    accentD * 1.5 +
    bodySizeD * 0.45 +
    radiusD * 0.45 +
    motionD * 0.25;
  return Number(weighted.toFixed(4));
}

export interface CraftConceptState {
  concept: CraftConceptSpec;
  stage: CraftStage;
  trajectoryIds: string[];
}

export interface DesignGraphOptions {
  includeOntology?: boolean;
}

export class DesignGraph {
  private readonly nodes = new Map<string, GraphNode>();
  private readonly edges = new Map<string, GraphEdge>();
  private readonly irsBySource = new Map<string, DesignIR>();
  private readonly skillsById = new Map<string, SkillArtifact>();
  private readonly trajectoriesById = new Map<string, PreferenceTrajectory>();
  private readonly corrections: CorrectionEvidenceInput[] = [];
  private readonly craftStates = new Map<string, CraftConceptState>();
  private lastAnalysis: ConnectionAnalysis | null = null;

  constructor(options: DesignGraphOptions = {}) {
    for (const concept of CRAFT_VOCABULARY) {
      this.craftStates.set(concept.id, {
        concept,
        stage: "unseen",
        trajectoryIds: []
      });
    }
    if (options.includeOntology !== false) {
      this.seedOntology();
    }
  }

  seedOntology(): void {
    for (const spec of CANONICAL_ONTOLOGY_NODES) {
      const kind =
        spec.depth === 0
          ? spec.id === "facets"
            ? "facet_node"
            : "ontology_layer"
          : spec.layer === "facet"
            ? "facet_node"
            : "ontology_node";

      this.upsertNode({
        id: spec.id,
        kind,
        label: spec.name,
        layer: spec.layer,
        ontologyNodeId: spec.id,
        standing: "taste",
        metadata: {
          parent: spec.parent,
          depth: spec.depth,
          facet: spec.facet,
          what: spec.what,
          measure: spec.measure,
          grounding: spec.grounding,
          highPriorityGap: spec.highPriorityGap
        }
      });
    }

    for (let i = 0; i < CANONICAL_ONTOLOGY_LINKS.length; i++) {
      const lk = CANONICAL_ONTOLOGY_LINKS[i]!;
      this.upsertEdge({
        id: `edge:ont:${lk.type}:${lk.source}:${lk.target}:${i}`,
        kind: lk.type,
        from: lk.source,
        to: lk.target,
        label: lk.type,
        status: "active",
        metadata: { canonical: true, rationale: lk.rationale }
      });
    }
  }

  upsertNode(node: GraphNode): void {
    this.nodes.set(node.id, node);
  }

  upsertEdge(edge: GraphEdge): void {
    this.edges.set(edge.id, edge);
  }

  ingestIR(ir: DesignIR): void {
    const src = ir.source;
    this.irsBySource.set(src.id, ir);
    this.lastAnalysis = null;

    const isComposite = src.kind === "composite" && Boolean(ir.composition);
    const rootNodeId = isComposite ? ir.id : src.id;
    const activeStatus = src.standing === "taste" ? "active" : "inactive";

    this.upsertNode({
      id: rootNodeId,
      kind: isComposite ? "composition" : "source",
      label: ir.name,
      sourceId: src.id,
      standing: src.standing,
      metadata: {
        kind: src.kind,
        url: src.url,
        handle: src.handle,
        license: src.license,
        polarity: ir.visual.polarity,
        topology: ir.layout.topology,
        register: ir.voice.register,
        schemaVersion: ir.schemaVersion
      }
    });

    if (isComposite && ir.composition) {
      for (const [dim, dimSourceId] of Object.entries(ir.composition.dimensionSources) as [
        DimensionName,
        string
      ][]) {
        this.upsertEdge({
          id: `edge:composes:${rootNodeId}:${dim}:${dimSourceId}`,
          kind: "composes",
          from: rootNodeId,
          to: `mod:${dimSourceId}:${dim}`,
          label: dim,
          status: "active",
          metadata: { dimension: dim, sourceId: dimSourceId }
        });
      }
    } else {
      for (const dim of DIMENSIONS) {
        const modId = `mod:${src.id}:${dim}`;
        const ontId = mapLegacyDimensionToOntology(dim);
        this.upsertNode({
          id: modId,
          kind: "dimension_module",
          label: `${ir.name} ${dim}`,
          sourceId: src.id,
          dimension: dim,
          layer: "dimensions",
          ontologyNodeId: ontId,
          standing: src.standing
        });
        this.upsertEdge({
          id: `edge:derived:${modId}:${rootNodeId}`,
          kind: "derived_from",
          from: modId,
          to: rootNodeId,
          status: activeStatus
        });
        this.upsertEdge({
          id: `edge:touches:${modId}:${ontId}`,
          kind: "touches",
          from: modId,
          to: ontId,
          status: activeStatus
        });
      }
    }

    for (const rule of ir.rules) {
      const ontId = resolveOntologyAlias(
        rule.ontologyNodeId ?? mapLegacyDimensionToOntology(rule.dimension)
      );
      this.upsertNode({
        id: rule.id,
        kind: "rule",
        label: rule.statement,
        sourceId: rule.sourceId,
        dimension: rule.dimension,
        layer: rule.layer,
        ontologyNodeId: ontId,
        standing: rule.standing,
        metadata: { polarity: rule.polarity, evidenceType: rule.evidenceType, strength: rule.strength }
      });
      this.upsertEdge({
        id: `edge:constrains:${rule.id}:${ontId}`,
        kind: "constrains",
        from: rule.id,
        to: ontId,
        status: rule.standing === "taste" ? "active" : "inactive"
      });
    }
  }

  ingestSkill(skill: SkillArtifact): void {
    this.skillsById.set(skill.sourceId, skill);
    this.lastAnalysis = null;

    this.upsertNode({
      id: skill.sourceId,
      kind: "skill",
      label: skill.name,
      sourceId: skill.sourceId,
      layer: "practice",
      ontologyNodeId: "practice.agent_files.skills",
      standing: skill.standing,
      metadata: {
        license: skill.license,
        independenceGroup: skill.independenceGroup,
        claimsCount: skill.claims.length
      }
    });

    for (const claim of skill.claims) {
      const ontId = resolveOntologyAlias(claim.ontologyNodeId);
      this.upsertNode({
        id: claim.id,
        kind: "claim",
        label: claim.statement,
        sourceId: skill.sourceId,
        layer: claim.layer,
        ontologyNodeId: ontId,
        standing: claim.standing,
        metadata: { polarity: claim.polarity, codeCheckId: claim.codeCheckId }
      });
      this.upsertEdge({
        id: `edge:shapes:${claim.id}:${ontId}`,
        kind: "shapes",
        from: claim.id,
        to: ontId,
        status: claim.standing === "taste" ? "active" : "inactive"
      });
    }
  }

  ingestCorrection(input: CorrectionEvidenceInput): void {
    this.corrections.push(input);
    this.lastAnalysis = null;
    const ontId = resolveOntologyAlias(input.ontologyNodeId);
    this.upsertNode({
      id: input.id,
      kind: "correction",
      label: `${input.before} -> ${input.after}`,
      sourceId: input.sourceId,
      dimension: input.dimension,
      ontologyNodeId: ontId,
      standing: "taste",
      metadata: {
        occurredAt: input.occurredAt,
        scope: input.scope,
        codeCheckId: input.codeCheckId,
        supportsCheck: input.supportsCheck
      }
    });
    this.upsertEdge({
      id: `edge:replaces:${input.id}:${ontId}`,
      kind: "replaces",
      from: input.id,
      to: ontId,
      status: "active"
    });
  }

  ingestReplacement(input: ReplacementInput): void {
    this.ingestCorrection({
      id: input.id,
      sourceId: input.sourceId,
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      ontologyNodeId: input.ontologyNodeId ?? mapLegacyDimensionToOntology(input.dimension),
      dimension: input.dimension,
      before: input.before,
      after: input.after,
      scope: input.scope,
      reason: input.reason
    });
  }

  /**
   * Ingests a bottom-layer PreferenceTrajectory into the graph, connects it to its
   * ontology navigation tags, invalidates superseded links without deleting history,
   * updates monotonic craft vocabulary progression, and returns an optional quiet
   * one-line craft principle note when a craft concept is linked.
   */
  ingestTrajectory(traj: PreferenceTrajectory, observedCraftStage: CraftStage = "met"): string | null {
    this.trajectoriesById.set(traj.id, traj);
    this.lastAnalysis = null;

    const standing: Standing =
      traj.standing === "active"
        ? "taste"
        : traj.standing === "superseded"
          ? "superseded"
          : "record_only";

    this.upsertNode({
      id: traj.id,
      kind: "trajectory",
      label: `${traj.beforeSummary} -> ${traj.afterSummary}`,
      standing,
      metadata: {
        recordedAt: traj.recordedAt,
        medium: resolveTrajectoryMedium(traj),
        context: traj.context,
        ownerWords: traj.ownerWords,
        supersededBy: traj.supersededBy,
        checksCount: traj.synthesizedChecks.length
      }
    });

    for (const rawTag of traj.ontologyTags) {
      const ontId = resolveOntologyAlias(rawTag);
      this.upsertEdge({
        id: `edge:replaces:${traj.id}:${ontId}`,
        kind: "replaces",
        from: traj.id,
        to: ontId,
        status: standing === "taste" ? "active" : "inactive"
      });
    }

    if (traj.supersededBy) {
      this.upsertEdge({
        id: `edge:supersedes:${traj.supersededBy}:${traj.id}`,
        kind: "supersedes",
        from: traj.supersededBy,
        to: traj.id,
        status: "active"
      });
    }

    let firstConceptNote: string | null = null;
    for (const conceptId of traj.craftConceptIds) {
      const state = this.craftStates.get(conceptId);
      const concept = CRAFT_VOCABULARY_MAP.get(conceptId);
      if (state && concept) {
        state.stage = advanceCraftStage(state.stage, observedCraftStage);
        if (!state.trajectoryIds.includes(traj.id)) {
          state.trajectoryIds.push(traj.id);
        }
        if (!firstConceptNote) {
          firstConceptNote = formatQuietCraftNote(concept);
        }
      }
    }

    return firstConceptNote;
  }

  attachSolverEdges(edges: readonly SolverEdgeInput[]): void {
    for (const e of edges) {
      this.upsertEdge({
        id: `edge:solver:${e.id}`,
        kind: e.repaired ? "supports" : e.severity === "error" ? "clashes_with" : "constrains",
        from: e.sourceNodeId,
        to: e.targetNodeId,
        label: e.code,
        status: e.repaired ? "repaired" : e.severity === "error" ? "clash" : e.severity === "warning" ? "warn" : "pass",
        metadata: { message: e.message, dimension: e.dimension, ontologyNodeId: e.ontologyNodeId, ...e.metadata }
      });
    }
  }

  analyzeConnections(): ConnectionAnalysis {
    if (!this.lastAnalysis) {
      this.lastAnalysis = analyzeClaimConnections(
        [...this.skillsById.values()],
        [...this.irsBySource.values()],
        this.corrections
      );
    }
    return this.lastAnalysis;
  }

  findNearestReferences(sourceId: string, topK = 3): SourceDistanceMatch[] {
    const anchor = this.irsBySource.get(sourceId);
    if (!anchor) return [];
    const matches: SourceDistanceMatch[] = [];
    for (const [otherId, otherIR] of this.irsBySource.entries()) {
      if (otherId === sourceId || otherIR.source.standing === "superseded") continue;
      const distance = computePerceptualSourceDistance(anchor, otherIR);
      const similarityPct = Math.max(0, Math.min(99, Math.round(100 * Math.exp(-distance * 0.85))));
      matches.push({
        sourceId: otherId,
        name: otherIR.name,
        distance,
        similarityPct
      });
    }
    matches.sort((a, b) => a.distance - b.distance);
    return matches.slice(0, topK);
  }

  computeOntologyEvidence(): Map<string, OntologyEvidenceStats> {
    const analysis = this.analyzeConnections();
    const map = new Map<string, OntologyEvidenceStats>();

    for (const spec of CANONICAL_ONTOLOGY_NODES) {
      map.set(spec.id, {
        nodeId: spec.id,
        status: "open",
        measuredValues: 0,
        rulesCount: 0,
        correctionsCount: 0,
        trajectoriesCount: 0,
        supportsCount: 0,
        contradictsCount: 0,
        sourcesTouching: [],
        supportingSources: [],
        contradictingSources: []
      });
    }

    const touchSource = (nodeId: string, sourceId: string, measuredInc = 1) => {
      let cur: string | null = resolveOntologyAlias(nodeId);
      while (cur) {
        const st = map.get(cur);
        if (st) {
          st.measuredValues += measuredInc;
          if (!st.sourcesTouching.includes(sourceId)) st.sourcesTouching.push(sourceId);
          if (st.status === "open") st.status = "measured";
        }
        cur = ONTOLOGY_NODE_MAP.get(cur)?.parent ?? null;
      }
    };

    for (const ir of this.irsBySource.values()) {
      if (ir.source.standing === "superseded") continue;
      const sid = ir.source.id;
      touchSource("look.colour", sid, Object.keys(ir.visual.palette).length);
      touchSource("look.type", sid, Object.keys(ir.typography.roles).length);
      touchSource("look.shape", sid, Object.keys(ir.visual.surfaceTreatment.radiiByRole).length);
      touchSource("layout.space", sid, ir.layout.spacingScalePx.length);
      touchSource("motion.timing", sid, Object.keys(ir.motion.durationsMs).length);
      touchSource("words.voice", sid, 4);
      if (ir.information) touchSource("information.organisation", sid, 2);
      if (ir.behaviour) touchSource("behaviour.states", sid, ir.behaviour.states.requiredInteractiveStates.length);
      if (ir.combinations) touchSource("combinations.pairing", sid, 2);
      if (ir.quality) touchSource("quality.accessibility", sid, 2);
      if (ir.practice) touchSource("practice.process", sid, 1);
      if (ir.facets) touchSource("combinations.occasion", sid, 1);
      if (ir.sound && ir.sound.evidenceStatus === "measured") touchSource("sound", sid, 1);
      if (ir.haptics && ir.haptics.evidenceStatus === "measured") touchSource("haptics", sid, 1);

      for (const rule of ir.rules) {
        const ontId = resolveOntologyAlias(
          rule.ontologyNodeId ?? mapLegacyDimensionToOntology(rule.dimension)
        );
        const st = map.get(ontId);
        if (st) st.rulesCount++;
      }
    }

    for (const corr of this.corrections) {
      let cur: string | null = resolveOntologyAlias(corr.ontologyNodeId);
      while (cur) {
        const st = map.get(cur);
        if (st) {
          st.correctionsCount++;
          st.status = "measured";
        }
        cur = ONTOLOGY_NODE_MAP.get(cur)?.parent ?? null;
      }
    }

    for (const traj of this.trajectoriesById.values()) {
      if (traj.standing === "superseded") continue;
      for (const rawTag of traj.ontologyTags) {
        let cur: string | null = resolveOntologyAlias(rawTag);
        while (cur) {
          const st = map.get(cur);
          if (st) {
            st.trajectoriesCount++;
            st.status = "measured";
          }
          cur = ONTOLOGY_NODE_MAP.get(cur)?.parent ?? null;
        }
      }
    }

    for (const verdict of analysis.touchedClaims) {
      let cur: string | null = resolveOntologyAlias(verdict.ontologyNodeId);
      while (cur) {
        const st = map.get(cur);
        if (st) {
          if (verdict.status === "supports") st.supportsCount++;
          if (verdict.status === "contradicts") st.contradictsCount++;
          for (const s of verdict.supportingSources) {
            if (!st.supportingSources.includes(s)) st.supportingSources.push(s);
          }
          for (const s of verdict.contradictingSources) {
            if (!st.contradictingSources.includes(s)) st.contradictingSources.push(s);
          }
        }
        cur = ONTOLOGY_NODE_MAP.get(cur)?.parent ?? null;
      }
    }

    return map;
  }

  getOntologyNodeBreakdown(nodeId: string): OntologyNodeBreakdown | null {
    const canonical = resolveOntologyAlias(nodeId);
    const node = ONTOLOGY_NODE_MAP.get(canonical);
    if (!node) return null;

    const evidenceMap = this.computeOntologyEvidence();
    const evidence = evidenceMap.get(canonical)!;
    const children = CANONICAL_ONTOLOGY_NODES.filter((n) => n.parent === canonical);
    const links = [...this.edges.values()].filter(
      (e) => e.from === canonical || e.to === canonical
    );
    const analysis = this.analyzeConnections();
    const verdicts = analysis.touchedClaims.filter(
      (v) => resolveOntologyAlias(v.ontologyNodeId) === canonical
    );
    const activeRules: RuleNode[] = [];
    for (const ir of this.irsBySource.values()) {
      for (const r of ir.rules) {
        const rid = resolveOntologyAlias(r.ontologyNodeId ?? mapLegacyDimensionToOntology(r.dimension));
        if (rid === canonical && r.standing === "taste") activeRules.push(r);
      }
    }
    const sources = evidence.sourcesTouching
      .map((sid) => this.irsBySource.get(sid))
      .filter((ir): ir is DesignIR => Boolean(ir))
      .map((ir) => ({ sourceId: ir.source.id, name: ir.name, standing: ir.source.standing }));

    return { node, children, evidence, links, verdicts, activeRules, sources };
  }

  getSourceBreakdown(sourceId: string): SourceBreakdown | null {
    const ir = this.irsBySource.get(sourceId);
    const analysis = this.analyzeConnections();
    if (ir) {
      const verdicts = analysis.touchedClaims.filter(
        (v) => v.supportingSources.includes(sourceId) || v.contradictingSources.includes(sourceId)
      );
      const links = [...this.edges.values()].filter(
        (e) => e.from === sourceId || e.to === sourceId || e.from.startsWith(`mod:${sourceId}:`)
      );
      return {
        sourceId,
        kind: "source",
        name: ir.name,
        standing: ir.source.standing,
        dimensionsCovered: [...DIMENSIONS],
        facets: {
          polarity: ir.visual.polarity,
          topology: ir.layout.topology,
          register: ir.voice.register,
          platform: ir.facets?.occasion.platform ?? "web"
        },
        verdicts,
        activeRules: ir.rules.filter((r) => r.standing === "taste"),
        links
      };
    }

    const skill = this.skillsById.get(sourceId);
    if (skill) {
      return {
        sourceId,
        kind: "skill",
        name: skill.name,
        standing: skill.standing,
        dimensionsCovered: [...new Set(skill.claims.map((c) => c.ontologyNodeId))],
        facets: { spdx: skill.license.spdx, independenceGroup: skill.independenceGroup },
        verdicts: analysis.touchedClaims.filter((v) => v.skillId === sourceId),
        activeRules: [],
        links: [...this.edges.values()].filter((e) => e.from === sourceId || e.to === sourceId),
        skillArtifact: skill
      };
    }

    return null;
  }

  getCraftSummary(): CraftConceptState[] {
    return [...this.craftStates.values()];
  }

  listIRs(): DesignIR[] {
    return [...this.irsBySource.values()];
  }

  listTrajectories(): PreferenceTrajectory[] {
    return [...this.trajectoriesById.values()];
  }

  synthesizeAxioms(minSupportOrOptions: number | AxiomSynthesisOptions = 2): OwnerTasteAxiom[] {
    const opts: AxiomSynthesisOptions =
      typeof minSupportOrOptions === "number"
        ? { minSupport: minSupportOrOptions }
        : minSupportOrOptions;
    return synthesizeOwnerTasteAxioms([...this.trajectoriesById.values()], opts);
  }

  detectRegimeForks(): RegimeForkRecord[] {
    return detectRegimeForks([...this.trajectoriesById.values()]);
  }

  analyzeAxiomContradictions(minSupport = 2): AxiomSkillContradiction[] {
    const axioms = this.synthesizeAxioms(minSupport);
    return detectAxiomSkillContradictions(axioms, [...this.skillsById.values()]);
  }

  toSnapshot(): DesignGraphSnapshot {
    return {
      schemaVersion: "palate.graph/v3",
      nodes: [...this.nodes.values()],
      edges: [...this.edges.values()]
    };
  }
}
