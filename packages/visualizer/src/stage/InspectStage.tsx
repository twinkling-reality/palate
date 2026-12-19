import React, { useMemo, useState } from "react";
import type { DesignIR, DimensionName } from "@palate/ir";
import { composeIR, computeApcaLc, type SolveMode } from "@palate/solver";
import {
  cleanOrigin,
  formatEnum,
  sectorTag,
  shortSourceName,
  type RealGraphModel
} from "../graph/realStore.js";
import { derivePerceptualReadout } from "../graph/livingInstrument.js";
import {
  EMBEDDABLE_SOURCE_IDS,
  getNearestNeighbors,
  type ManifoldSceneData
} from "../graph/manifoldLayout.js";

export interface InspectStageProps {
  model: RealGraphModel;
  scene: ManifoldSceneData;
  sourceId: string;
  exploded: boolean;
  mixSourceIds: string[];
  mixModeOpen: boolean;
  hasDrawer: boolean;
  activeSocketOntologyId: string | null;
  onSetExploded: (next: boolean) => void;
  onHoverOntology: (nodeId: string | null) => void;
  onInspectOntology: (nodeId: string) => void;
  onSelectSource: (sourceId: string) => void;
  onToggleSourceStanding?: (ir: DesignIR) => void;
  onToggleMixSource: (sourceId: string) => void;
  onClearMix: () => void;
  onReturnToManifold: () => void;
}

function fontStack(name: string, fallbacks: string[]): string {
  return `"${name}", ${fallbacks.join(", ")}`;
}

function cubicPath(curve: [number, number, number, number], w: number, h: number, pad: number): string {
  const [x1, y1, x2, y2] = curve;
  const sx = (v: number) => pad + v * (w - pad * 2);
  const sy = (v: number) => h - pad - v * (h - pad * 2);
  return `M ${sx(0)} ${sy(0)} C ${sx(x1)} ${sy(y1)}, ${sx(x2)} ${sy(y2)}, ${sx(1)} ${sy(1)}`;
}

function safeContrastColor(bgHex: string, preferredHex: string, isDark: boolean): string {
  const lc = Math.abs(computeApcaLc(preferredHex, bgHex));
  if (lc >= 45) return preferredHex;
  return isDark ? "#F5F5F2" : "#050505";
}

/**
 * Selects the honest hero surface canvas for non-embeddable real systems so each specimen plate
 * renders in that system's actual measured visual world (e.g., Supermemory's blueprint cobalt hero,
 * Genesis AI's soft matte studio surface, Linear's deep obsidian, etc.).
 */
function resolveHeroSurface(ir: DesignIR): {
  canvasHex: string;
  inkHex: string;
  mutedHex: string;
  ruleHex: string;
  primaryBg: string;
  primaryInk: string;
  secondaryBg: string;
  secondaryInk: string;
  isDarkCanvas: boolean;
} {
  const pal = ir.visual.palette;
  if (ir.source.id === "src:supermemory") {
    return {
      canvasHex: pal.accent.hex, // Measured Supermemory blueprint cobalt (#0562EF)
      inkHex: "#FFFFFF",
      mutedHex: "rgba(255, 255, 255, 0.72)",
      ruleHex: "rgba(255, 255, 255, 0.18)",
      primaryBg: "#FFFFFF",
      primaryInk: pal.accent.hex,
      secondaryBg: "rgba(255, 255, 255, 0.1)",
      secondaryInk: "#FFFFFF",
      isDarkCanvas: true
    };
  }
  if (ir.source.id === "src:genesis-ai") {
    return {
      canvasHex: pal.surface.hex, // Measured Genesis AI studio light stone (#F6F6F4)
      inkHex: pal.ink.hex,
      mutedHex: "rgba(17, 21, 22, 0.58)",
      ruleHex: "rgba(17, 21, 22, 0.12)",
      primaryBg: pal.ink.hex,
      primaryInk: "#FFFFFF",
      secondaryBg: "rgba(17, 21, 22, 0.06)",
      secondaryInk: pal.ink.hex,
      isDarkCanvas: false
    };
  }
  const groundIsDark = (pal.ground.oklch?.[0] ?? 0.5) < 0.52;
  const inkHex = safeContrastColor(pal.ground.hex, pal.ink.hex, groundIsDark);
  const accentIsDark = (pal.accent.oklch?.[0] ?? 0.45) < 0.56;
  const surfaceIsDark = (pal.surface.oklch?.[0] ?? 0.5) < 0.52;
  return {
    canvasHex: pal.ground.hex,
    inkHex,
    mutedHex: groundIsDark ? "rgba(245, 245, 242, 0.68)" : "rgba(5, 5, 5, 0.64)",
    ruleHex: groundIsDark ? "rgba(255, 255, 255, 0.12)" : "rgba(5, 5, 5, 0.1)",
    primaryBg: pal.accent.hex,
    primaryInk: safeContrastColor(pal.accent.hex, pal.ground.hex, accentIsDark),
    secondaryBg: pal.surface.hex,
    secondaryInk: safeContrastColor(pal.surface.hex, inkHex, surfaceIsDark),
    isDarkCanvas: groundIsDark
  };
}

export const InspectStage: React.FC<InspectStageProps> = ({
  model,
  scene,
  sourceId,
  exploded,
  mixSourceIds,
  mixModeOpen,
  hasDrawer,
  activeSocketOntologyId,
  onSetExploded,
  onHoverOntology,
  onInspectOntology,
  onSelectSource,
  onToggleSourceStanding,
  onToggleMixSource,
  onClearMix,
  onReturnToManifold
}) => {
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [motionTick, setMotionTick] = useState(0);
  const [hoveredLayerId, setHoveredLayerId] = useState<string | null>(null);
  const [solveMode, setSolveMode] = useState<SolveMode>("reconcile");
  const [controlState, setControlState] = useState<"rest" | "hover" | "active">("rest");

  const activeIR: DesignIR | undefined = model.irMap.get(sourceId) ?? model.irs[0];

  const mixReport = useMemo(() => {
    if (!mixModeOpen || mixSourceIds.length < 2) return null;
    const primary = mixSourceIds[0]!;
    const secondary = mixSourceIds[1]!;
    const tertiary = mixSourceIds[2] ?? secondary;
    const picks: Record<DimensionName, string> = {
      visual: primary,
      typography: secondary,
      layout: primary,
      components: primary,
      motion: tertiary,
      voice: secondary
    };
    return composeIR(
      {
        id: "ir:live-manifold-mix",
        name: "Synthesized Recipe",
        picks,
        layerPicks: {
          information: secondary,
          behaviour: primary
        }
      },
      model.irMap,
      { mode: solveMode, allowRecordOnly: true }
    );
  }, [mixModeOpen, mixSourceIds, model.irMap, solveMode]);

  const displayIR = mixReport ? mixReport.resolvedIR : activeIR;
  if (!displayIR) return null;

  const pal = displayIR.visual.palette;
  const hero = resolveHeroSurface(displayIR);
  const inkLc = Math.round(Math.abs(computeApcaLc(pal.ink.hex, pal.ground.hex)));

  const sansStack = fontStack(displayIR.typography.families.sans.name, displayIR.typography.families.sans.fallbacks);
  const serifStack = displayIR.typography.families.serif
    ? fontStack(displayIR.typography.families.serif.name, ["Newsreader", "EB Garamond", ...displayIR.typography.families.serif.fallbacks])
    : sansStack;
  const monoStack = fontStack(displayIR.typography.families.mono.name, displayIR.typography.families.mono.fallbacks);
  const displayStack = displayIR.typography.families.display
    ? fontStack(displayIR.typography.families.display.name, displayIR.typography.families.display.fallbacks)
    : displayIR.typography.families.serif
      ? serifStack
      : sansStack;

  const isEmbeddable = !mixReport && Boolean(displayIR.source.url) && EMBEDDABLE_SOURCE_IDS.has(displayIR.source.id);
  const neighbors = useMemo(() => getNearestNeighbors(scene, sourceId, 3), [scene, sourceId]);

  const sourceVerdicts = useMemo(() => {
    if (mixReport) return [];
    return model.connections.touchedClaims.filter(
      (v) =>
        v.supportingSources.includes(displayIR.source.id) ||
        v.contradictingSources.includes(displayIR.source.id)
    );
  }, [mixReport, model.connections.touchedClaims, displayIR.source.id]);

  const agreements = sourceVerdicts.filter((v) => v.supportingSources.includes(displayIR.source.id));
  const contradictions = sourceVerdicts.filter((v) => v.contradictingSources.includes(displayIR.source.id));

  const firstBezierEntry = Object.entries(displayIR.motion.curves).find(([, c]) => c.kind === "cubic_bezier");
  const primaryCurve: [number, number, number, number] =
    firstBezierEntry && firstBezierEntry[1].kind === "cubic_bezier"
      ? firstBezierEntry[1].value
      : [0.22, 1, 0.36, 1];
  const baseMs = displayIR.motion.durationsMs.control ?? 200;

  const radiiByRole = displayIR.visual.surfaceTreatment.radiiByRole;
  const controlRadius =
    radiiByRole.button ?? radiiByRole.control ?? Object.values(radiiByRole)[0] ?? 6;
  const controlRadiusCss = controlRadius >= 999 ? "999px" : `${Math.min(20, controlRadius)}px`;

  const swatches = [
    { role: "Ground", hex: pal.ground.hex },
    { role: "Surface", hex: pal.surface.hex },
    { role: "Hairline", hex: pal.hairline.hex },
    { role: "Ink", hex: pal.ink.hex },
    { role: "Accent", hex: pal.accent.hex }
  ];

  const handleCopyHex = (hex: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(hex).catch(() => {});
    setCopiedHex(hex);
    window.setTimeout(() => setCopiedHex((cur) => (cur === hex ? null : cur)), 1100);
  };

  const mireyeLayers = [
    {
      num: "01",
      id: "look",
      title: "Look",
      summary: `${formatEnum(displayIR.visual.polarity)} ground, ${inkLc} Lc, ${displayIR.typography.families.sans.name}`
    },
    {
      num: "02",
      id: "layout",
      title: "Layout",
      summary: `${formatEnum(displayIR.layout.topology)}, ${displayIR.layout.grid.columns} columns, ${displayIR.layout.grid.maxContentWidthPx}px`
    },
    {
      num: "03",
      id: "words",
      title: "Words",
      summary: `${formatEnum(displayIR.voice.register)}, ${formatEnum(displayIR.voice.casingBySlot.heading)}`
    },
    {
      num: "04",
      id: "motion",
      title: "Motion",
      summary: `${baseMs} ms, cubic-bezier(${primaryCurve.join(", ")})`
    },
    {
      num: "05",
      id: "behaviour",
      title: "Behaviour",
      summary: `${formatEnum(displayIR.visual.surfaceTreatment.elevationModel)}, ${controlRadiusCss} radius`
    },
    {
      num: "06",
      id: "quality",
      title: "Quality",
      summary:
        contradictions.length > 0
          ? `${agreements.length} aligned, ${contradictions.length} clash`
          : `${agreements.length} aligned across standards`
    }
  ];

  const isMixed = mixSourceIds.includes(sourceId);
  const perceptual = derivePerceptualReadout(displayIR);

  return (
    <div
      className={`focus-stage ${hasDrawer ? "has-drawer" : ""}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onReturnToManifold();
      }}
    >
      {/* Pure Unboxed Editorial Header (Glaze + Anatomy discipline: zero pill boxes around every link) */}
      <header className="focus-header">
        <button type="button" className="focus-back" onClick={onReturnToManifold}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M10.5 3.5L6 8l4.5 4.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Back</span>
        </button>

        <div className="focus-identity">
          <h1 className="focus-title">
            {mixReport
              ? mixSourceIds.map((id) => shortSourceName(model.irMap.get(id)!)).join(" + ")
              : shortSourceName(displayIR)}
          </h1>
          <span className="focus-sector">
            {mixReport ? "Synthesized" : sectorTag(displayIR)}
          </span>
        </div>

        <nav className="focus-nav" aria-label="Specimen views">
          <button
            type="button"
            className={`focus-nav-item ${!exploded && !mixModeOpen ? "is-active" : ""}`}
            onClick={() => {
              onSetExploded(false);
              if (mixModeOpen) onClearMix();
            }}
          >
            Site
          </button>
          <button
            type="button"
            className={`focus-nav-item ${exploded && !mixModeOpen ? "is-active" : ""}`}
            onClick={() => {
              if (mixModeOpen) onClearMix();
              onSetExploded(true);
            }}
          >
            Layers
          </button>
          <button
            type="button"
            className={`focus-nav-item ${mixModeOpen || isMixed ? "is-glaze-action" : ""}`}
            onClick={() => {
              if (mixModeOpen) onClearMix();
              else onToggleMixSource(sourceId);
            }}
          >
            {mixModeOpen ? "Done" : isMixed ? "Queued" : "Combine"}
          </button>
          {displayIR.source.url && !mixReport && (
            <a
              className="focus-nav-item"
              href={displayIR.source.url}
              target="_blank"
              rel="noreferrer"
            >
              Visit ↗
            </a>
          )}
        </nav>
      </header>

      {/* Unboxed 3-Zone Editorial Arena: Bare Left Margin | Center Real Subject | Bare Right Margin */}
      <div
        className="focus-arena"
        onClick={(e) => {
          if (e.target === e.currentTarget) onReturnToManifold();
        }}
      >
        {/* LEFT MARGIN: Unboxed Material Notes (Zero card borders, zero corner brackets!) */}
        <aside className="margin-rail margin-left" aria-label="Material specifications">
          <div
            className={`margin-group ${activeSocketOntologyId === "look" || hoveredLayerId === "look" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("look")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => onInspectOntology("look")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectOntology("look");
              }
            }}
          >
            <div className="margin-row-head">
              <span className="margin-label">Color</span>
              <span className="margin-figure">{inkLc} Lc</span>
            </div>
            <div className="pigment-dots">
              {swatches.map((sw) => (
                <button
                  key={sw.role}
                  type="button"
                  className="pigment-dot"
                  style={{ backgroundColor: sw.hex }}
                  title={`${sw.role} ${sw.hex}`}
                  onClick={(e) => handleCopyHex(sw.hex, e)}
                />
              ))}
            </div>
            <span className="margin-note">
              {copiedHex ? `Copied ${copiedHex}` : `${pal.ground.hex.toUpperCase()} / ${pal.accent.hex.toUpperCase()}`}
            </span>
          </div>

          <div
            className={`margin-group ${activeSocketOntologyId === "look.typography" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("look")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => onInspectOntology("look")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectOntology("look");
              }
            }}
          >
            <div className="margin-row-head">
              <span className="margin-label">Type</span>
              <span className="margin-figure">
                {displayIR.typography.roles.display.sizePx}/{displayIR.typography.roles.body.sizePx}
              </span>
            </div>
            <div className="margin-type-sample" style={{ fontFamily: displayStack }}>
              <span className="margin-aa">Aa</span>
              <div className="margin-type-names">
                <span>{displayIR.typography.families.serif?.name ?? displayIR.typography.families.sans.name}</span>
                <span className="margin-note">{displayIR.typography.families.mono.name}</span>
              </div>
            </div>
          </div>

          <div
            className={`margin-group ${activeSocketOntologyId === "behaviour" || hoveredLayerId === "behaviour" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("behaviour")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => onInspectOntology("behaviour")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectOntology("behaviour");
              }
            }}
          >
            <div className="margin-row-head">
              <span className="margin-label">Shape</span>
              <span className="margin-figure">{controlRadiusCss}</span>
            </div>
            <span className="margin-value">
              {formatEnum(displayIR.visual.surfaceTreatment.elevationModel)}
            </span>
            <span className="margin-note">
              {displayIR.visual.surfaceTreatment.gridUnitPx}px grid unit
            </span>
          </div>

          <div
            className={`margin-group ${activeSocketOntologyId === "motion" || hoveredLayerId === "motion" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("motion")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => {
              setMotionTick((t) => t + 1);
              onInspectOntology("motion");
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setMotionTick((t) => t + 1);
                onInspectOntology("motion");
              }
            }}
          >
            <div className="margin-row-head">
              <span className="margin-label">Motion</span>
              <span className="margin-figure">{baseMs} ms</span>
            </div>
            <svg viewBox="0 0 176 42" className="margin-curve-svg" aria-hidden="true">
              <path
                d={cubicPath(primaryCurve, 176, 42, 5)}
                fill="none"
                stroke="#050505"
                strokeWidth="1.35"
              />
            </svg>
            <div className="margin-motion-track">
              <span
                key={motionTick}
                className="margin-motion-dot"
                style={{
                  animationDuration: `${Math.max(380, baseMs * 2.2)}ms`,
                  animationTimingFunction: `cubic-bezier(${primaryCurve.join(",")})`
                }}
              />
            </div>
          </div>
        </aside>

        {/* CENTERPIECE: Real Live Website OR Authentic Anatomy Specimen Plate OR Bare Mireye 3D Layers */}
        <main className="focus-center">
          {mixReport ? (
            <section
              className="specimen-plate"
              style={{
                backgroundColor: hero.canvasHex,
                color: hero.inkHex,
                fontFamily: sansStack
              }}
            >
              <div className="plate-head" style={{ borderColor: hero.ruleHex }}>
                <div className="mix-source-row">
                  {mixSourceIds.map((id) => {
                    const src = model.irMap.get(id);
                    if (!src) return null;
                    return (
                      <button
                        key={id}
                        type="button"
                        className="mix-tag"
                        style={{ color: hero.inkHex, borderColor: hero.ruleHex }}
                        onClick={() => onToggleMixSource(id)}
                      >
                        <i style={{ backgroundColor: src.visual.palette.accent.hex }} />
                        <span>{shortSourceName(src)}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mix-mode-row">
                  <button
                    type="button"
                    className={`mix-mode-link ${solveMode === "reconcile" ? "is-on" : ""}`}
                    onClick={() => setSolveMode("reconcile")}
                  >
                    Reconcile
                  </button>
                  <button
                    type="button"
                    className={`mix-mode-link ${solveMode === "diagnose" ? "is-on" : ""}`}
                    onClick={() => setSolveMode("diagnose")}
                  >
                    Diagnose
                  </button>
                </div>
              </div>

              <div className="plate-body">
                <h2 className="plate-display" style={{ fontFamily: displayStack }}>
                  Constrained synthesis
                </h2>
                <p className="plate-statement" style={{ color: hero.mutedHex }}>
                  {mixReport.repairs.length > 0
                    ? `${mixReport.repairs.length} solver repairs reconciled contrast, polarity, and radii.`
                    : "Composed tokens satisfied active invariants with zero repairs."}
                </p>

                <div className="plate-control-row">
                  <button
                    type="button"
                    className="plate-btn"
                    style={{
                      backgroundColor: hero.primaryBg,
                      color: hero.primaryInk,
                      borderRadius: controlRadiusCss
                    }}
                  >
                    Primary action
                  </button>
                  <button
                    type="button"
                    className="plate-btn plate-btn-quiet"
                    style={{
                      backgroundColor: hero.secondaryBg,
                      color: hero.secondaryInk,
                      borderColor: hero.ruleHex,
                      borderRadius: controlRadiusCss
                    }}
                  >
                    Secondary
                  </button>
                </div>

                {mixReport.repairs.length > 0 && (
                  <div className="plate-repairs" style={{ borderColor: hero.ruleHex }}>
                    {mixReport.repairs.slice(0, 4).map((rep, idx) => (
                      <div key={idx} className="plate-repair-row">
                        <span style={{ fontFamily: monoStack }}>{rep.target}</span>
                        <span style={{ color: hero.mutedHex }}>{rep.rationale}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : exploded ? (
            /* BARE MIREYE AI × ANATOMY EXPLODED 3D ISOMETRIC STACK (ZERO OUTER BOX!) */
            <section className="mireye-bare-stage" aria-label="Exploded 3D design layers">
              <div className="mireye-iso-field">
                <div className="mireye-iso-stack">
                  {mireyeLayers.map((layer, idx) => {
                    const isLifted = hoveredLayerId === layer.id;
                    const zPx = (mireyeLayers.length - 1 - idx) * 62 + (isLifted ? 18 : 0);
                    return (
                      <button
                        key={layer.id}
                        type="button"
                        className={`mireye-sheet ${isLifted ? "is-lifted" : ""}`}
                        style={{ transform: `translate3d(0, 0, ${zPx}px)` }}
                        onMouseEnter={() => {
                          setHoveredLayerId(layer.id);
                          onHoverOntology(layer.id);
                        }}
                        onMouseLeave={() => {
                          setHoveredLayerId(null);
                          onHoverOntology(null);
                        }}
                        onClick={() => onInspectOntology(layer.id)}
                      >
                        <span className="mireye-drawing">
                          {layer.id === "look" && (
                            <span className="mireye-swatches">
                              {swatches.map((s) => (
                                <i key={s.role} style={{ backgroundColor: s.hex }} />
                              ))}
                            </span>
                          )}
                          {layer.id === "layout" && (
                            <span className="mireye-cols">
                              <i />
                              <i />
                              <i />
                              <i />
                            </span>
                          )}
                          {layer.id === "words" && (
                            <span className="mireye-type-mark" style={{ fontFamily: displayStack }}>
                              Aa
                            </span>
                          )}
                          {layer.id === "motion" && (
                            <svg viewBox="0 0 120 28" className="mireye-svg" aria-hidden="true">
                              <path
                                d={cubicPath(primaryCurve, 120, 28, 4)}
                                fill="none"
                                stroke="#050505"
                                strokeWidth="1.4"
                              />
                            </svg>
                          )}
                          {layer.id === "behaviour" && (
                            <span className="mireye-states">
                              <i />
                              <i className="is-mid" />
                              <i className="is-solid" />
                            </span>
                          )}
                          {layer.id === "quality" && (
                            <span className="mireye-signal">
                              <i className="is-green" />
                              {contradictions.length > 0 && <i className="is-red" />}
                            </span>
                          )}
                        </span>
                        <span className="mireye-lip">
                          <span className="mireye-lip-num">{layer.num}</span>
                          <span className="mireye-lip-name">{layer.title}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mireye-index">
                {mireyeLayers.map((layer) => {
                  const isActive = hoveredLayerId === layer.id;
                  return (
                    <button
                      key={layer.id}
                      type="button"
                      className={`mireye-index-item ${isActive ? "is-active" : ""}`}
                      onMouseEnter={() => {
                        setHoveredLayerId(layer.id);
                        onHoverOntology(layer.id);
                      }}
                      onMouseLeave={() => {
                        setHoveredLayerId(null);
                        onHoverOntology(null);
                      }}
                      onClick={() => onInspectOntology(layer.id)}
                    >
                      <span className="mireye-index-num">{layer.num}</span>
                      <span className="mireye-index-title">{layer.title}</span>
                      <span className="mireye-index-desc">{layer.summary}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : isEmbeddable && displayIR.source.url ? (
            /* NATIVE 1:1 UNTRANSFORMED LIVE WEBSITE IFRAME */
            <div className="live-embed-frame">
              <iframe
                key={displayIR.source.id}
                src={displayIR.source.url}
                title={`${shortSourceName(displayIR)} live site`}
                className="live-embed-iframe"
                sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
                loading="eager"
                referrerPolicy="no-referrer"
              />
            </div>
          ) : (
            /* AUTHENTIC BRAND-TRUE INTERACTIVE SPECIMEN PLATE (FOR XFO-BLOCKED SITES) */
            <section
              className="specimen-plate"
              style={{
                backgroundColor: hero.canvasHex,
                color: hero.inkHex,
                fontFamily: sansStack
              }}
            >
              <div className="plate-head" style={{ borderColor: hero.ruleHex }}>
                <span style={{ fontFamily: monoStack, color: hero.mutedHex }}>
                  {cleanOrigin(displayIR)}
                </span>
                {displayIR.source.url && (
                  <a
                    href={displayIR.source.url}
                    target="_blank"
                    rel="noreferrer"
                    className="plate-open-link"
                    style={{ color: hero.inkHex }}
                  >
                    Open live site ↗
                  </a>
                )}
              </div>

              <div className="plate-main-grid">
                {/* Left Column: True Typographic Hierarchy & Live Interactive States */}
                <div className="plate-typo-col">
                  <div className="plate-display-block">
                    <h2 className="plate-display" style={{ fontFamily: displayStack }}>
                      {shortSourceName(displayIR)}
                    </h2>
                    <p className="plate-statement" style={{ color: hero.mutedHex }}>
                      {displayIR.rules[0]?.statement ??
                        `${displayIR.typography.families.sans.name} over ${formatEnum(displayIR.layout.topology)} cadence.`}
                    </p>
                  </div>

                  {/* Proportional Type Ladder rendered in real measured font families */}
                  <div className="plate-type-ladder">
                    <div className="ladder-row">
                      <span className="ladder-size" style={{ fontFamily: monoStack, color: hero.mutedHex }}>
                        {displayIR.typography.roles.display.sizePx}
                      </span>
                      <span className="ladder-sample" style={{ fontFamily: displayStack, fontSize: "24px" }}>
                        {displayIR.typography.families.serif?.name ?? displayIR.typography.families.sans.name}
                      </span>
                    </div>
                    <div className="ladder-row">
                      <span className="ladder-size" style={{ fontFamily: monoStack, color: hero.mutedHex }}>
                        {displayIR.typography.roles.body.sizePx}
                      </span>
                      <span className="ladder-sample" style={{ fontFamily: sansStack, fontSize: "15px" }}>
                        {displayIR.typography.families.sans.name}
                      </span>
                    </div>
                    <div className="ladder-row">
                      <span className="ladder-size" style={{ fontFamily: monoStack, color: hero.mutedHex }}>
                        {displayIR.typography.roles.mono.sizePx}
                      </span>
                      <span className="ladder-sample" style={{ fontFamily: monoStack, fontSize: "12.5px" }}>
                        {displayIR.typography.families.mono.name}
                      </span>
                    </div>
                  </div>

                  {/* Live Interactive Component States (Rest / Hover / Active) */}
                  <div className="plate-control-block">
                    <div className="plate-state-tabs" style={{ color: hero.mutedHex }}>
                      {(["rest", "hover", "active"] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={`plate-state-tab ${controlState === st ? "is-on" : ""}`}
                          style={{ color: controlState === st ? hero.inkHex : hero.mutedHex }}
                          onClick={() => setControlState(st)}
                        >
                          {formatEnum(st)}
                        </button>
                      ))}
                    </div>
                    <div className="plate-control-row">
                      <button
                        type="button"
                        className="plate-btn"
                        style={{
                          backgroundColor: hero.primaryBg,
                          color: hero.primaryInk,
                          borderRadius: controlRadiusCss,
                          opacity: controlState === "hover" ? 0.88 : 1,
                          transform: controlState === "active" ? "scale(0.97)" : "scale(1)",
                          transitionDuration: `${baseMs}ms`,
                          transitionTimingFunction: `cubic-bezier(${primaryCurve.join(",")})`
                        }}
                        onClick={() =>
                          setControlState((s) => (s === "rest" ? "hover" : s === "hover" ? "active" : "rest"))
                        }
                      >
                        Primary
                      </button>
                      <button
                        type="button"
                        className="plate-btn plate-btn-quiet"
                        style={{
                          backgroundColor: hero.secondaryBg,
                          color: hero.secondaryInk,
                          borderColor: hero.ruleHex,
                          borderRadius: controlRadiusCss,
                          transform: controlState === "active" ? "scale(0.97)" : "scale(1)",
                          transitionDuration: `${baseMs}ms`,
                          transitionTimingFunction: `cubic-bezier(${primaryCurve.join(",")})`
                        }}
                        onClick={() =>
                          setControlState((s) => (s === "rest" ? "hover" : s === "hover" ? "active" : "rest"))
                        }
                      >
                        Secondary
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Column: Interactive Josef Albers Nested Color-Interaction Study */}
                <div className="plate-albers-col">
                  <div
                    className="albers-study"
                    style={{ backgroundColor: pal.surface.hex, borderColor: hero.ruleHex }}
                    title="Measured color interaction (click any plane to copy hex)"
                    onClick={(e) => handleCopyHex(pal.surface.hex, e)}
                  >
                    <div
                      className="albers-mid"
                      style={{ backgroundColor: pal.elevated.hex }}
                      onClick={(e) => handleCopyHex(pal.elevated.hex, e)}
                    >
                      <div
                        className="albers-ink"
                        style={{ backgroundColor: pal.ink.hex }}
                        onClick={(e) => handleCopyHex(pal.ink.hex, e)}
                      >
                        <div
                          className="albers-core"
                          style={{ backgroundColor: pal.accent.hex }}
                          onClick={(e) => handleCopyHex(pal.accent.hex, e)}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Measured Spacing Rhythm */}
                  <div className="plate-rhythm">
                    {displayIR.layout.spacingScalePx.slice(0, 7).map((sp, i) => (
                      <div key={i} className="rhythm-bar-col">
                        <span
                          className="rhythm-bar"
                          style={{
                            height: `${Math.max(6, Math.min(44, sp * 0.85))}px`,
                            backgroundColor: i === 2 ? hero.primaryBg : hero.inkHex,
                            opacity: i === 2 ? 0.95 : 0.28
                          }}
                        />
                        <span style={{ fontFamily: monoStack, color: hero.mutedHex }}>{sp}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}
        </main>

        {/* RIGHT MARGIN: Unboxed Structure, Voice, Alignment & Closest Systems */}
        <aside className="margin-rail margin-right" aria-label="System and ontology notes">
          <div
            className={`margin-group ${activeSocketOntologyId === "words" || hoveredLayerId === "words" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("words")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => onInspectOntology("words")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectOntology("words");
              }
            }}
          >
            <span className="margin-label">Voice</span>
            <span className="margin-value">{formatEnum(displayIR.voice.register)}</span>
            <span className="margin-note">
              {formatEnum(displayIR.voice.casingBySlot.heading)} headings
            </span>
          </div>

          <div
            className={`margin-group ${activeSocketOntologyId === "layout" || hoveredLayerId === "layout" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("layout")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => onInspectOntology("layout")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectOntology("layout");
              }
            }}
          >
            <div className="margin-row-head">
              <span className="margin-label">Structure</span>
              <span className="margin-figure">{displayIR.layout.grid.maxContentWidthPx}px</span>
            </div>
            <span className="margin-value">{formatEnum(displayIR.layout.topology)}</span>
            <span className="margin-note">{displayIR.layout.grid.columns} columns</span>
          </div>

          <div
            className={`margin-group ${activeSocketOntologyId === "quality" || hoveredLayerId === "quality" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("quality")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => onInspectOntology("quality")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectOntology("quality");
              }
            }}
          >
            <div className="margin-row-head">
              <span className="margin-label">Standards</span>
              {!mixReport && (
                model.isLocalWritable && onToggleSourceStanding ? (
                  <button
                    type="button"
                    className="sheet-inline-action"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSourceStanding(displayIR);
                    }}
                  >
                    {displayIR.source.standing === "taste" ? "Taste" : "Record only"}
                  </button>
                ) : (
                  <span className="margin-figure">
                    {displayIR.source.standing === "taste" ? "Taste" : "Record only"}
                  </span>
                )
              )}
            </div>
            <div className="margin-verdict-line">
              <span className="is-taste">{agreements.length} aligned</span>
              {contradictions.length > 0 && (
                <span className="is-tension">{contradictions.length} clash</span>
              )}
            </div>
            <span className="margin-note">
              {displayIR.rules.length} active {displayIR.rules.length === 1 ? "rule" : "rules"}
            </span>
          </div>

          <div
            className={`margin-group ${activeSocketOntologyId === "layout" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("layout")}
            onMouseLeave={() => onHoverOntology(null)}
            onClick={() => onInspectOntology("layout")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspectOntology("layout");
              }
            }}
          >
            <div className="margin-row-head">
              <span className="margin-label">Perceptual field</span>
              <span className="margin-figure">
                {perceptual.isMeasured ? "measured" : "inferred"}
              </span>
            </div>
            <div className="perceptual-grid">
              <div className="perceptual-cell">
                <span className="perceptual-key">Whitespace</span>
                <span className="perceptual-val">{perceptual.whitespacePct}%</span>
              </div>
              <div className="perceptual-cell">
                <span className="perceptual-key">Rails</span>
                <span className="perceptual-val">{perceptual.railsLabel}</span>
              </div>
              <div className="perceptual-cell">
                <span className="perceptual-key">Focal</span>
                <span className="perceptual-val">{perceptual.focalRatioLabel}</span>
              </div>
              <div className="perceptual-cell">
                <span className="perceptual-key">Settle</span>
                <span className="perceptual-val">{perceptual.settleMsLabel}</span>
              </div>
            </div>
          </div>

          <div
            className={`margin-group margin-neighbors ${activeSocketOntologyId === "combinations" ? "is-active" : ""}`}
            onMouseEnter={() => onHoverOntology("combinations")}
            onMouseLeave={() => onHoverOntology(null)}
          >
            <span className="margin-label">Nearest</span>
            <div className="neighbor-links">
              {neighbors.map((nb) => (
                <button
                  key={nb.sourceId}
                  type="button"
                  className="neighbor-link"
                  onClick={() => onSelectSource(nb.sourceId)}
                >
                  <i style={{ backgroundColor: nb.accentHex }} />
                  <span className="neighbor-link-name">{nb.name}</span>
                  <span className="neighbor-link-pct">{nb.similarityPct}%</span>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
