import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  classifyTrajectoryRegime,
  compareTasteRegimes,
  exportToDTCG,
  inferTargetRegimeFromQuery,
  resolveDensityFamily,
  resolvePolarityFamily,
  type DesignIR,
  type MediumKind,
  type TasteRegime
} from "@palate/ir";
import type { OwnerTasteAxiom } from "@palate/graph";
import { redactText } from "@palate/dissect";
import type { PalateWorkspaceData, ScopedAcceptanceCheck } from "./workspace.js";

export type ExportRulesFormat = "agents-md" | "cursor-mdc" | "claude-md" | "markdown";

export interface ExportRulesOptions {
  format: ExportRulesFormat;
  regime?: string;
  polarity?: "light" | "dark" | "adaptive";
  densityBand?: string;
  productType?: string;
  medium?: MediumKind;
  outPath?: string;
}

export interface CompiledExportRules {
  format: ExportRulesFormat;
  targetRegime: TasteRegime;
  globalAxioms: OwnerTasteAxiom[];
  regimeAxioms: OwnerTasteAxiom[];
  activeChecks: ScopedAcceptanceCheck[];
  referenceSource: DesignIR | null;
  dtcgHighlights: Record<string, string | number>;
  content: string;
  outPath: string | null;
}

function parseRegimeKey(raw: string): TasteRegime {
  const parts = raw.split("|").map((p) => p.trim().toLowerCase());
  const medium: MediumKind =
    parts[0] === "web_dom" ||
    parts[0] === "timeline_cut" ||
    parts[0] === "audio_mix" ||
    parts[0] === "prose_doc" ||
    parts[0] === "custom"
      ? parts[0]
      : "web_dom";
  const productType = parts[1] || "general";
  const polarity = parts[2] || "unspecified";
  const occasion = parts[3] || "general";
  const densityBand = parts[4] || "balanced";
  return {
    key: `${medium}|${productType}|${polarity}|${occasion}|${densityBand}`,
    medium,
    productType,
    polarity,
    occasion,
    densityBand,
    label: `${productType} (${polarity}, ${densityBand})`
  };
}

function cleanLine(text: string): string {
  return redactText(text).replace(/\u2014/g, ", ").replace(/\s+/g, " ").trim();
}

function selectReferenceForRegime(
  sources: readonly DesignIR[],
  targetRegime: TasteRegime
): DesignIR | null {
  const active = sources.filter((s) => s.source.standing === "taste");
  if (active.length === 0) return null;
  const targetPol = resolvePolarityFamily(targetRegime.polarity);
  if (targetPol === "light" || targetPol === "dark") {
    const matched = active.find((s) => s.visual.polarity === targetPol);
    if (matched) return matched;
  }
  return active[0] ?? null;
}

function extractDtcgHighlights(ir: DesignIR | null): Record<string, string | number> {
  if (!ir) return {};
  const dtcg = exportToDTCG(ir);
  return {
    sourceName: ir.name,
    polarity: ir.visual.polarity,
    groundHex: dtcg.color.ground?.$value.hex ?? ir.visual.palette.ground.hex,
    surfaceHex: dtcg.color.surface?.$value.hex ?? ir.visual.palette.surface.hex,
    inkHex: dtcg.color.ink?.$value.hex ?? ir.visual.palette.ink.hex,
    accentHex: dtcg.color.accent?.$value.hex ?? ir.visual.palette.accent.hex,
    hairlineHex: dtcg.color.hairline?.$value.hex ?? ir.visual.palette.hairline.hex,
    sansFamily: ir.typography.families.sans.name,
    monoFamily: ir.typography.families.mono.name,
    bodySizePx: ir.typography.roles.body.sizePx,
    gridUnitPx: ir.visual.surfaceTreatment.gridUnitPx,
    elevationModel: ir.visual.surfaceTreatment.elevationModel,
    controlDurationMs: ir.motion.durationsMs.control
  };
}

/**
 * Compiles active Global Invariants, context-matched Regime-scoped axioms (zero cross-regime bleed),
 * active deterministic acceptance-gated checks, and measured DTCG token highlights into crisp
 * rule files for non-MCP editors and repositories.
 */
export function compileExportRules(
  workspace: PalateWorkspaceData,
  options: ExportRulesOptions
): CompiledExportRules {
  let targetRegime: TasteRegime;
  if (options.regime) {
    targetRegime = parseRegimeKey(options.regime);
  } else {
    const inferred = inferTargetRegimeFromQuery({
      medium: options.medium ?? "web_dom",
      productType: options.productType,
      polarity: options.polarity,
      densityBand: options.densityBand
    });
    const medium = inferred.medium ?? "web_dom";
    const productType = inferred.productType ?? "general";
    const polarity = inferred.polarity ?? "unspecified";
    const occasion = inferred.occasion ?? "general";
    const densityBand = inferred.densityBand ?? "balanced";
    targetRegime = {
      key: `${medium}|${productType}|${polarity}|${occasion}|${densityBand}`,
      medium,
      productType,
      polarity,
      occasion,
      densityBand,
      label: `${productType} (${polarity}, ${densityBand})`
    };
  }

  const targetPol = resolvePolarityFamily(options.polarity ?? targetRegime.polarity);
  const targetDens = resolveDensityFamily(options.densityBand ?? targetRegime.densityBand);

  const allAxioms = workspace.graph.synthesizeAxioms({ includeQuarantined: false });
  const globalAxioms = allAxioms.filter(
    (ax) =>
      ax.scopeTier === "global_invariant" &&
      (!options.medium || ax.medium === options.medium)
  );

  const regimeAxioms = allAxioms.filter((ax) => {
    if (ax.scopeTier !== "regime_scoped") return false;
    if (options.medium && ax.medium !== options.medium) return false;

    const axRegime = parseRegimeKey(ax.regimeKey);
    const compat = compareTasteRegimes(targetRegime, axRegime, { isUniversal: false });
    if (!compat.compatible) return false;

    // Enforce strict polarity & density anti-bleed when explicitly requested
    const axPol = resolvePolarityFamily(axRegime.polarity);
    if (
      (targetPol === "light" || targetPol === "dark") &&
      (axPol === "light" || axPol === "dark") &&
      axPol !== targetPol
    ) {
      return false;
    }

    const axDens = resolveDensityFamily(axRegime.densityBand);
    if (
      (targetDens === "airy" || targetDens === "dense") &&
      (axDens === "airy" || axDens === "dense") &&
      axDens !== targetDens
    ) {
      return false;
    }

    return true;
  });

  // Filter active deterministic checks to avoid leaking checks owned by incompatible regimes
  const trajById = new Map(workspace.trajectories.map((t) => [t.id, t]));
  const seenCheckKinds = new Set<string>();
  const activeChecks: ScopedAcceptanceCheck[] = [];
  for (const chk of workspace.checks) {
    if (chk.gateState !== "active" && chk.gateState !== "narrowed") continue;
    if (options.medium && (chk.medium ?? "web_dom") !== options.medium) continue;
    const ownerTraj = trajById.get(chk.trajectoryId);
    if (ownerTraj) {
      const tr = classifyTrajectoryRegime(ownerTraj);
      const compat = compareTasteRegimes(targetRegime, tr, { isUniversal: true });
      if (!compat.compatible) continue;
    }
    const dedupeKey = `${chk.kind}:${chk.scopeLevel}:${chk.scopeSurface ?? ""}`;
    if (seenCheckKinds.has(dedupeKey)) continue;
    seenCheckKinds.add(dedupeKey);
    activeChecks.push(chk);
  }

  const referenceSource = selectReferenceForRegime(workspace.sources, targetRegime);
  const dtcgHighlights = extractDtcgHighlights(referenceSource);

  const bodyLines: string[] = [];

  if (options.format === "cursor-mdc") {
    bodyLines.push("---");
    bodyLines.push(
      `description: Palate personal taste rules compiled for ${cleanLine(targetRegime.label)}.`
    );
    bodyLines.push("alwaysApply: true");
    bodyLines.push("---");
    bodyLines.push("");
  }

  const heading =
    options.format === "claude-md"
      ? "# Palate Taste Rules (CLAUDE.md)"
      : options.format === "agents-md"
        ? "# Palate Taste Rules (AGENTS.md)"
        : "# Palate Taste Rules";

  bodyLines.push(heading);
  bodyLines.push("");
  bodyLines.push(
    `Target regime: \`${targetRegime.key}\` (${cleanLine(targetRegime.label)}). Measured invariants and inferred owner axioms are separated explicitly below.`
  );
  bodyLines.push("");

  if (options.format === "claude-md") {
    bodyLines.push("## Agent Workflow");
    bodyLines.push("");
    bodyLines.push("- Call `palate_get_brief` before modifying UI, layout, motion, or copy.");
    bodyLines.push("- Run `palate_verify_render` or `palate_fix_render` on local renders before finishing.");
    bodyLines.push("- Call `palate_record_trajectory` whenever the owner rejects and refines an output.");
    bodyLines.push("");
  }

  bodyLines.push("## Global Invariants (`[inferred]`)");
  bodyLines.push("");
  if (globalAxioms.length === 0) {
    bodyLines.push(
      "- [inferred] No promoted global invariants yet; record corroborating trajectories across 2+ regimes."
    );
  } else {
    for (const ax of globalAxioms) {
      bodyLines.push(
        `- [inferred] **${cleanLine(ax.title)}**: ${cleanLine(ax.statement)} (${ax.supportCount} corroborating edits across ${ax.corroboratingRegimes.length} regimes).`
      );
    }
  }
  bodyLines.push("");

  bodyLines.push("## Regime-Scoped Axioms (`[inferred]`)");
  bodyLines.push("");
  if (regimeAxioms.length === 0) {
    bodyLines.push(
      `- [inferred] No additional regime-scoped overrides for \`${targetRegime.key}\`.`
    );
  } else {
    for (const ax of regimeAxioms) {
      bodyLines.push(
        `- [inferred] **${cleanLine(ax.title)}** (\`${ax.regimeKey}\`): ${cleanLine(ax.statement)} (${ax.supportCount} edits).`
      );
    }
  }
  bodyLines.push("");

  bodyLines.push("## Active Deterministic Checks (`[measured]`)");
  bodyLines.push("");
  if (activeChecks.length === 0) {
    bodyLines.push(
      "- [measured] Baseline physical checks apply: `apca_contrast`, `min_hit_target`, `row_same_size`, `motion_zero_layout_shift`, `no_em_dash`, `no_middle_dots`."
    );
  } else {
    for (const chk of activeChecks) {
      const scopeTag = chk.scopeSurface
        ? `${chk.scopeLevel}/${chk.scopeSurface}`
        : `${chk.scopeLevel}/${chk.scopePlatform}`;
      bodyLines.push(
        `- [measured] \`${chk.kind}\` (${chk.gateState}, scope: ${scopeTag})`
      );
    }
  }
  bodyLines.push("");

  if (referenceSource) {
    bodyLines.push("## Reference DTCG Token Highlights (`[measured]`)");
    bodyLines.push("");
    bodyLines.push(
      `- [measured] Reference system: **${cleanLine(referenceSource.name)}** (polarity: \`${dtcgHighlights.polarity}\`, elevation: \`${dtcgHighlights.elevationModel}\`)`
    );
    bodyLines.push(
      `- [measured] Palette: ground \`${dtcgHighlights.groundHex}\`, surface \`${dtcgHighlights.surfaceHex}\`, ink \`${dtcgHighlights.inkHex}\`, accent \`${dtcgHighlights.accentHex}\`, hairline \`${dtcgHighlights.hairlineHex}\``
    );
    bodyLines.push(
      `- [measured] Typography: sans \`${dtcgHighlights.sansFamily}\`, mono \`${dtcgHighlights.monoFamily}\`, body \`${dtcgHighlights.bodySizePx}px\`, grid \`${dtcgHighlights.gridUnitPx}px\`, control settle \`${dtcgHighlights.controlDurationMs}ms\``
    );
    bodyLines.push("");
  }

  const content = bodyLines.join("\n").replace(/\u2014/g, ", ");

  let outPath: string | null = null;
  if (options.outPath) {
    outPath = resolve(options.outPath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${content}\n`, "utf8");
  }

  return {
    format: options.format,
    targetRegime,
    globalAxioms,
    regimeAxioms,
    activeChecks,
    referenceSource,
    dtcgHighlights,
    content,
    outPath
  };
}
