import React, { useEffect, useMemo, useState } from "react";
import {
  sectorTag,
  shortSourceName,
  type RealGraphModel
} from "../graph/realStore.js";
import type { ContinuumTopology } from "../graph/manifoldLayout.js";

export interface CommandCapsuleProps {
  model: RealGraphModel;
  topology: ContinuumTopology;
  focusedSourceId: string | null;
  historyOpen: boolean;
  query: string;
  dissectingUrl?: boolean;
  dissectError?: string | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onTopologyChange: (next: ContinuumTopology) => void;
  onToggleHistory: () => void;
  onQueryChange: (next: string) => void;
  onSubmitQuery: () => void;
  onDissectUrl?: (url: string) => void;
  onSelectSource: (sourceId: string) => void;
  onSelectOntology: (nodeId: string) => void;
  onSelectSkill: (skillId: string) => void;
  onStepSource: (delta: -1 | 1) => void;
  onResetView: () => void;
}

export function isDissectableUrlInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" && parsed.hostname.includes(".")) return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export const CommandCapsule: React.FC<CommandCapsuleProps> = ({
  model,
  topology,
  focusedSourceId,
  historyOpen,
  query,
  dissectingUrl = false,
  dissectError = null,
  inputRef,
  onTopologyChange,
  onToggleHistory,
  onQueryChange,
  onSubmitQuery,
  onDissectUrl,
  onSelectSource,
  onSelectOntology,
  onSelectSkill,
  onStepSource,
  onResetView
}) => {
  const [focused, setFocused] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 640 : false
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 640px)");
    const update = () => setIsCompactViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const urlDetected = useMemo(() => isDissectableUrlInput(query), [query]);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || urlDetected) {
      return {
        sources: model.irs.slice(0, 6),
        ontology: model.ontologyNodes.filter((n) => n.depth === 1).slice(0, 5),
        skills: model.skills.slice(0, 3)
      };
    }
    const sources = model.irs
      .filter((ir) => (model.searchIndex.sources.get(ir.source.id) ?? "").includes(q))
      .slice(0, 5);
    const ontology = model.ontologyNodes
      .filter((n) => n.depth === 1 && (model.searchIndex.ontology.get(n.id) ?? "").includes(q))
      .slice(0, 5);
    const skills = model.skills
      .filter((s) => (model.searchIndex.skills.get(s.sourceId) ?? "").includes(q))
      .slice(0, 3);
    return { sources, ontology, skills };
  }, [model, query, urlDetected]);

  const showPopover = focused && !urlDetected && (query.trim().length > 0 || !focusedSourceId);

  return (
    <div className="dock-wrap">
      {dissectError && (
        <div className="dock-notice" role="status">
          {dissectError}
        </div>
      )}

      {showPopover && (
        <div className="dock-popover" onMouseDown={(e) => e.preventDefault()}>
          {suggestions.sources.length > 0 && (
            <div className="pop-section">
              <span className="pop-label">Systems</span>
              <div className="pop-grid">
                {suggestions.sources.map((ir) => (
                  <button
                    key={ir.source.id}
                    type="button"
                    className="pop-row"
                    onClick={() => {
                      onSelectSource(ir.source.id);
                      onQueryChange("");
                      setFocused(false);
                      inputRef.current?.blur();
                    }}
                  >
                    <i style={{ backgroundColor: ir.visual.palette.accent.hex }} />
                    <span className="pop-name">{shortSourceName(ir)}</span>
                    <span className="pop-sector">{sectorTag(ir)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {suggestions.ontology.length > 0 && (
            <div className="pop-section">
              <span className="pop-label">Ontology</span>
              <div className="pop-inline">
                {suggestions.ontology.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    className="pop-tag"
                    onClick={() => {
                      onSelectOntology(node.id);
                      onQueryChange("");
                      setFocused(false);
                      inputRef.current?.blur();
                    }}
                  >
                    {node.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {suggestions.skills.length > 0 && (
            <div className="pop-section">
              <span className="pop-label">Standards</span>
              <div className="pop-inline">
                {suggestions.skills.map((sk) => (
                  <button
                    key={sk.sourceId}
                    type="button"
                    className="pop-tag"
                    onClick={() => {
                      onSelectSkill(sk.sourceId);
                      onQueryChange("");
                      setFocused(false);
                      inputRef.current?.blur();
                    }}
                  >
                    {sk.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="dock-bar">
        {!focusedSourceId ? (
          <div className="dock-modes" role="group" aria-label="Spatial projection">
            {(
              [
                { id: "cloud", label: "Cloud" },
                { id: "mosaic", label: "Mosaic" },
                { id: "ontology", label: "Ontology" }
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                className={`dock-mode-btn ${topology === m.id ? "is-glaze" : ""}`}
                onClick={() => onTopologyChange(m.id)}
              >
                {m.label}
              </button>
            ))}
            <button
              type="button"
              className={`dock-mode-btn ${historyOpen ? "is-open" : ""}`}
              onClick={onToggleHistory}
            >
              History
            </button>
          </div>
        ) : (
          <div className="dock-steppers" role="group" aria-label="Step systems">
            <button
              type="button"
              className="dock-step-btn"
              onClick={() => onStepSource(-1)}
            >
              Prev
            </button>
            <button
              type="button"
              className="dock-step-btn"
              onClick={() => onStepSource(1)}
            >
              Next
            </button>
          </div>
        )}

        <form
          className="dock-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (urlDetected && onDissectUrl) {
              onDissectUrl(query.trim());
            } else {
              onSubmitQuery();
            }
            setFocused(false);
            inputRef.current?.blur();
          }}
        >
          <input
            ref={inputRef}
            type="text"
            className="dock-input"
            value={query}
            placeholder={
              isCompactViewport ? "Search" : "Search systems, paste URL, or A + B"
            }
            aria-label="Search systems, paste URL to dissect, or combine"
            onFocus={() => setFocused(true)}
            onBlur={() => window.setTimeout(() => setFocused(false), 120)}
            onChange={(e) => onQueryChange(e.target.value)}
          />
          {urlDetected && onDissectUrl && (
            <button
              type="button"
              className="dock-dissect-btn"
              disabled={dissectingUrl}
              onClick={() => onDissectUrl(query.trim())}
            >
              {dissectingUrl ? "Dissecting" : "Dissect"}
            </button>
          )}
          {query && !urlDetected && (
            <button
              type="button"
              className="dock-clear"
              onClick={() => onQueryChange("")}
              aria-label="Clear search"
            >
              Clear
            </button>
          )}
        </form>

        <button type="button" className="dock-reset" onClick={onResetView}>
          Reset
        </button>
      </div>
    </div>
  );
};
