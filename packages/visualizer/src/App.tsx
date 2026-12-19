import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DesignIR, PreferenceTrajectory, TasteAxisId, TastePosteriorState } from "@palate/ir";
import { createInitialTastePosterior, type ActiveCalibrationPair } from "@palate/solver";
import {
  branchIdOf,
  createEmptyGraphModel,
  dissectUrlInLocalStore,
  exportDistillationBundle,
  fetchNextActiveCalibration,
  loadWithLocalStore,
  recordActiveCalibrationChoice,
  recordCalibrationChoice,
  shortSourceName,
  supersedeLocalTrajectory,
  updateLocalSourceStanding,
  type RealGraphModel
} from "./graph/realStore.js";
import { extractDissectUrlFromSearch } from "./graph/livingInstrument.js";
import type { CalibrationPairSpec } from "./data/calibrationPairs.js";
import type { ParametricSpecimenPair } from "./data/parametricSpecimens.js";
import { buildManifoldScene, type ContinuumTopology } from "./graph/manifoldLayout.js";
import type { DrawerSelection } from "./components/InspectDrawer.js";
import { CommandCapsule, isDissectableUrlInput } from "./components/CommandCapsule.js";

const ManifoldCanvas = lazy(() =>
  import("./canvas/ManifoldCanvas.js").then((m) => ({ default: m.ManifoldCanvas }))
);
const InspectStage = lazy(() =>
  import("./stage/InspectStage.js").then((m) => ({ default: m.InspectStage }))
);
const InspectDrawer = lazy(() =>
  import("./components/InspectDrawer.js").then((m) => ({ default: m.InspectDrawer }))
);

export const App: React.FC = () => {
  const [model, setModel] = useState<RealGraphModel>(() => createEmptyGraphModel());
  const [topology, setTopology] = useState<ContinuumTopology>("cloud");
  const [focusedSourceId, setFocusedSourceId] = useState<string | null>(null);
  const [exploded, setExploded] = useState(false);
  const [drawer, setDrawer] = useState<DrawerSelection>(null);
  const [hoveredSocketOntologyId, setHoveredSocketOntologyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [mixSourceIds, setMixSourceIds] = useState<string[]>([]);
  const [mixOpen, setMixOpen] = useState(false);
  const [resetTick, setResetTick] = useState(0);
  const [dissectingUrl, setDissectingUrl] = useState(false);
  const [dissectError, setDissectError] = useState<string | null>(null);
  const [activePosterior, setActivePosterior] = useState<TastePosteriorState>(() =>
    createInitialTastePosterior()
  );
  const [activePairOverride, setActivePairOverride] = useState<ActiveCalibrationPair | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const handledBookmarkletRef = useRef(false);

  useEffect(() => {
    let active = true;
    loadWithLocalStore().then((loaded) => {
      if (!active) return;
      setModel(loaded);
      setActivePosterior(loaded.tastePosterior);
    });
    return () => {
      active = false;
    };
  }, []);

  const scene = useMemo(() => buildManifoldScene(model), [model]);

  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || isDissectableUrlInput(query)) {
      return {
        sourceIds: null as Set<string> | null,
        ontologyIds: null as Set<string> | null,
        skillIds: null as Set<string> | null
      };
    }

    const isCombine = q.includes("+");
    const terms = q
      .split(/[\s+]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const matchText = (haystack: string) =>
      terms.length === 0 ||
      (isCombine
        ? terms.some((t) => haystack.includes(t))
        : terms.every((t) => haystack.includes(t)));

    const sourceIds = new Set<string>();
    for (const [id, text] of model.searchIndex.sources.entries()) {
      if (matchText(text)) sourceIds.add(id);
    }

    const ontologyIds = new Set<string>();
    for (const [id, text] of model.searchIndex.ontology.entries()) {
      if (matchText(text)) ontologyIds.add(branchIdOf(id));
    }

    const skillIds = new Set<string>();
    for (const [id, text] of model.searchIndex.skills.entries()) {
      if (matchText(text)) skillIds.add(id);
    }

    return { sourceIds, ontologyIds, skillIds };
  }, [model.searchIndex, query]);

  const handleSelectSource = useCallback((sourceId: string) => {
    setFocusedSourceId(sourceId);
    setExploded(false);
    setMixOpen(false);
    setDrawer(null);
  }, []);

  const handleSelectOntology = useCallback(
    (nodeId: string) => {
      const branch = branchIdOf(nodeId);
      setDrawer({ kind: "ontology", nodeId });
      if (!focusedSourceId) {
        setTopology("ontology");
      }
      setHoveredSocketOntologyId(branch);
    },
    [focusedSourceId]
  );

  const handleSelectSkill = useCallback((skillId: string) => {
    setDrawer({ kind: "skill", skillId });
  }, []);

  const handleToggleHistory = useCallback(() => {
    setDrawer((prev) =>
      prev && (prev.kind === "trajectories" || prev.kind === "calibrate" || prev.kind === "craft")
        ? null
        : { kind: "trajectories" }
    );
  }, []);

  const handleDissectUrl = useCallback(async (url: string) => {
    setDissectingUrl(true);
    setDissectError(null);
    const res = await dissectUrlInLocalStore(url);
    setDissectingUrl(false);
    if (res.ok && res.model && res.sourceId) {
      setModel(res.model);
      setActivePosterior(res.model.tastePosterior);
      setQuery("");
      setFocusedSourceId(res.sourceId);
      setExploded(false);
      setMixOpen(false);
      setDrawer(null);
    } else {
      setDissectError(res.error ?? "Unable to dissect URL.");
    }
  }, []);

  // Bookmarklet ?dissect=<url> deep-link handling on mount
  useEffect(() => {
    if (handledBookmarkletRef.current || typeof window === "undefined") return;
    const dissectTarget = extractDissectUrlFromSearch(window.location.search);
    if (!dissectTarget) return;
    handledBookmarkletRef.current = true;
    window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash}`);
    setQuery(dissectTarget);
    void handleDissectUrl(dissectTarget);
  }, [handleDissectUrl]);

  // Refresh next adaptive calibration pair when opening Calibrate drawer
  useEffect(() => {
    if (drawer?.kind !== "calibrate") return;
    let active = true;
    fetchNextActiveCalibration(activePosterior).then((res) => {
      if (!active) return;
      setActivePosterior(res.posterior);
      setActivePairOverride(res.nextPair);
    });
    return () => {
      active = false;
    };
  }, [drawer?.kind]);

  const handleCalibrateSelect = useCallback(
    async (pair: CalibrationPairSpec, keptOption: "A" | "B") => {
      const res = await recordCalibrationChoice(pair, keptOption);
      if (res.ok && res.model) {
        setModel(res.model);
      }
      return { ok: res.ok, activatedChecks: res.activatedChecks, error: res.error };
    },
    []
  );

  const handleActiveCalibrateSelect = useCallback(
    async (pair: ParametricSpecimenPair, keptOption: "A" | "B") => {
      const res = await recordActiveCalibrationChoice(pair, keptOption, activePosterior);
      setActivePosterior(res.posterior);
      setActivePairOverride(res.nextPair);
      if (res.ok && res.model) {
        setModel(res.model);
      }
      return {
        ok: res.ok,
        activatedChecks: res.activatedChecks,
        persistedLocally: res.persistedLocally,
        error: res.error
      };
    },
    [activePosterior]
  );

  const handleSkipActiveCalibration = useCallback(
    async (excludeAxis: TasteAxisId) => {
      const res = await fetchNextActiveCalibration(activePosterior, excludeAxis);
      setActivePosterior(res.posterior);
      setActivePairOverride(res.nextPair);
    },
    [activePosterior]
  );

  const handleResetActiveCalibration = useCallback(() => {
    const fresh = createInitialTastePosterior();
    setActivePosterior(fresh);
    setActivePairOverride(null);
  }, []);

  const handleExportDistill = useCallback(async () => {
    const res = await exportDistillationBundle(model.trajectories);
    return { ok: res.ok, pairCount: res.pairCount, error: res.error };
  }, [model.trajectories]);

  const handleToggleSourceStanding = useCallback(async (ir: DesignIR) => {
    const nextStanding = ir.source.standing === "taste" ? "record_only" : "taste";
    const res = await updateLocalSourceStanding(ir, nextStanding);
    if (res.ok && res.model) {
      setModel(res.model);
    }
  }, []);

  const handleSupersedeTrajectory = useCallback(async (traj: PreferenceTrajectory) => {
    const res = await supersedeLocalTrajectory(traj);
    if (res.ok && res.model) {
      setModel(res.model);
    }
  }, []);

  const handleStepSource = useCallback(
    (delta: -1 | 1) => {
      if (model.irs.length === 0) return;
      const curIdx = focusedSourceId
        ? model.irs.findIndex((ir) => ir.source.id === focusedSourceId)
        : 0;
      const nextIdx = (curIdx + delta + model.irs.length) % model.irs.length;
      setFocusedSourceId(model.irs[nextIdx]!.source.id);
      setExploded(false);
      setMixOpen(false);
      setDrawer(null);
    },
    [model.irs, focusedSourceId]
  );

  const handleToggleMixSource = useCallback((sourceId: string) => {
    setMixSourceIds((prev) => {
      if (prev.includes(sourceId)) {
        const next = prev.filter((id) => id !== sourceId);
        if (next.length < 2) setMixOpen(false);
        return next;
      }
      const next = [...prev.slice(-2), sourceId];
      if (next.length >= 2) {
        setFocusedSourceId(next[0]!);
        setExploded(false);
        setMixOpen(true);
        setDrawer(null);
      }
      return next;
    });
  }, []);

  const handleSubmitQuery = useCallback(() => {
    const q = query.trim().toLowerCase();
    if (!q) return;

    if (q.includes("+")) {
      const parts = q
        .split("+")
        .map((p) => p.trim())
        .filter(Boolean);
      const hits: string[] = [];
      for (const p of parts) {
        const found = model.irs.find(
          (ir) =>
            shortSourceName(ir).toLowerCase().includes(p) ||
            ir.name.toLowerCase().includes(p) ||
            ir.source.id.toLowerCase().includes(p)
        );
        if (found && !hits.includes(found.source.id)) hits.push(found.source.id);
      }
      if (hits.length >= 2) {
        setMixSourceIds(hits.slice(0, 3));
        setFocusedSourceId(hits[0]!);
        setMixOpen(true);
        setExploded(false);
        setDrawer(null);
        setQuery("");
        return;
      }
    }

    if (searchMatches.sourceIds && searchMatches.sourceIds.size > 0) {
      const firstId = [...searchMatches.sourceIds][0]!;
      handleSelectSource(firstId);
      setQuery("");
      return;
    }

    if (searchMatches.ontologyIds && searchMatches.ontologyIds.size > 0) {
      const firstNode = [...searchMatches.ontologyIds][0]!;
      setFocusedSourceId(null);
      setTopology("ontology");
      setDrawer({ kind: "ontology", nodeId: firstNode });
      setQuery("");
      return;
    }

    if (searchMatches.skillIds && searchMatches.skillIds.size > 0) {
      const firstSkill = [...searchMatches.skillIds][0]!;
      setDrawer({ kind: "skill", skillId: firstSkill });
      setQuery("");
    }
  }, [query, model.irs, searchMatches, handleSelectSource]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (!isTyping && e.key === "[" && focusedSourceId) {
        handleStepSource(-1);
      } else if (!isTyping && e.key === "]" && focusedSourceId) {
        handleStepSource(1);
      } else if (!isTyping && e.key.toLowerCase() === "e" && focusedSourceId) {
        setExploded((v) => !v);
      } else if (!isTyping && !focusedSourceId && e.key === "1") {
        setTopology("cloud");
      } else if (!isTyping && !focusedSourceId && e.key === "2") {
        setTopology("mosaic");
      } else if (!isTyping && !focusedSourceId && e.key === "3") {
        setTopology("ontology");
      } else if (!isTyping && !focusedSourceId && e.key === "4") {
        handleToggleHistory();
      } else if (!isTyping && !focusedSourceId && e.key === "5") {
        setDrawer({ kind: "calibrate" });
      } else if (e.key === "Escape") {
        if (drawer) {
          setDrawer(null);
          setHoveredSocketOntologyId(null);
        } else if (mixOpen) {
          setMixOpen(false);
        } else if (exploded) {
          setExploded(false);
        } else if (focusedSourceId) {
          setFocusedSourceId(null);
        } else if (query) {
          setQuery("");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawer, mixOpen, exploded, focusedSourceId, query, handleStepSource, handleToggleHistory]);

  const selectedOntologyBranch =
    drawer?.kind === "ontology" ? branchIdOf(drawer.nodeId) : null;
  const historyOpen = Boolean(
    drawer && (drawer.kind === "trajectories" || drawer.kind === "calibrate" || drawer.kind === "craft")
  );

  return (
    <div className="palate-world">
      <Suspense fallback={null}>
        <ManifoldCanvas
          scene={scene}
          topology={topology}
          focusedSourceId={focusedSourceId}
          selectedOntologyId={selectedOntologyBranch}
          highlightedOntologyId={hoveredSocketOntologyId}
          matchedSourceIds={searchMatches.sourceIds}
          matchedOntologyIds={searchMatches.ontologyIds}
          resetTick={resetTick}
          onSelectSource={handleSelectSource}
          onSelectOntology={(nodeId) => setDrawer({ kind: "ontology", nodeId })}
          onDismissFocus={() => {
            setDrawer(null);
            setFocusedSourceId(null);
            setExploded(false);
            setHoveredSocketOntologyId(null);
          }}
        />
      </Suspense>

      {!focusedSourceId && (
        <header className="palate-mark">
          <span>Palate</span>
        </header>
      )}

      {focusedSourceId && (
        <Suspense fallback={null}>
          <InspectStage
            model={model}
            scene={scene}
            sourceId={focusedSourceId}
            exploded={exploded}
            mixSourceIds={mixSourceIds}
            mixModeOpen={mixOpen}
            hasDrawer={Boolean(drawer)}
            activeSocketOntologyId={selectedOntologyBranch}
            onSetExploded={setExploded}
            onHoverOntology={setHoveredSocketOntologyId}
            onInspectOntology={handleSelectOntology}
            onSelectSource={handleSelectSource}
            onToggleSourceStanding={handleToggleSourceStanding}
            onToggleMixSource={handleToggleMixSource}
            onClearMix={() => {
              setMixSourceIds([]);
              setMixOpen(false);
            }}
            onReturnToManifold={() => {
              setFocusedSourceId(null);
              setExploded(false);
              setMixOpen(false);
              setDrawer(null);
              setHoveredSocketOntologyId(null);
            }}
          />
        </Suspense>
      )}

      {drawer && (
        <Suspense fallback={null}>
          <InspectDrawer
            model={model}
            selection={drawer}
            onSelectOntology={(nodeId) => setDrawer({ kind: "ontology", nodeId })}
            onSelectSource={handleSelectSource}
            onSelectSkill={handleSelectSkill}
            onSelectTrajectories={(trajectoryId) => setDrawer({ kind: "trajectories", trajectoryId })}
            onSelectCalibrate={() => setDrawer({ kind: "calibrate" })}
            onSelectCraft={(conceptId) => setDrawer({ kind: "craft", conceptId })}
            onToggleSourceStanding={handleToggleSourceStanding}
            onSupersedeTrajectory={handleSupersedeTrajectory}
            onCalibrateSelect={handleCalibrateSelect}
            activePosterior={activePosterior}
            activePairOverride={activePairOverride}
            onActiveCalibrateSelect={handleActiveCalibrateSelect}
            onSkipActiveCalibration={handleSkipActiveCalibration}
            onResetActiveCalibration={handleResetActiveCalibration}
            onExportDistill={handleExportDistill}
            onClose={() => {
              setDrawer(null);
              setHoveredSocketOntologyId(null);
            }}
          />
        </Suspense>
      )}

      <CommandCapsule
        model={model}
        topology={topology}
        focusedSourceId={focusedSourceId}
        historyOpen={historyOpen}
        query={query}
        dissectingUrl={dissectingUrl}
        dissectError={dissectError}
        inputRef={inputRef}
        onTopologyChange={(next) => {
          setTopology(next);
          setFocusedSourceId(null);
          setExploded(false);
        }}
        onToggleHistory={handleToggleHistory}
        onQueryChange={(next) => {
          setQuery(next);
          if (dissectError) setDissectError(null);
        }}
        onSubmitQuery={handleSubmitQuery}
        onDissectUrl={handleDissectUrl}
        onSelectSource={handleSelectSource}
        onSelectOntology={handleSelectOntology}
        onSelectSkill={handleSelectSkill}
        onStepSource={handleStepSource}
        onResetView={() => {
          setQuery("");
          setDrawer(null);
          setFocusedSourceId(null);
          setExploded(false);
          setMixOpen(false);
          setHoveredSocketOntologyId(null);
          setResetTick((t) => t + 1);
        }}
      />
    </div>
  );
};
