import React, { useMemo, useState } from "react";
import {
  CRAFT_VOCABULARY_MAP,
  ONTOLOGY_NODE_MAP,
  resolveTrajectoryMedium,
  type DesignIR,
  type PreferenceTrajectory
} from "@palate/ir";
import {
  CALIBRATION_PAIRS,
  type CalibrationPairSpec,
  type CalibrationSpecimenId
} from "../data/calibrationPairs.js";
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
  | { kind: "craft"; conceptId?: string };

export interface InspectDrawerProps {
  model: RealGraphModel;
  selection: DrawerSelection;
  onSelectOntology: (nodeId: string) => void;
  onSelectSource: (sourceId: string) => void;
  onSelectSkill: (skillId: string) => void;
  onSelectTrajectories: (trajectoryId?: string) => void;
  onSelectCalibrate: () => void;
  onSelectCraft: (conceptId?: string) => void;
  onToggleSourceStanding?: (ir: DesignIR) => void;
  onSupersedeTrajectory?: (traj: PreferenceTrajectory) => void;
  onCalibrateSelect?: (
    pair: CalibrationPairSpec,
    keptOption: "A" | "B"
  ) => Promise<{ ok: boolean; activatedChecks?: string[]; error?: string }>;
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

const InlineSpecimen: React.FC<{ specimen: CalibrationSpecimenId }> = ({ specimen }) => {
  switch (specimen) {
    case "surface_hairline":
      return (
        <div className="cal-preview cal-preview-field">
          <div className="cal-mini-sheet cal-sheet-hairline">
            <span>Inspector</span>
            <span className="cal-mini-meta">1px hairline</span>
          </div>
        </div>
      );
    case "surface_heavy_frame":
      return (
        <div className="cal-preview cal-preview-field">
          <div className="cal-mini-sheet cal-sheet-heavy">
            <span>Inspector</span>
            <span className="cal-mini-meta">Heavy bezel</span>
          </div>
        </div>
      );
    case "row_uniform":
      return (
        <div className="cal-preview">
          <div className="cal-mini-bar">
            <span className="cal-mini-pill is-solid is-32">Cloud</span>
            <span className="cal-mini-pill is-32">Mosaic</span>
            <span className="cal-mini-pill is-32">Reset</span>
          </div>
        </div>
      );
    case "row_mismatched":
      return (
        <div className="cal-preview">
          <div className="cal-mini-bar">
            <span className="cal-mini-pill is-solid is-38">Cloud</span>
            <span className="cal-mini-pill is-22">Mosaic</span>
            <span className="cal-mini-pill is-28">Reset</span>
          </div>
        </div>
      );
    case "axis_unified":
      return (
        <div className="cal-preview cal-axis-box">
          <div className="cal-axis-spacer" />
          <div className="cal-axis-bottom">
            <span className="cal-mini-pill is-26">Clear</span>
            <span className="cal-mini-pill is-solid is-26">Done</span>
          </div>
        </div>
      );
    case "axis_scattered":
      return (
        <div className="cal-preview cal-axis-box">
          <div className="cal-axis-top">
            <span className="cal-mini-pill is-22">Close</span>
          </div>
          <div className="cal-axis-bottom">
            <span />
            <span className="cal-mini-pill is-solid is-26">Done</span>
          </div>
        </div>
      );
    case "contrast_crisp":
      return (
        <div className="cal-preview">
          <p className="cal-copy-crisp">Measured surface tokens stay legible.</p>
        </div>
      );
    case "contrast_washed":
      return (
        <div className="cal-preview">
          <p className="cal-copy-washed">Measured surface tokens stay legible.</p>
        </div>
      );
    case "heading_direct":
      return (
        <div className="cal-preview">
          <div className="cal-head-direct">Systems</div>
        </div>
      );
    case "heading_eyebrow":
      return (
        <div className="cal-preview">
          <div className="cal-head-eyebrow-sample">14 SYSTEMS</div>
          <div className="cal-head-direct">Systems</div>
        </div>
      );
    case "copy_plain":
      return (
        <div className="cal-preview">
          <p className="cal-copy-crisp">Checks run offline before review. Local state stays on disk.</p>
        </div>
      );
    case "copy_filler":
      return (
        <div className="cal-preview">
          <p className="cal-copy-crisp">We are delighted to seamlessly unlock verification and leverage workflows.</p>
        </div>
      );
    case "prose_short":
      return (
        <div className="cal-preview">
          <p className="cal-copy-crisp">Ledger writes stay local. Every event hashes the prior entry cleanly.</p>
        </div>
      );
    case "prose_long":
      return (
        <div className="cal-preview">
          <p className="cal-copy-crisp">
            Every single ledger mutation that occurs during your workspace session is synchronously written while chaining digests across all entries.
          </p>
        </div>
      );
    case "timeline_tight":
      return (
        <div className="cal-preview">
          <div className="cal-timeline">
            <span className="cal-clip is-tight-a">2.4s</span>
            <span className="cal-clip is-tight-b">1.9s</span>
            <span className="cal-clip is-tight-c">2.2s</span>
          </div>
        </div>
      );
    case "timeline_stalled":
      return (
        <div className="cal-preview">
          <div className="cal-timeline">
            <span className="cal-clip is-stalled">6.8s hold</span>
            <span className="cal-clip is-flash">0.2s</span>
          </div>
        </div>
      );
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
  onSelectCraft,
  onToggleSourceStanding,
  onSupersedeTrajectory,
  onCalibrateSelect,
  onExportDistill,
  onClose
}) => {
  const [tab, setTab] = useState<DrawerTab>("overview");
  const [mediumFilter, setMediumFilter] = useState<MediumFilterValue>("all");
  const [calIndex, setCalIndex] = useState(0);
  const [calSaving, setCalSaving] = useState(false);
  const [calCompletedCount, setCalCompletedCount] = useState(0);
  const [calStatus, setCalStatus] = useState<string | null>(null);
  const [distillSaving, setDistillSaving] = useState(false);
  const [distillStatus, setDistillStatus] = useState<string | null>(null);
  const [showAllAxioms, setShowAllAxioms] = useState(false);

  const filteredTrajectories = useMemo(
    () => filterTrajectoriesByMedium(model.trajectories, mediumFilter),
    [model.trajectories, mediumFilter]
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
    selection?.kind === "craft";

  if (!selection || (!ontologyView && !skillView && !isHistoryMode)) return null;

  const title = ontologyView
    ? ontologyView.spec.name
    : skillView
      ? skillView.skill.name
      : selection.kind === "craft"
        ? "Craft"
        : selection.kind === "calibrate"
          ? "Calibrate"
          : "Trajectories";

  const subtitle = ontologyView?.subtitle
    ? ontologyView.subtitle
    : skillView
      ? skillView.skill.license.spdx
      : null;

  const currentPair = CALIBRATION_PAIRS[calIndex] ?? null;

  const handleChooseCalibration = async (keptOption: "A" | "B") => {
    if (!currentPair || !onCalibrateSelect || calSaving) return;
    setCalSaving(true);
    setCalStatus(null);
    const res = await onCalibrateSelect(currentPair, keptOption);
    setCalSaving(false);
    if (res.ok) {
      const checksText =
        res.activatedChecks && res.activatedChecks.length > 0
          ? `Active checks: ${res.activatedChecks.join(", ")}`
          : "Saved trajectory to local ledger";
      setCalStatus(checksText);
      setCalCompletedCount((c) => Math.min(CALIBRATION_PAIRS.length, c + 1));
      setCalIndex((idx) => (idx + 1 < CALIBRATION_PAIRS.length ? idx + 1 : CALIBRATION_PAIRS.length));
    } else {
      setCalStatus(res.error ?? "Calibration save failed.");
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
                          ? "Ready for LoRA DPO tuning"
                          : "Retrieval and checks active at $0")}
                    </span>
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
                </section>

                {model.axioms.length > 0 && (
                  <section className="axiom-section" aria-label="Synthesized Owner Taste Axioms">
                    <div className="distill-head">
                      <span className="sheet-group-title">Owner taste axioms</span>
                      <div className="cal-nav">
                        <span className="distill-count">inferred</span>
                        {model.axioms.length > 3 && (
                          <button
                            type="button"
                            className="sheet-inline-action"
                            onClick={() => setShowAllAxioms((v) => !v)}
                          >
                            {showAllAxioms ? "Fewer" : `All ${model.axioms.length}`}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="axiom-list">
                      {(showAllAxioms ? model.axioms : model.axioms.slice(0, 3)).map((ax) => (
                        <div key={ax.id} className="axiom-row">
                          <div className="axiom-row-head">
                            <span className="axiom-title">{ax.title}</span>
                            <span className="axiom-meta">{ax.supportCount} edits</span>
                          </div>
                          <p className="axiom-stmt">{cleanSentence(ax.statement)}</p>
                        </div>
                      ))}
                    </div>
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
                    return (
                      <article key={traj.id} className="traj-entry">
                        <div className="traj-head">
                          <div className="traj-head-left">
                            <span>{formatEnum(traj.context.surface)}</span>
                            <span className="traj-medium">{mediumLabel(trajMedium)}</span>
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
                {currentPair ? (
                  <>
                    <div className="cal-top">
                      <span className="distill-count">
                        Pair {calIndex + 1} of {CALIBRATION_PAIRS.length}
                      </span>
                      <div className="cal-nav">
                        <button
                          type="button"
                          className="sheet-inline-action"
                          disabled={calIndex === 0}
                          onClick={() => setCalIndex((i) => Math.max(0, i - 1))}
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          className="sheet-inline-action"
                          onClick={() =>
                            setCalIndex((i) =>
                              i + 1 < CALIBRATION_PAIRS.length ? i + 1 : 0
                            )
                          }
                        >
                          Skip
                        </button>
                      </div>
                    </div>

                    <div className="cal-question">
                      <h3 className="cal-pair-title">{currentPair.title}</h3>
                      <p className="cal-pair-prompt">{currentPair.prompt}</p>
                    </div>

                    <div className="cal-option">
                      <div className="cal-option-head">
                        <span className="cal-option-name">{currentPair.optionA.label}</span>
                        <button
                          type="button"
                          className="cal-keep-btn"
                          disabled={calSaving}
                          onClick={() => handleChooseCalibration("A")}
                        >
                          Keep A
                        </button>
                      </div>
                      <InlineSpecimen specimen={currentPair.optionA.specimen} />
                      <span className="sheet-row-meta">{currentPair.optionA.caption}</span>
                    </div>

                    <div className="cal-option">
                      <div className="cal-option-head">
                        <span className="cal-option-name">{currentPair.optionB.label}</span>
                        <button
                          type="button"
                          className="cal-keep-btn"
                          disabled={calSaving}
                          onClick={() => handleChooseCalibration("B")}
                        >
                          Keep B
                        </button>
                      </div>
                      <InlineSpecimen specimen={currentPair.optionB.specimen} />
                      <span className="sheet-row-meta">{currentPair.optionB.caption}</span>
                    </div>

                    {calStatus && <p className="cal-status is-taste">{calStatus}</p>}
                  </>
                ) : (
                  <div className="cal-done">
                    <h3 className="cal-pair-title">Calibration complete</h3>
                    <p className="cal-pair-prompt">
                      Saved {calCompletedCount} preference trajectories into your local store and activated matching deterministic checks.
                    </p>
                    {calStatus && <p className="cal-status is-taste">{calStatus}</p>}
                    <div className="cal-nav">
                      <button
                        type="button"
                        className="sheet-inline-action"
                        onClick={() => {
                          setCalIndex(0);
                          setCalStatus(null);
                        }}
                      >
                        Restart
                      </button>
                      <button
                        type="button"
                        className="cal-keep-btn"
                        onClick={() => onSelectTrajectories()}
                      >
                        View trajectories
                      </button>
                    </div>
                  </div>
                )}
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
