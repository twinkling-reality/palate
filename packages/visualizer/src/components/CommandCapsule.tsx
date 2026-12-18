import React, { useMemo, useState } from "react";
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
  inputRef: React.RefObject<HTMLInputElement | null>;
  onTopologyChange: (next: ContinuumTopology) => void;
  onToggleHistory: () => void;
  onQueryChange: (next: string) => void;
  onSubmitQuery: () => void;
  onSelectSource: (sourceId: string) => void;
  onSelectOntology: (nodeId: string) => void;
  onSelectSkill: (skillId: string) => void;
  onStepSource: (delta: -1 | 1) => void;
  onResetView: () => void;
}

export const CommandCapsule: React.FC<CommandCapsuleProps> = ({
  model,
  topology,
  focusedSourceId,
  historyOpen,
  query,
  inputRef,
  onTopologyChange,
  onToggleHistory,
  onQueryChange,
  onSubmitQuery,
  onSelectSource,
  onSelectOntology,
  onSelectSkill,
  onStepSource,
  onResetView
}) => {
  const [focused, setFocused] = useState(false);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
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
  }, [model, query]);

  const showPopover = focused && (query.trim().length > 0 || !focusedSourceId);

  return (
    <div className="dock-wrap">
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
            onSubmitQuery();
            setFocused(false);
            inputRef.current?.blur();
          }}
        >
          <input
            ref={inputRef}
            type="text"
            className="dock-input"
            value={query}
            placeholder="Search systems, dimensions, or A + B"
            aria-label="Search systems, dimensions, or combine"
            onFocus={() => setFocused(true)}
            onBlur={() => window.setTimeout(() => setFocused(false), 120)}
            onChange={(e) => onQueryChange(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="dock-clear"
              onClick={() => onQueryChange("")}
              aria-label="Clear search"
            >
              x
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
