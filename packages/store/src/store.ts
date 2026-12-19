import {
  ONTOLOGY_NODE_MAP,
  classifyTrajectoryRegime,
  compareTasteRegimes,
  inferTargetRegimeFromQuery,
  isTrajectoryUniversalInvariant,
  resolveOntologyAlias,
  resolveTrajectoryMedium,
  type MediumKind,
  type OntologyLayerId,
  type OriginLayer,
  type PreferenceTrajectory
} from "@palate/ir";

export type RetrievalAblationMode = "lexical_only" | "hybrid_v03" | "full_foundation";

export interface TrajectoryRetrievalQuery {
  query?: string;
  productType?: string;
  platform?: string;
  surface?: string;
  formFactor?: string;
  medium?: MediumKind;
  polarity?: string;
  occasion?: string;
  densityBand?: string;
  includeCrossRegime?: boolean;
  retrievalMode?: RetrievalAblationMode;
  layer?: OntologyLayerId;
  topology?: string;
  register?: string;
  elevationModel?: string;
  ontologyTags?: readonly string[];
  checkKinds?: readonly string[];
  referenceTime?: string;
  recencyHalfLifeDays?: number;
  originLayers?: ReadonlyMap<string, OriginLayer>;
  perceptualVector?: readonly number[];
  topK?: number;
}

export interface RetrievedTrajectory {
  trajectory: PreferenceTrajectory;
  score: number;
  matchedSignals: string[];
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "over",
  "each",
  "one",
  "not",
  "but",
  "can",
  "its",
  "are",
  "was",
  "were",
  "only",
  "build",
  "make",
  "page",
  "screen",
  "use",
  "all",
  "keep"
]);

function normalizeToken(raw: string): string {
  let tok = raw.toLowerCase();
  if (tok.length > 4 && tok.endsWith("ies")) {
    tok = `${tok.slice(0, -3)}y`;
  } else if (tok.length > 4 && tok.endsWith("es") && /(sh|ch|x|z|s)es$/.test(tok)) {
    tok = tok.slice(0, -2);
  } else if (tok.length > 3 && tok.endsWith("s") && !tok.endsWith("ss")) {
    tok = tok.slice(0, -1);
  }
  return tok;
}

function tokenizeList(text: string): string[] {
  const out: string[] = [];
  // Keep compound identifiers (snake_case / camelCase) AND split parts so technical terms match both ways
  const rawWords = text.match(/[A-Za-z0-9_.:-]+/g) ?? [];
  for (const raw of rawWords) {
    const lower = raw.toLowerCase();
    if (lower.length >= 3 && !STOP_WORDS.has(lower)) {
      out.push(normalizeToken(lower));
    }
    const splitParts = raw
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .split(/[_\-.:/\s]+/)
      .map((p) => p.toLowerCase())
      .filter((p) => p.length >= 2 && !STOP_WORDS.has(p));
    if (splitParts.length > 1) {
      for (const part of splitParts) {
        out.push(normalizeToken(part));
      }
    }
  }
  return out;
}

function extractTrajectoryDocumentText(traj: PreferenceTrajectory): string {
  const parts: string[] = [
    traj.context.platform,
    traj.context.surface,
    traj.context.productType,
    traj.context.formFactor,
    traj.context.occasion,
    traj.scope.level,
    traj.scope.surface ?? "",
    traj.beforeSummary,
    traj.afterSummary,
    traj.ownerWords,
    ...traj.ontologyTags,
    ...traj.craftConceptIds
  ];

  for (const chk of traj.synthesizedChecks) {
    parts.push(chk.kind);
    for (const [k, v] of Object.entries(chk.params)) {
      parts.push(k, String(v));
    }
  }

  if (traj.diff) {
    if (traj.diff.summary) parts.push(traj.diff.summary);
    if (traj.diff.mediumDeltas) {
      for (const [k, v] of Object.entries(traj.diff.mediumDeltas)) {
        parts.push(k, String(v ?? ""));
      }
    }
    for (const sc of traj.diff.styleChanges) {
      parts.push(sc.property, String(sc.before ?? ""), String(sc.after ?? ""));
    }
    if (traj.diff.changedItems) {
      for (const item of traj.diff.changedItems) {
        parts.push(item.field, String(item.before ?? ""), String(item.after ?? ""));
      }
    }
  }

  return parts.join(" ");
}

function resolveBranchAndLayer(tag: string): { canonical: string; branch: string; layer: OntologyLayerId | null } {
  const canonical = resolveOntologyAlias(tag);
  const spec = ONTOLOGY_NODE_MAP.get(canonical);
  const branch = canonical.includes(".") ? canonical.split(".")[0]! : canonical;
  const layer = spec?.layer ?? ONTOLOGY_NODE_MAP.get(branch)?.layer ?? null;
  return { canonical, branch, layer };
}

function computeCheckHealthScore(traj: PreferenceTrajectory): { score: number; detail: string | null } {
  if (traj.synthesizedChecks.length === 0) return { score: 0, detail: null };
  let raw = 0;
  let activeClean = 0;
  let narrowed = 0;
  let detached = 0;

  for (const chk of traj.synthesizedChecks) {
    if (chk.gateState === "active") {
      if (chk.laterKeptEvaluations.falseAlarms === 0) {
        raw += 0.9;
        activeClean++;
      } else {
        raw += 0.35;
      }
    } else if (chk.gateState === "narrowed") {
      raw += 0.2;
      narrowed++;
    } else if (chk.gateState === "detached") {
      raw -= 0.65;
      detached++;
    }
  }

  const clamped = Math.max(-1.3, Math.min(2.0, raw));
  const detail = `check_health:${clamped.toFixed(2)}(a=${activeClean},n=${narrowed},d=${detached})`;
  return { score: clamped, detail };
}

function computeVectorCosineSimilarity(a: readonly number[], b: readonly number[]): number {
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
  return Math.max(-1, Math.min(1, dot / denom));
}

/**
 * Deterministic, zero-network 5-signal hybrid multi-signal retrieval ranker combining:
 * 1. Okapi BM25 / IDF lexical scoring across scope, owner notes, check kinds, and structured diff deltas
 * 2. Ontology hierarchy and open-facet proximity (medium, branch/layer, topology, register, elevationModel, productType)
 * 3. Exponential recency decay anchored causally at `referenceTime` (newer non-superseded taste outranks stale records)
 * 4. Acceptance-gated check-health weighting (zero-false-alarm active checks > narrowed > detached)
 * 5. Structural PerceptualVector cosine similarity (matches visually similar past rejections even with zero lexical overlap)
 * Plus context-conditioned taste regime anti-bleed and global/workspace layered precedence.
 */
export function retrieveBrief(
  trajectories: readonly PreferenceTrajectory[],
  query: TrajectoryRetrievalQuery
): RetrievedTrajectory[] {
  const active = trajectories.filter((t) => t.standing === "active");
  if (active.length === 0) return [];

  // Build BM25 corpus statistics deterministically over active candidate pool
  const docTokensList = active.map((traj) => tokenizeList(extractTrajectoryDocumentText(traj)));
  const docCount = active.length;
  const totalLen = docTokensList.reduce((acc, toks) => acc + toks.length, 0);
  const avgDocLen = Math.max(1, totalLen / docCount);

  const df = new Map<string, number>();
  for (const toks of docTokensList) {
    const uniq = new Set(toks);
    for (const tok of uniq) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }

  const queryTerms = query.query ? tokenizeList(query.query) : [];
  const uniqueQueryTerms = [...new Set(queryTerms)];
  const k1 = 1.2;
  const b = 0.75;

  // Resolve ontology query targets (canonical tags, branches, and layers)
  const queryCanonicalTags = new Set<string>();
  const queryBranches = new Set<string>();
  const queryLayers = new Set<OntologyLayerId>();
  if (query.layer) queryLayers.add(query.layer);
  for (const rawTag of query.ontologyTags ?? []) {
    const info = resolveBranchAndLayer(rawTag);
    queryCanonicalTags.add(info.canonical);
    queryBranches.add(info.branch);
    if (info.layer) queryLayers.add(info.layer);
  }

  const queryCheckKinds = new Set((query.checkKinds ?? []).map((k) => k.toLowerCase()));

  // Causal reference clock for exponential recency decay
  let refMs = query.referenceTime ? Date.parse(query.referenceTime) : NaN;
  if (!Number.isFinite(refMs)) {
    refMs = Math.max(
      ...active.map((t) => {
        const ms = Date.parse(t.recordedAt);
        return Number.isFinite(ms) ? ms : 0;
      })
    );
  }
  const decayDays = Math.max(1, query.recencyHalfLifeDays ?? 30);

  const openFacets: Array<[string, string | undefined]> = [
    ["topology", query.topology],
    ["register", query.register],
    ["elevationModel", query.elevationModel]
  ];

  const targetRegime = inferTargetRegimeFromQuery({
    medium: query.medium,
    productType: query.productType,
    polarity: query.polarity,
    occasion: query.occasion,
    densityBand: query.densityBand,
    queryText: query.query
  });
  const hasExplicitRegimeTarget = Boolean(
    targetRegime.polarity || targetRegime.productType || targetRegime.densityBand
  );

  const retrievalMode: RetrievalAblationMode = query.retrievalMode ?? "full_foundation";
  const enableRegimeAntiBleed = retrievalMode === "full_foundation";
  const enablePerceptualVector = retrievalMode === "full_foundation";
  const isLexicalOnly = retrievalMode === "lexical_only";

  const scored: RetrievedTrajectory[] = [];
  for (let idx = 0; idx < active.length; idx++) {
    const traj = active[idx]!;
    let score = 0;
    const matchedSignals: string[] = [];
    const trajMedium = resolveTrajectoryMedium(traj);
    const docTokens = docTokensList[idx]!;
    const docLen = Math.max(1, docTokens.length);
    const docTextLower = extractTrajectoryDocumentText(traj).toLowerCase();

    if (isLexicalOnly) {
      if (uniqueQueryTerms.length > 0) {
        const tfMap = new Map<string, number>();
        for (const tok of docTokens) {
          tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
        }
        let bm25 = 0;
        for (const term of uniqueQueryTerms) {
          const tf = tfMap.get(term) ?? 0;
          if (tf === 0) continue;
          const termDf = df.get(term) ?? 0;
          const idf = Math.log(1 + (docCount - termDf + 0.5) / (termDf + 0.5));
          const denom = tf + k1 * (1 - b + b * (docLen / avgDocLen));
          bm25 += idf * ((tf * (k1 + 1)) / denom);
        }
        if (bm25 > 0) {
          score += bm25 * 1.15;
          matchedSignals.push(`bm25:${bm25.toFixed(2)}`);
        }
      }
      scored.push({
        trajectory: traj,
        score: Number(score.toFixed(4)),
        matchedSignals
      });
      continue;
    }

    // 0. Context-conditioned taste regime anti-bleed
    const candidateRegime = classifyTrajectoryRegime(traj);
    const isUniversal = isTrajectoryUniversalInvariant(traj);
    if (enableRegimeAntiBleed && hasExplicitRegimeTarget) {
      const compat = compareTasteRegimes(targetRegime, candidateRegime, { isUniversal });
      if (isUniversal) {
        score += 1.1;
        matchedSignals.push("regime:global_invariant");
      } else if (!compat.compatible) {
        const hardStylisticBleed =
          compat.polarityConflict || (compat.productConflict && compat.densityConflict);
        if (!query.includeCrossRegime && (hardStylisticBleed || compat.productConflict)) {
          continue;
        }
        score -= compat.polarityConflict ? 6.0 : 4.0;
        matchedSignals.push(`regime_conflict:${compat.reason}`);
      } else if (compat.similarity >= 0.75) {
        score += 2.2 * compat.similarity;
        matchedSignals.push(`regime:match:${candidateRegime.key}`);
      }
    }

    // Layered precedence signal: workspace surface > workspace project > global > seed
    if (enableRegimeAntiBleed) {
      const origin = query.originLayers?.get(traj.id) ?? traj.originLayer;
      if (origin === "workspace") {
        if (traj.scope.level === "surface") {
          score += 0.9;
          matchedSignals.push("layer:workspace_surface");
        } else {
          score += 0.55;
          matchedSignals.push("layer:workspace_project");
        }
      } else if (origin === "global") {
        score += 0.3;
        matchedSignals.push("layer:global_invariant");
      }
    }

    // 1. Medium and structured context facets
    if (query.medium) {
      if (trajMedium === query.medium) {
        score += 3.5;
        matchedSignals.push(`medium:${trajMedium}`);
      } else {
        score -= 1.5;
      }
    }
    if (query.platform) {
      if (traj.context.platform.toLowerCase() === query.platform.toLowerCase()) {
        score += 2.2;
        matchedSignals.push(`platform:${traj.context.platform}`);
      }
    }
    if (query.surface) {
      const qSurf = query.surface.toLowerCase();
      const tSurf = traj.context.surface.toLowerCase();
      if (tSurf === qSurf) {
        score += 3.2;
        matchedSignals.push(`surface:${traj.context.surface}`);
      } else {
        const qParts = new Set(qSurf.split(/[_\s-]+/).filter((p) => p.length >= 3));
        const tParts = tSurf.split(/[_\s-]+/).filter((p) => p.length >= 3);
        if (tParts.some((p) => qParts.has(p))) {
          score += 1.0;
          matchedSignals.push(`surface_near:${traj.context.surface}`);
        }
      }
    }
    if (
      query.productType &&
      traj.context.productType.toLowerCase() === query.productType.toLowerCase()
    ) {
      score += 1.4;
      matchedSignals.push(`product:${traj.context.productType}`);
    }
    if (
      query.formFactor &&
      traj.context.formFactor.toLowerCase() === query.formFactor.toLowerCase()
    ) {
      score += 0.8;
      matchedSignals.push(`formFactor:${traj.context.formFactor}`);
    }

    // 2. Ontology exact, branch, and layer proximity
    let exactTagHits = 0;
    let branchHits = 0;
    let layerHits = 0;
    const matchedBranches = new Set<string>();
    const matchedLayers = new Set<string>();

    for (const rawTag of traj.ontologyTags) {
      const info = resolveBranchAndLayer(rawTag);
      if (queryCanonicalTags.has(info.canonical)) {
        exactTagHits++;
        matchedSignals.push(`ontology:${info.canonical}`);
      } else if (queryBranches.has(info.branch) && !matchedBranches.has(info.branch)) {
        matchedBranches.add(info.branch);
        branchHits++;
        matchedSignals.push(`ontology_branch:${info.branch}`);
      } else if (info.layer && queryLayers.has(info.layer) && !matchedLayers.has(info.layer)) {
        matchedLayers.add(info.layer);
        layerHits++;
        matchedSignals.push(`ontology_layer:${info.layer}`);
      }
    }
    score += exactTagHits * 2.4 + branchHits * 1.2 + layerHits * 0.6;

    // Open paradigm facets (topology, register, elevationModel)
    for (const [facetName, facetVal] of openFacets) {
      if (!facetVal) continue;
      const needleTokens = tokenizeList(facetVal);
      if (
        docTextLower.includes(facetVal.toLowerCase()) ||
        (needleTokens.length > 0 && needleTokens.every((t) => docTokens.includes(t)))
      ) {
        score += 1.25;
        matchedSignals.push(`facet:${facetName}:${facetVal}`);
      }
    }

    // 3. BM25 / IDF lexical score across scope, note, check kinds, and diff deltas
    if (uniqueQueryTerms.length > 0) {
      const tfMap = new Map<string, number>();
      for (const tok of docTokens) {
        tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
      }
      let bm25 = 0;
      for (const term of uniqueQueryTerms) {
        const tf = tfMap.get(term) ?? 0;
        if (tf === 0) continue;
        const termDf = df.get(term) ?? 0;
        const idf = Math.log(1 + (docCount - termDf + 0.5) / (termDf + 0.5));
        const denom = tf + k1 * (1 - b + b * (docLen / avgDocLen));
        bm25 += idf * ((tf * (k1 + 1)) / denom);
      }
      if (bm25 > 0) {
        score += bm25 * 1.15;
        matchedSignals.push(`bm25:${bm25.toFixed(2)}`);
      }
    }

    // Explicit check kind query boost
    if (queryCheckKinds.size > 0) {
      for (const chk of traj.synthesizedChecks) {
        if (queryCheckKinds.has(chk.kind.toLowerCase())) {
          score += 1.8;
          matchedSignals.push(`check_kind:${chk.kind}`);
        }
      }
    }

    // 4. Exponential recency decay (newer non-superseded corrections outrank stale ones)
    const trajMs = Date.parse(traj.recordedAt);
    if (Number.isFinite(refMs) && Number.isFinite(trajMs)) {
      const ageDays = Math.max(0, (refMs - trajMs) / 86_400_000);
      const recencyBoost = 1.4 * Math.exp(-ageDays / decayDays);
      score += recencyBoost;
      matchedSignals.push(`recency:${recencyBoost.toFixed(2)}`);
    }

    // 5. Confidence + Acceptance-Gated Check-Health weighting
    score += traj.source.confidence * 0.5;
    const health = computeCheckHealthScore(traj);
    score += health.score;
    if (health.detail) {
      matchedSignals.push(health.detail);
    }

    // 6. Structural PerceptualVector cosine similarity (5th retrieval signal)
    if (enablePerceptualVector && query.perceptualVector && query.perceptualVector.length > 0) {
      const beforeVec =
        traj.beforeRejected?.perceptualVector ??
        (traj.beforeRejected?.payload?.medium === "web_dom"
          ? traj.beforeRejected.payload.perceptualVector
          : undefined);
      const afterVec =
        traj.afterKept?.perceptualVector ??
        (traj.afterKept?.payload?.medium === "web_dom"
          ? traj.afterKept.payload.perceptualVector
          : undefined);

      let bestCos = -1;
      if (beforeVec && beforeVec.length > 0) {
        bestCos = Math.max(bestCos, computeVectorCosineSimilarity(query.perceptualVector, beforeVec));
      }
      if (afterVec && afterVec.length > 0) {
        bestCos = Math.max(
          bestCos,
          computeVectorCosineSimilarity(query.perceptualVector, afterVec) * 0.96
        );
      }

      if (bestCos > 0) {
        const highMatchBoost = bestCos > 0.85 ? (bestCos - 0.85) * 8.0 : 0;
        score += bestCos * 5.2 + highMatchBoost;
        matchedSignals.push(`perceptual_cos:${bestCos.toFixed(3)}`);
      }
    }

    scored.push({
      trajectory: traj,
      score: Number(score.toFixed(4)),
      matchedSignals
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const recCmp = b.trajectory.recordedAt.localeCompare(a.trajectory.recordedAt);
    if (recCmp !== 0) return recCmp;
    return a.trajectory.id.localeCompare(b.trajectory.id);
  });

  const limit = query.topK ?? 5;
  return scored.slice(0, limit);
}
