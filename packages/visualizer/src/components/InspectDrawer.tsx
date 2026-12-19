import React, { useEffect, useMemo, useState } from "react";
import {
  CRAFT_VOCABULARY_MAP,
  ONTOLOGY_NODE_MAP,
  resolveTrajectoryMedium,
  type DesignIR,
  type PreferenceTrajectory,
  type TasteAxisId,
  type TastePosteriorState
} from "@palate/ir";
import type { ActiveCalibrationPair } from "@palate/solver";
import type {
  ParametricSpecimenOption,
  ParametricSpecimenPair
} from "../data/parametricSpecimens.js";
import {
  buildActiveCalibrationViewState,
  buildThemeStudioPreview,
  computeTrajectoryPerceptualDiff,
  deriveAccentSwatchesFromSources,
  formatBrowserRegimeRules,
  formatRegimeDisplayLabel,
  partitionAxiomsByScope
} from "../graph/livingInstrument.js";
import {
  branchIdOf,
  filterTrajectoriesByMedium,
  formatEnum,
  getRulesForOntologyNode,
  getTrajectoriesForOntologyNode,
  getVerdictsForOntologyNode,
  layerLabel,
  mediumLabel,
  resolveCanonicalNodeId,
  shortSourceName,
  type MediumFilterValue,
  type RealGraphModel
} from "../graph/realStore.js";

export type DrawerSelection =
  | null
  | { kind: "ontology"; nodeId: string }
  | { kind: "skill"; skillId: string }
  | { kind: "trajectories"; trajectoryId?: string }
  | { kind: "calibrate" }
  | { kind: "theme" }
  | { kind: "craft"; conceptId?: string };

export interface InspectDrawerProps {
  model: RealGraphModel;
  selection: DrawerSelection;
  onSelectOntology: (nodeId: string) => void;
  onSelectSource: (sourceId: string) => void;
  onSelectSkill: (skillId: string) => void;
  onSelectTrajectories: (trajectoryId?: string) => void;
  onSelectCalibrate: () => void;
  onSelectTheme?: () => void;
  onSelectCraft: (conceptId?: string) => void;
  onToggleSourceStanding?: (ir: DesignIR) => void;
  onSupersedeTrajectory?: (traj: PreferenceTrajectory) => void;
  activePosterior?: TastePosteriorState;
  activePairOverride?: ActiveCalibrationPair | null;
  onActiveCalibrateSelect?: (
    pair: ParametricSpecimenPair,
    keptOption: "A" | "B"
  ) => Promise<{ ok: boolean; activatedChecks?: string[]; persistedLocally?: boolean; error?: string }>;
  onSkipActiveCalibration?: (excludeAxis: TasteAxisId) => Promise<void> | void;
  onResetActiveCalibration?: () => void;
  onExportDistill?: () => Promise<{ ok: boolean; pairCount?: number; error?: string }>;
  onClose: () => void;
}

type DrawerTab = "overview" | "links" | "tensions" | "rules" | "history";

const MEDIUM_FILTERS: ReadonlyArray<{ id: MediumFilterValue; label: string }> = [
  { id: "all", label: "All" },
  { id: "web_dom", label: "Web" },
  { id: "timeline_cut", label: "Timeline" },
  { id: "audio_mix", label: "Audio" },
  { id: "prose_doc", label: "Prose" }
];

const TARGET_DPO_PAIRS = 500;

function cleanSentence(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*/g, "")
    .replace(/\u2014/g, ", ")
    .replace(/\u00b7/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

const ParametricSpecimenPreview: React.FC<{
  axis: TasteAxisId;
  option: ParametricSpecimenOption;
}> = ({ axis, option }) => {
  const v = option.value;
  switch (axis) {
    case "surfaceSeparation": {
      const borderAlpha = Number(lerp(0.08, 0.28, v).toFixed(2));
      const borderWidth = v > 0.65 ? 2 : 1;
      const bg = v > 0.6 ? "#f7f7f6" : "#ffffff";
      return (
        <div className="cal-preview cal-preview-field">
          <div
            className="cal-mini-sheet"
            style={{
              backgroundColor: bg,
              border: `${borderWidth}px solid rgba(5, 5, 5, ${borderAlpha})`
            }}
          >
            <span>Inspector</span>
            <span className="cal-mini-meta">{borderWidth}px rule</span>
          </div>
        </div>
      );
    }

    case "spatialDensity": {
      const pad = Math.round(lerp(8, 22, v));
      const gap = Math.round(lerp(4, 14, v));
      return (
        <div
          className="cal-preview param-density-box"
          style={{ padding: `${pad}px`, gap: `${gap}px` }}
        >
          <span className="param-specimen-title">Material ledger</span>
          <span className="param-specimen-sub">
            Measured contrast and spacing geometry stay local.
          </span>
        </div>
      );
    }

    case "chromaticRestraint": {
      const useChromatic = v >= 0.55;
      return (
        <div className="cal-preview param-row-between">
          <span
            className="param-status-chip"
            style={{
              backgroundColor: useChromatic ? "#e6efe5" : "#f2f2f2",
              color: useChromatic ? "#234a20" : "#050505"
            }}
          >
            Verified
          </span>
          <span
            className="param-action-chip"
            style={{
              backgroundColor: useChromatic ? "#386a34" : "#050505",
              color: "#ffffff"
            }}
          >
            Apply tokens
          </span>
        </div>
      );
    }

    case "typographicContrast": {
      const hSize = Math.round(lerp(18, 30, v));
      const useSerif = v >= 0.5;
      return (
        <div className="cal-preview">
          <div
            className="param-type-head"
            style={{
              fontFamily: useSerif ? "var(--font-display)" : "var(--font-sans)",
              fontSize: `${hSize}px`
            }}
          >
            Material craft
          </div>
          <p className="param-specimen-sub">Measured ratios across headings and body text.</p>
        </div>
      );
    }

    case "cornerGeometry": {
      const radiusPx = v >= 0.8 ? 999 : Math.round(lerp(0, 14, v));
      return (
        <div className="cal-preview param-corner-row">
          <span
            className="param-corner-btn is-solid"
            style={{ borderRadius: `${radiusPx}px` }}
          >
            Cloud
          </span>
          <span
            className="param-corner-btn"
            style={{ borderRadius: `${radiusPx}px` }}
          >
            Mosaic
          </span>
        </div>
      );
    }

    case "hierarchySharpness": {
      const titlePx = Math.round(lerp(16, 28, v));
      const metaOpacity = Number(lerp(0.85, 0.48, v).toFixed(2));
      return (
        <div className="cal-preview">
          <div
            className="param-type-head"
            style={{ fontFamily: "var(--font-display)", fontSize: `${titlePx}px` }}
          >
            Linear
          </div>
          <p
            className="param-specimen-sub"
            style={{ color: `rgba(5, 5, 5, ${metaOpacity})` }}
          >
            Dark ground, 102 Lc contrast, 180 ms settle
          </p>
        </div>
      );
    }

    case "motionPhysics": {
      const durationMs = Math.round(lerp(100, 320, v));
      return (
        <div className="cal-preview param-row-between">
          <span className="param-specimen-title">{durationMs} ms</span>
          <span className="cal-mini-meta">
            {v < 0.5 ? "snappy settle" : "fluid glide"}
          </span>
        </div>
      );
    }

    case "voiceTerseness": {
      const terse = v < 0.5;
      return (
        <div className="cal-preview">
          <p className="cal-copy-crisp">
            {terse
              ? "Checks passed. Local store synced."
              : "All deterministic checks passed offline and your local store is synced."}
          </p>
        </div>
      );
    }
  }
};

export const InspectDrawer: React.FC<InspectDrawerProps> = ({
  model,
  selection,
  onSelectOntology,
  onSelectSource,
  onSelectSkill,
  onSelectTrajectories,
  onSelectCalibrate,
  onSelectTheme,
  onSelectCraft,
  onToggleSourceStanding,
  onSupersedeTrajectory,
  activePosterior,
  activePairOverride,
  onActiveCalibrateSelect,
  onSkipActiveCalibration,
  onResetActiveCalibration,
  onExportDistill,
  onClose
}) => {
  const [tab, setTab] = useState<DrawerTab>("overview");
  const [mediumFilter, setMediumFilter] = useState<MediumFilterValue>("all");
  const [regimeFilter, setRegimeFilter] = useState<string>("all");
  const [calSaving, setCalSaving] = useState(false);
  const [calStatus, setCalStatus] = useState<string | null>(null);
  const [distillSaving, setDistillSaving] = useState(false);
  const [distillStatus, setDistillStatus] = useState<string | null>(null);
  const [copyRulesStatus, setCopyRulesStatus] = useState<string | null>(null);
  const [copyTokensStatus, setCopyTokensStatus] = useState<string | null>(null);
  const [themePolarity, setThemePolarity] = useState<"light" | "dark">("light");
  const [themeAccentHex, setThemeAccentHex] = useState<string | null>(null);
  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [showAllAxioms, setShowAllAxioms] = useState(false);

  const filteredTrajectories = useMemo(
    () => filterTrajectoriesByMedium(model.trajectories, mediumFilter),
    [model.trajectories, mediumFilter]
  );

  const axiomGroups = useMemo(
    () => partitionAxiomsByScope(model.axioms, regimeFilter),
    [model.axioms, regimeFilter]
  );

  const activeCalState = useMemo(
    () => buildActiveCalibrationViewState(activePosterior ?? model.tastePosterior, activePairOverride),
    [activePosterior, model.tastePosterior, activePairOverride]
  );

  const accentSwatches = useMemo(
    () => deriveAccentSwatchesFromSources(model.irs, 5),
    [model.irs]
  );

  const effectiveAccentHex = themeAccentHex ?? accentSwatches[0]?.hex;

  const themePreview = useMemo(
    () =>
      buildThemeStudioPreview(activePosterior ?? model.tastePosterior, {
        polarity: themePolarity,
        accentHex: effectiveAccentHex
      }),
    [activePosterior, model.tastePosterior, themePolarity, effectiveAccentHex]
  );

  const activeTrajectoryCount = useMemo(
    () => model.trajectories.filter((t) => t.standing === "active").length,
    [model.trajectories]
  );
  const dpoPct = Math.min(100, Math.max(2, Math.round((activeTrajectoryCount / TARGET_DPO_PAIRS) * 100)));

  const ontologyView = useMemo(() => {
    if (!selection || selection.kind !== "ontology") return null;
    const canonical = resolveCanonicalNodeId(selection.nodeId);
    const spec = ONTOLOGY_NODE_MAP.get(canonical);
    if (!spec) return null;

    const evidence = model.ontologyEvidence.get(spec.id);
    const branch = branchIdOf(spec.id);
    const children = model.ontologyNodes.filter((n) => n.parent === spec.id);
    const childBranchIds = new Set<string>([spec.id, branch, ...children.map((c) => c.id)]);

    const links = model.ontologyLinks.filter(
      (lk) =>
        childBranchIds.has(lk.source) ||
        childBranchIds.has(lk.target) ||
        childBranchIds.has(lk.sourceBranchId) ||
        childBranchIds.has(lk.targetBranchId)
    );
    const verdicts = getVerdictsForOntologyNode(model, spec.id);
    const rules = getRulesForOntologyNode(model, spec.id);
    const trajectories = getTrajectoriesForOntologyNode(model, spec.id);
    const touchingSources = model.irs.filter(
      (ir) =>
        evidence?.sourcesTouching.includes(ir.source.id) ||
        ir.rules.some((r) => childBranchIds.has(branchIdOf(r.ontologyNodeId ?? r.dimension)))
    );

    const layerName = layerLabel(spec.layer);
    const subtitle = layerName.toLowerCase() === spec.name.toLowerCase() ? null : layerName;

    return {
      spec,
      subtitle,
      evidence,
      children,
      links,
      verdicts,
      rules,
      trajectories,
      touchingSources
    };
  }, [model, selection]);

  const skillView = useMemo(() => {
    if (!selection || selection.kind !== "skill") return null;
    const skill = model.skillMap.get(selection.skillId);
    if (!skill) return null;
    const verdicts = model.connections.touchedClaims.filter((v) => v.skillId === skill.sourceId);
    return { skill, verdicts };
  }, [model, selection]);

  const isHistoryMode =
    selection?.kind === "trajectories" ||
    selection?.kind === "calibrate" ||
    selection?.kind === "theme" ||
    selection?.kind === "craft";

  const handleCopyThemeFormat = async (format: "css" | "tailwind" | "dtcg") => {
    const payload =
      format === "css"
        ? themePreview.cssText
        : format === "tailwind"
          ? themePreview.tailwindText
          : themePreview.dtcgJson;
    const label = format === "css" ? "Copied CSS" : format === "tailwind" ? "Copied Tailwind" : "Copied DTCG";
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
      }
      setCopyTokensStatus(label);
      window.setTimeout(() => setCopyTokensStatus(null), 2200);
    } catch {
      setCopyTokensStatus("Tokens ready");
      window.setTimeout(() => setCopyTokensStatus(null), 2200);
    }
  };

  const handleChooseActiveCalibration = async (keptOption: "A" | "B") => {
    if (!onActiveCalibrateSelect || calSaving) return;
    setCalSaving(true);
    setCalStatus(null);
    const res = await onActiveCalibrateSelect(activeCalState.pair, keptOption);
    setCalSaving(false);
    if (res.ok) {
      const checksText =
        res.activatedChecks && res.activatedChecks.length > 0
          ? `Active checks: ${res.activatedChecks.join(", ")}`
          : res.persistedLocally
            ? "Updated taste posterior and local ledger"
            : "Updated taste posterior locally";
      setCalStatus(checksText);
    } else {
      setCalStatus(res.error ?? "Calibration save failed.");
    }
  };

  // Interactive keyboard shortcuts (A / B / S) when Calibrate tab is open
  useEffect(() => {
    if (selection?.kind !== "calibrate") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = ev.key.toLowerCase();
      if (key === "a") {
        ev.preventDefault();
        void handleChooseActiveCalibration("A");
      } else if (key === "b") {
        ev.preventDefault();
        void handleChooseActiveCalibration("B");
      } else if (key === "s" && onSkipActiveCalibration && !calSaving) {
        ev.preventDefault();
        void onSkipActiveCalibration(activeCalState.pair.axis);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection?.kind, activeCalState.pair, calSaving, onSkipActiveCalibration, onActiveCalibrateSelect]);

  if (!selection || (!ontologyView && !skillView && !isHistoryMode)) return null;

  const title = ontologyView
    ? ontologyView.spec.name
    : skillView
      ? skillView.skill.name
      : selection.kind === "craft"
        ? "Craft"
        : selection.kind === "theme"
          ? "Theme"
          : selection.kind === "calibrate"
            ? "Calibrate"
            : "Trajectories";

  const subtitle = ontologyView?.subtitle
    ? ontologyView.subtitle
    : skillView
      ? skillView.skill.license.spdx
      : null;

  const handleCopyRules = async () => {
    const rulesText = formatBrowserRegimeRules(model.axioms, model.checks, regimeFilter);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(rulesText);
      }
      setCopyRulesStatus("Copied rules");
      window.setTimeout(() => setCopyRulesStatus(null), 2200);
    } catch {
      setCopyRulesStatus("Rules ready");
      window.setTimeout(() => setCopyRulesStatus(null), 2200);
    }
  };

  const handleTriggerDistill = async () => {
    if (!onExportDistill || distillSaving) return;
    setDistillSaving(true);
    setDistillStatus(null);
    const res = await onExportDistill();
    setDistillSaving(false);
    if (res.ok) {
      setDistillStatus(`Exported ${res.pairCount ?? activeTrajectoryCount} pairs to .palate/store/distill`);
    } else {
      setDistillStatus(res.error ?? "Export unavailable in static mode.");
    }
  };

  return (
    <aside className="glaze-sheet" aria-label="Detail inspector">
      <div className="sheet-head">
        <div className="sheet-title-wrap">
          <h2 className="sheet-title">{title}</h2>
          {subtitle && <span className="sheet-sub">{subtitle}</span>}
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Close inspector">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M4 4l8 8M12 4l-8 8"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>

      {isHistoryMode && (
        <>
          <nav className="sheet-tabs" aria-label="History sections">
            <button
              type="button"
              className={`sheet-tab ${selection.kind === "trajectories" ? "is-active" : ""}`}
              onClick={() => onSelectTrajectories()}
            >
              Trajectories
            </button>
            <button
              type="button"
              className={`sheet-tab ${selection.kind === "calibrate" ? "is-active" : ""}`}
              onClick={() => onSelectCalibrate()}
            >
              Calibrate
            </button>
            {onSelectTheme && (
              <button
                type="button"
                className={`sheet-tab ${selection.kind === "theme" ? "is-active" : ""}`}
                onClick={() => onSelectTheme()}
              >
                Theme
              </button>
            )}
            <button
              type="button"
              className={`sheet-tab ${selection.kind === "craft" ? "is-active" : ""}`}
              onClick={() => onSelectCraft()}
            >
              Craft
            </button>
          </nav>

          <div className="sheet-body">
            {selection.kind === "trajectories" && (
              <div className="sheet-list">
                <section className="distill-strip" aria-label="Distillation readiness">
                  <div className="distill-head">
                    <span className="sheet-group-title">Distillation readiness</span>
                    <span className="distill-count">
                      {activeTrajectoryCount} / {TARGET_DPO_PAIRS} pairs
                    </span>
                  </div>
                  <div className="distill-track" role="progressbar" aria-valuenow={activeTrajectoryCount} aria-valuemin={0} aria-valuemax={TARGET_DPO_PAIRS}>
                    <div className="distill-fill" style={{ width: `${dpoPct}%` }} />
                  </div>
                  <div className="distill-foot">
                    <span className="sheet-row-meta">
                      {distillStatus ??
                        (activeTrajectoryCount >= TARGET_DPO_PAIRS
                          ? "Ready for LoRA DPO"
                          : "Active locally at $0")}
                    </span>
                    <div className="cal-nav">
                      <button
                        type="button"
                        className="sheet-inline-action"
                        onClick={handleCopyRules}
                      >
                        {copyRulesStatus ?? "Copy rules"}
                      </button>
                      {onExportDistill && (
                        <button
                          type="button"
                          className="sheet-inline-action"
                          disabled={distillSaving}
                          onClick={handleTriggerDistill}
                        >
                          {distillSaving ? "Exporting" : "Export DPO"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="ledger-health-line" role="status">
                    <span
                      className={
                        model.ledgerHealth.mode === "local_verified"
                          ? "is-taste"
                          : model.ledgerHealth.mode === "local_broken"
                            ? "is-tension"
                            : ""
                      }
                    >
                      {model.ledgerHealth.mode === "local_verified"
                        ? `Ledger chain verified (${model.ledgerHealth.eventCount} events)`
                        : model.ledgerHealth.mode === "local_broken"
                          ? `Ledger hash mismatch at seq ${model.ledgerHealth.brokenAtSeq ?? "?"}`
                          : "Read-only fixture mode"}
                    </span>
                    <span>{model.isLocalWritable ? "Local writable" : "Static view"}</span>
                  </div>
                </section>

                {model.axioms.length > 0 && (
                  <section className="axiom-section" aria-label="Synthesized Owner Taste Axioms">
                    <div className="distill-head">
                      <span className="sheet-group-title">Owner taste axioms</span>
                      <div className="cal-nav">
                        <span className="distill-count">inferred</span>
                        {model.axioms.length > 4 && (
                          <button
                            type="button"
                            className="sheet-inline-action"
                            onClick={() => setShowAllAxioms((v) => !v)}
                          >
                            {showAllAxioms ? "Fewer" : "Show all"}
                          </button>
                        )}
                      </div>
                    </div>

                    {axiomGroups.regimeOptions.length > 1 && (
                      <div className="axiom-regime-filter" role="group" aria-label="Filter axioms by regime">
                        <button
                          type="button"
                          className={`sheet-filter-btn ${regimeFilter === "all" ? "is-active" : ""}`}
                          onClick={() => setRegimeFilter("all")}
                        >
                          All regimes
                        </button>
                        {axiomGroups.regimeOptions.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            className={`sheet-filter-btn ${regimeFilter === opt.key ? "is-active" : ""}`}
                            onClick={() => setRegimeFilter(opt.key)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {axiomGroups.globalInvariants.length > 0 && (
                      <div className="axiom-tier-block">
                        <div className="axiom-tier-head">
                          <span className="axiom-tier-label">Global invariants</span>
                        </div>
                        <div className="axiom-list">
                          {(showAllAxioms
                            ? axiomGroups.globalInvariants
                            : axiomGroups.globalInvariants.slice(0, 3)
                          ).map((ax) => (
                            <div key={ax.id} className="axiom-row">
                              <div className="axiom-row-head">
                                <span className="axiom-title">{ax.title}</span>
                                <span className="axiom-meta">{ax.supportCount} edits</span>
                              </div>
                              <p className="axiom-stmt">{cleanSentence(ax.statement)}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {axiomGroups.regimeScoped.length > 0 && (
                      <div className="axiom-tier-block">
                        <div className="axiom-tier-head">
                          <span className="axiom-tier-label">Regime-scoped</span>
                        </div>
                        <div className="axiom-list">
                          {(showAllAxioms
                            ? axiomGroups.regimeScoped
                            : axiomGroups.regimeScoped.slice(0, 3)
                          ).map((ax) => (
                            <div key={ax.id} className="axiom-row">
                              <div className="axiom-row-head">
                                <span className="axiom-title">{ax.title}</span>
                                <span className="axiom-meta is-regime">
                                  {formatRegimeDisplayLabel(ax.regimeKey ?? "")}
                                </span>
                              </div>
                              <p className="axiom-stmt">{cleanSentence(ax.statement)}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                )}

                <div className="sheet-filter-row" role="group" aria-label="Filter trajectories by medium">
                  {MEDIUM_FILTERS.map((mf) => (
                    <button
                      key={mf.id}
                      type="button"
                      className={`sheet-filter-btn ${mediumFilter === mf.id ? "is-active" : ""}`}
                      onClick={() => setMediumFilter(mf.id)}
                    >
                      {mf.label}
                    </button>
                  ))}
                </div>

                {filteredTrajectories.length === 0 ? (
                  <p className="sheet-empty">No preference trajectories in this medium yet.</p>
                ) : (
                  filteredTrajectories.map((traj) => {
                    const trajMedium = resolveTrajectoryMedium(traj);
                    const hasObsPair = Boolean(traj.beforeRejected && traj.afterKept);
                    const isDiffOpen = expandedDiffId === traj.id;
                    const trajDiff =
                      hasObsPair && isDiffOpen
                        ? computeTrajectoryPerceptualDiff(
                            traj,
                            activePosterior ?? model.tastePosterior
                          )
                        : null;
                    return (
                      <article key={traj.id} className="traj-entry">
                        <div className="traj-head">
                          <div className="traj-head-left">
                            <span>{formatEnum(traj.context.surface)}</span>
                            <span className="traj-medium">{mediumLabel(trajMedium)}</span>
                            <span className="traj-layer">
                              {traj.originLayer ?? "seed"}
                            </span>
                          </div>
                          <div className="traj-head-right">
                            <span
                              className={
                                traj.standing === "active"
                                  ? "is-taste"
                                  : traj.standing === "superseded"
                                    ? "is-tension"
                                    : ""
                              }
                            >
                              {formatEnum(traj.standing)}
                            </span>
                            {hasObsPair && (
                              <button
                                type="button"
                                className="sheet-inline-action"
                                aria-expanded={isDiffOpen}
                                onClick={() =>
                                  setExpandedDiffId((prev) => (prev === traj.id ? null : traj.id))
                                }
                              >
                                {isDiffOpen ? "Hide diff" : "Diff"}
                              </button>
                            )}
                            {model.isLocalWritable &&
                              traj.standing === "active" &&
                              onSupersedeTrajectory && (
                                <button
                                  type="button"
                                  className="sheet-inline-action"
                                  onClick={() => onSupersedeTrajectory(traj)}
                                >
                                  Supersede
                                </button>
                              )}
                          </div>
                        </div>
                        <p className="traj-quote">{cleanSentence(traj.ownerWords)}</p>
                        <div className="traj-pair">
                          <div className="traj-state">
                            <span className="traj-state-label is-rejected">Before rejected</span>
                            <p>{cleanSentence(traj.beforeSummary)}</p>
                          </div>
                          <div className="traj-state">
                            <span className="traj-state-label is-kept">After kept</span>
                            <p>{cleanSentence(traj.afterSummary)}</p>
                          </div>
                        </div>
                        {trajDiff && (
                          <div className="traj-diff-strip" aria-label="Measured perceptual diff">
                            {trajDiff.cosineSimilarity !== null && (
                              <div className="traj-diff-cell">
                                <span className="perceptual-key">Cosine similarity</span>
                                <span className="perceptual-val">
                                  {trajDiff.cosineSimilarity.toFixed(3)}
                                </span>
                              </div>
                            )}
                            {trajDiff.whitespaceBeforePct !== null &&
                              trajDiff.whitespaceAfterPct !== null && (
                                <div className="traj-diff-cell">
                                  <span className="perceptual-key">Whitespace</span>
                                  <span className="perceptual-val">
                                    {trajDiff.whitespaceBeforePct}% to {trajDiff.whitespaceAfterPct}%
                                  </span>
                                </div>
                              )}
                            {trajDiff.focalDelta !== null && (
                              <div className="traj-diff-cell">
                                <span className="perceptual-key">Focal delta</span>
                                <span className="perceptual-val">
                                  {trajDiff.focalDelta >= 0 ? "+" : ""}
                                  {trajDiff.focalDelta.toFixed(2)}x
                                </span>
                              </div>
                            )}
                            <div className="traj-diff-cell">
                              <span className="perceptual-key">Posterior alignment</span>
                              <span className="perceptual-val">
                                {trajDiff.posteriorScore.calibrated
                                  ? `${Math.round(trajDiff.posteriorScore.winProbAfter * 100)}% ${trajDiff.posteriorScore.verdict}`
                                  : "Uncalibrated"}
                              </span>
                            </div>
                          </div>
                        )}
                        {traj.synthesizedChecks.length > 0 && (
                          <div className="traj-checks">
                            {traj.synthesizedChecks.map((chk) => {
                              const liveState = model.checkMap.get(chk.id)?.gateState ?? chk.gateState;
                              const stateClass =
                                liveState === "active"
                                  ? "is-active"
                                  : liveState === "narrowed"
                                    ? "is-narrowed"
                                    : liveState === "detached"
                                      ? "is-detached"
                                      : "";
                              return (
                                <span key={chk.id} className={`gate-pill ${stateClass}`}>
                                  {chk.kind} {liveState}
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {traj.craftConceptIds.length > 0 && (
                          <div className="sheet-tag-row">
                            {traj.craftConceptIds.map((cid) => {
                              const spec = CRAFT_VOCABULARY_MAP.get(cid);
                              return (
                                <button
                                  key={cid}
                                  type="button"
                                  className="sheet-tag"
                                  onClick={() => onSelectCraft(cid)}
                                >
                                  {spec?.name ?? cid}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            )}

            {selection.kind === "calibrate" && (
              <div className="cal-view">
                <section className="cal-certainty-strip" aria-label="Taste axis certainty">
                  <div className="distill-head">
                    <span className="sheet-group-title">Active calibration</span>
                    <span className="distill-count">
                      {activeCalState.meanCertaintyPct}% certainty
                    </span>
                  </div>
                  <div className="cal-axis-grid">
                    {activeCalState.axes.map((ax) => {
                      const isCurrent = ax.id === activeCalState.pair.axis;
                      return (
                        <div
                          key={ax.id}
                          className={`cal-axis-item ${isCurrent ? "is-probing" : ""}`}
                        >
                          <div className="cal-axis-head">
                            <span className="cal-axis-name">{ax.shortLabel}</span>
                            <span className="cal-axis-pct">
                              {ax.leaningLabel} {ax.certaintyPct}%
                            </span>
                          </div>
                          <div
                            className="cal-axis-track"
                            role="progressbar"
                            aria-label={ax.label}
                            aria-valuenow={ax.certaintyPct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <div
                              className="cal-axis-fill"
                              style={{ width: `${Math.max(4, ax.certaintyPct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="distill-foot">
                    <span className="sheet-row-meta">
                      {activeCalState.totalObservations === 0
                        ? "Default prior"
                        : `${activeCalState.totalObservations} ${activeCalState.totalObservations === 1 ? "comparison" : "comparisons"}`}
                    </span>
                    <button
                      type="button"
                      className="sheet-inline-action"
                      onClick={() => handleCopyThemeFormat("css")}
                    >
                      {copyTokensStatus ?? "Copy CSS"}
                    </button>
                  </div>
                </section>

                <div className="cal-top">
                  <span className="distill-count">
                    Info gain {activeCalState.pair.expectedInformationGain.toFixed(2)} (A / B / S)
                  </span>
                  <div className="cal-nav">
                    {onSkipActiveCalibration && (
                      <button
                        type="button"
                        className="sheet-inline-action"
                        disabled={calSaving}
                        onClick={() => onSkipActiveCalibration(activeCalState.pair.axis)}
                      >
                        Skip axis
                      </button>
                    )}
                    {onResetActiveCalibration && activeCalState.totalObservations > 0 && (
                      <button
                        type="button"
                        className="sheet-inline-action"
                        disabled={calSaving}
                        onClick={() => {
                          setCalStatus(null);
                          onResetActiveCalibration();
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                <div className="cal-question">
                  <h3 className="cal-pair-title">{activeCalState.pair.title}</h3>
                  <p className="cal-pair-prompt">{activeCalState.pair.prompt}</p>
                </div>

                <div className="cal-option">
                  <div className="cal-option-head">
                    <span className="cal-option-name">{activeCalState.pair.optionA.label}</span>
                    <button
                      type="button"
                      className="cal-keep-btn"
                      disabled={calSaving}
                      onClick={() => handleChooseActiveCalibration("A")}
                    >
                      Keep A
                    </button>
                  </div>
                  <ParametricSpecimenPreview
                    axis={activeCalState.pair.axis}
                    option={activeCalState.pair.optionA}
                  />
                  <span className="sheet-row-meta">{activeCalState.pair.optionA.caption}</span>
                </div>

                <div className="cal-option">
                  <div className="cal-option-head">
                    <span className="cal-option-name">{activeCalState.pair.optionB.label}</span>
                    <button
                      type="button"
                      className="cal-keep-btn"
                      disabled={calSaving}
                      onClick={() => handleChooseActiveCalibration("B")}
                    >
                      Keep B
                    </button>
                  </div>
                  <ParametricSpecimenPreview
                    axis={activeCalState.pair.axis}
                    option={activeCalState.pair.optionB}
                  />
                  <span className="sheet-row-meta">{activeCalState.pair.optionB.caption}</span>
                </div>

                {calStatus && <p className="cal-status is-taste">{calStatus}</p>}
              </div>
            )}

            {selection.kind === "theme" && (
              <div className="theme-studio">
                <div className="theme-controls">
                  <div className="cal-nav" role="group" aria-label="Theme polarity">
                    <button
                      type="button"
                      className={`sheet-filter-btn ${themePolarity === "light" ? "is-active" : ""}`}
                      onClick={() => setThemePolarity("light")}
                    >
                      Light
                    </button>
                    <button
                      type="button"
                      className={`sheet-filter-btn ${themePolarity === "dark" ? "is-active" : ""}`}
                      onClick={() => setThemePolarity("dark")}
                    >
                      Dark
                    </button>
                  </div>
                  <div className="theme-accent-row" role="group" aria-label="Workspace reference accents">
                    {accentSwatches.map((sw) => {
                      const active = effectiveAccentHex === sw.hex;
                      return (
                        <button
                          key={sw.sourceId}
                          type="button"
                          className={`theme-accent-dot ${active ? "is-active" : ""}`}
                          title={`${sw.label} (${sw.hex})`}
                          aria-label={`Use accent from ${sw.label}`}
                          aria-pressed={active}
                          onClick={() => setThemeAccentHex(sw.hex)}
                        >
                          <span style={{ background: sw.hex }} />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  className="theme-preview-field"
                  style={{
                    background: themePreview.ir.visual.palette.ground.hex,
                    padding: `${Math.min(18, Math.max(10, Math.round(themePreview.ir.layout.grid.containerPaddingPx * 0.6)))}px`
                  }}
                >
                  <div
                    className="theme-preview-sheet"
                    style={{
                      background: themePreview.ir.visual.palette.surface.hex,
                      borderColor: themePreview.ir.visual.palette.hairline.hex,
                      borderRadius: `${Math.min(16, themePreview.ir.visual.surfaceTreatment.radiiByRole.panel ?? 8)}px`,
                      color: themePreview.ir.visual.palette.ink.hex
                    }}
                  >
                    <div
                      className="theme-preview-heading"
                      style={{
                        fontFamily:
                          themePreview.ir.typography.families.display?.classification === "editorial_serif"
                            ? "var(--font-display)"
                            : "var(--font-sans)",
                        color: themePreview.ir.visual.palette.ink.hex
                      }}
                    >
                      Synthesized surface
                    </div>
                    <p
                      className="theme-preview-body"
                      style={{ color: themePreview.ir.visual.palette.inkSecondary.hex }}
                    >
                      Tokens reconciled from {activeCalState.totalObservations}{" "}
                      {activeCalState.totalObservations === 1 ? "comparison" : "comparisons"} at{" "}
                      {themePreview.bodyLc} Lc.
                    </p>
                    <div className="theme-preview-actions">
                      <span
                        className="theme-preview-btn"
                        style={{
                          background: themePreview.ir.visual.palette.accent.hex,
                          color:
                            themePolarity === "light"
                              ? "#ffffff"
                              : themePreview.ir.visual.palette.ground.hex,
                          borderRadius: `${themePreview.ir.visual.surfaceTreatment.radiiByRole.control ?? 6}px`
                        }}
                      >
                        Apply tokens
                      </span>
                      <span
                        className="theme-preview-btn is-quiet"
                        style={{
                          borderColor: themePreview.ir.visual.palette.hairline.hex,
                          color: themePreview.ir.visual.palette.ink.hex,
                          borderRadius: `${themePreview.ir.visual.surfaceTreatment.radiiByRole.control ?? 6}px`
                        }}
                      >
                        Inspect
                      </span>
                    </div>
                  </div>
                </div>

                <div className="theme-swatch-grid">
                  {themePreview.swatches.map((sw) => (
                    <div key={sw.role} className="theme-swatch-item">
                      <span className="theme-swatch-chip" style={{ background: sw.hex }} />
                      <div className="theme-swatch-meta">
                        <span className="perceptual-key">{sw.role}</span>
                        <span className="perceptual-val">{sw.hex}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="perceptual-grid">
                  <div className="perceptual-cell">
                    <span className="perceptual-key">Body contrast</span>
                    <span className="perceptual-val">{themePreview.bodyLc} Lc</span>
                  </div>
                  <div className="perceptual-cell">
                    <span className="perceptual-key">Secondary contrast</span>
                    <span className="perceptual-val">{themePreview.secondaryLc} Lc</span>
                  </div>
                  <div className="perceptual-cell">
                    <span className="perceptual-key">Control radius</span>
                    <span className="perceptual-val">
                      {(themePreview.ir.visual.surfaceTreatment.radiiByRole.control ?? 6) >= 999
                        ? "Pill"
                        : `${themePreview.ir.visual.surfaceTreatment.radiiByRole.control ?? 6}px`}
                    </span>
                  </div>
                  <div className="perceptual-cell">
                    <span className="perceptual-key">Motion tempo</span>
                    <span className="perceptual-val">
                      {themePreview.ir.motion.durationsMs.control} ms
                    </span>
                  </div>
                </div>

                <div className="theme-export-row">
                  <button
                    type="button"
                    className="sheet-inline-action"
                    onClick={() => handleCopyThemeFormat("css")}
                  >
                    {copyTokensStatus === "Copied CSS" ? "Copied CSS" : "Copy CSS"}
                  </button>
                  <button
                    type="button"
                    className="sheet-inline-action"
                    onClick={() => handleCopyThemeFormat("tailwind")}
                  >
                    {copyTokensStatus === "Copied Tailwind" ? "Copied Tailwind" : "Copy Tailwind"}
                  </button>
                  <button
                    type="button"
                    className="sheet-inline-action"
                    onClick={() => handleCopyThemeFormat("dtcg")}
                  >
                    {copyTokensStatus === "Copied DTCG" ? "Copied DTCG" : "Copy DTCG"}
                  </button>
                </div>
              </div>
            )}

            {selection.kind === "craft" && (
              <div className="sheet-list">
                {model.craftSummary.map((entry) => {
                  const isLearned = entry.stage !== "unseen";
                  return (
                    <article key={entry.concept.id} className="craft-row">
                      <div className="craft-row-head">
                        <span className="craft-row-title">{entry.concept.name}</span>
                        <span className={`craft-stage ${isLearned ? "is-learned" : ""}`}>
                          {entry.stage}
                        </span>
                      </div>
                      {entry.concept.aliases.length > 0 && (
                        <span className="craft-aliases">
                          Also: {entry.concept.aliases.join(", ")}
                        </span>
                      )}
                      <p className="craft-job">{cleanSentence(entry.concept.oneLineJob)}</p>
                      <p className="craft-signal">{entry.concept.measurableSignal}</p>
                      <div className="sheet-tag-row">
                        <button
                          type="button"
                          className="sheet-tag"
                          onClick={() => onSelectOntology(branchIdOf(entry.concept.ontologyNodeId))}
                        >
                          Inspect branch
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {ontologyView && (
        <>
          <nav className="sheet-tabs" aria-label="Inspector sections">
            {(
              [
                { id: "overview", label: "Overview" },
                { id: "links", label: "Links" },
                { id: "tensions", label: "Tensions" },
                { id: "rules", label: "Rules" },
                { id: "history", label: "History" }
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`sheet-tab ${tab === item.id ? "is-active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="sheet-body">
            {tab === "overview" && (
              <div className="sheet-stack">
                <p className="sheet-lead">{cleanSentence(ontologyView.spec.what)}</p>

                <div className="sheet-figures">
                  <div>
                    <span>Status</span>
                    <strong className={ontologyView.evidence?.status === "measured" ? "is-taste" : ""}>
                      {formatEnum(ontologyView.evidence?.status ?? "open")}
                    </strong>
                  </div>
                  <div>
                    <span>Values</span>
                    <strong>{ontologyView.evidence?.measuredValues ?? 0}</strong>
                  </div>
                  <div>
                    <span>Trajectories</span>
                    <strong>{ontologyView.trajectories.length}</strong>
                  </div>
                </div>

                {ontologyView.spec.measure && (
                  <div className="sheet-group">
                    <span className="sheet-group-title">Measured via</span>
                    <p className="sheet-mono">{cleanSentence(ontologyView.spec.measure)}</p>
                  </div>
                )}

                {ontologyView.children.length > 0 && (
                  <div className="sheet-group">
                    <span className="sheet-group-title">Branches</span>
                    <div className="sheet-tag-row">
                      {ontologyView.children.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          className="sheet-tag"
                          onClick={() => onSelectOntology(ch.id)}
                        >
                          {ch.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {ontologyView.touchingSources.length > 0 && (
                  <div className="sheet-group">
                    <span className="sheet-group-title">Systems</span>
                    <div className="sheet-list">
                      {ontologyView.touchingSources.slice(0, 10).map((ir) => (
                        <div key={ir.source.id} className="sheet-row-wrap">
                          <button
                            type="button"
                            className="sheet-row"
                            onClick={() => onSelectSource(ir.source.id)}
                          >
                            <i
                              className="sheet-dot"
                              style={{ backgroundColor: ir.visual.palette.accent.hex }}
                            />
                            <span className="sheet-row-name">{shortSourceName(ir)}</span>
                            <span className="sheet-row-meta">
                              {ir.source.standing === "taste" ? "Taste" : "Record only"}
                            </span>
                          </button>
                          {model.isLocalWritable && onToggleSourceStanding && (
                            <button
                              type="button"
                              className="sheet-inline-action"
                              onClick={() => onToggleSourceStanding(ir)}
                              title="Toggle taste vs record_only standing in local store"
                            >
                              {ir.source.standing === "taste" ? "Archive" : "Use"}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === "links" && (
              <div className="sheet-list">
                {ontologyView.links.length === 0 ? (
                  <p className="sheet-empty">No links recorded on this node.</p>
                ) : (
                  ontologyView.links.slice(0, 24).map((lk) => {
                    const isOutgoing =
                      lk.source === ontologyView.spec.id ||
                      lk.sourceBranchId === branchIdOf(ontologyView.spec.id);
                    const peerId = isOutgoing ? lk.target : lk.source;
                    const peerSpec = ONTOLOGY_NODE_MAP.get(peerId);
                    const isTension = lk.type === "contradicts";
                    const isTaste = lk.type === "supports" || lk.type === "replaces";
                    return (
                      <button
                        key={lk.id}
                        type="button"
                        className="sheet-item"
                        onClick={() => onSelectOntology(branchIdOf(peerId))}
                      >
                        <div className="sheet-item-top">
                          <span
                            className={
                              isTension ? "is-tension" : isTaste ? "is-taste" : "sheet-row-meta"
                            }
                          >
                            {formatEnum(lk.type)}
                          </span>
                          <strong>{peerSpec?.name ?? peerId}</strong>
                        </div>
                        <p>{cleanSentence(lk.rationale)}</p>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {tab === "tensions" && (
              <div className="sheet-list">
                {ontologyView.verdicts.length === 0 ? (
                  <p className="sheet-empty">No skill claims tested against this branch yet.</p>
                ) : (
                  ontologyView.verdicts.map((v) => {
                    const isClash = v.status === "contradicts";
                    return (
                      <div key={v.claimId} className="sheet-item">
                        <div className="sheet-item-top">
                          <button
                            type="button"
                            className="sheet-skill-btn"
                            onClick={() => onSelectSkill(v.skillId)}
                          >
                            {v.skillName}
                          </button>
                          <span className={isClash ? "is-tension" : "is-taste"}>
                            {isClash ? "Contradicts" : "Supports"}
                          </span>
                        </div>
                        <p>{cleanSentence(v.statement)}</p>
                        <span className="sheet-row-meta">{cleanSentence(v.rationale)}</span>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === "rules" && (
              <div className="sheet-list">
                {ontologyView.rules.length === 0 ? (
                  <p className="sheet-empty">No deterministic constraint rules attached yet.</p>
                ) : (
                  ontologyView.rules.slice(0, 20).map((rule) => (
                    <div key={rule.id} className="sheet-item">
                      <div className="sheet-item-top">
                        <strong>{formatEnum(rule.dimension)}</strong>
                        <span className={rule.polarity === "forbid" ? "is-tension" : "is-taste"}>
                          {formatEnum(rule.polarity)}
                        </span>
                      </div>
                      <p>{cleanSentence(rule.statement)}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === "history" && (
              <div className="sheet-list">
                {ontologyView.trajectories.length === 0 ? (
                  <p className="sheet-empty">No preference trajectories tagged to this branch yet.</p>
                ) : (
                  ontologyView.trajectories.map((traj) => (
                    <article key={traj.id} className="traj-entry">
                      <p className="traj-quote">{cleanSentence(traj.ownerWords)}</p>
                      <div className="traj-pair">
                        <div className="traj-state">
                          <span className="traj-state-label is-rejected">Before rejected</span>
                          <p>{cleanSentence(traj.beforeSummary)}</p>
                        </div>
                        <div className="traj-state">
                          <span className="traj-state-label is-kept">After kept</span>
                          <p>{cleanSentence(traj.afterSummary)}</p>
                        </div>
                      </div>
                    </article>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}

      {skillView && (
        <div className="sheet-body">
          <div className="sheet-stack">
            <div className="sheet-figures">
              <div>
                <span>Claims</span>
                <strong>{skillView.skill.claims.length}</strong>
              </div>
              <div>
                <span>Aligned</span>
                <strong className="is-taste">
                  {skillView.verdicts.filter((v) => v.status === "supports").length}
                </strong>
              </div>
              <div>
                <span>Clash</span>
                <strong className="is-tension">
                  {skillView.verdicts.filter((v) => v.status === "contradicts").length}
                </strong>
              </div>
            </div>

            <div className="sheet-list">
              {skillView.skill.claims.map((claim) => {
                const verdict = skillView.verdicts.find((v) => v.claimId === claim.id);
                const isClash = verdict?.status === "contradicts";
                return (
                  <button
                    key={claim.id}
                    type="button"
                    className="sheet-item"
                    onClick={() => onSelectOntology(branchIdOf(claim.ontologyNodeId))}
                  >
                    <div className="sheet-item-top">
                      <span className="sheet-row-meta">{formatEnum(claim.polarity)}</span>
                      <span className={isClash ? "is-tension" : "is-taste"}>
                        {verdict ? (isClash ? "Contradicts" : "Supports") : "Untouched"}
                      </span>
                    </div>
                    <p>{cleanSentence(claim.statement)}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
