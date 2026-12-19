import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DesignIR } from "@palate/ir";
import {
  createInitialTastePosterior,
  formatCssVariablesTheme,
  formatTailwindV4Theme,
  synthesizeThemeFromPosterior,
  type SynthesizedThemeResult
} from "@palate/solver";
import type { PalateWorkspaceData } from "./workspace.js";

export type ExportTokensFormat = "css" | "tailwind-v4" | "dtcg" | "json";

export interface ExportSynthesizedTokensOptions {
  format: ExportTokensFormat;
  polarity?: "light" | "dark";
  sourceId?: string;
  accentHex?: string;
  name?: string;
  outPath?: string;
}

export interface ExportSynthesizedTokensResult {
  format: ExportTokensFormat;
  polarity: "light" | "dark";
  posteriorOrigin: "workspace" | "global" | "prior";
  comparisons: number;
  baseSourceId: string | null;
  failedConstraints: number;
  repairedConstraints: number;
  content: string;
  outPath: string | null;
  synthesized: SynthesizedThemeResult;
}

function resolveBaseIR(workspace: PalateWorkspaceData, sourceId?: string): DesignIR | null {
  if (!sourceId) return null;
  return (
    workspace.sources.find((s) => s.source.id === sourceId || s.id === sourceId) ?? null
  );
}

/**
 * Synthesizes reconciled design tokens from the workspace's active 8-axis Bayesian
 * TastePosteriorState (falling back cleanly to the neutral prior when uncalibrated)
 * and formats them as CSS custom properties, Tailwind v4 @theme, W3C DTCG 2025.10, or JSON.
 */
export function exportSynthesizedTokens(
  workspace: PalateWorkspaceData,
  options: ExportSynthesizedTokensOptions
): ExportSynthesizedTokensResult {
  const posterior = workspace.tastePosterior ?? createInitialTastePosterior();
  const posteriorOrigin =
    workspace.tastePosterior && workspace.posteriorOrigin ? workspace.posteriorOrigin : "prior";
  const baseIR = resolveBaseIR(workspace, options.sourceId);
  const polarity: "light" | "dark" =
    options.polarity ?? (baseIR?.visual.polarity === "dark" ? "dark" : "light");

  const synthesized = synthesizeThemeFromPosterior(posterior, {
    polarity,
    baseIR,
    accentHex: options.accentHex,
    name: options.name
  });

  let content: string;
  switch (options.format) {
    case "css":
      content = formatCssVariablesTheme(synthesized);
      break;
    case "tailwind-v4":
      content = formatTailwindV4Theme(synthesized);
      break;
    case "dtcg":
      content = `${JSON.stringify(synthesized.dtcg, null, 2)}\n`;
      break;
    case "json":
      content = `${JSON.stringify(
        {
          polarity,
          posteriorOrigin,
          comparisons: synthesized.posteriorComparisons,
          axisSummary: synthesized.axisSummary,
          solveSummary: synthesized.solveReport.summary,
          repairs: synthesized.solveReport.repairs,
          dtcg: synthesized.dtcg,
          ir: synthesized.ir
        },
        null,
        2
      )}\n`;
      break;
  }

  let outPath: string | null = null;
  if (options.outPath) {
    outPath = resolve(options.outPath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, content, "utf8");
  }

  return {
    format: options.format,
    polarity,
    posteriorOrigin,
    comparisons: synthesized.posteriorComparisons,
    baseSourceId: baseIR?.source.id ?? null,
    failedConstraints: synthesized.solveReport.summary.failed,
    repairedConstraints: synthesized.solveReport.summary.repaired,
    content,
    outPath,
    synthesized
  };
}
