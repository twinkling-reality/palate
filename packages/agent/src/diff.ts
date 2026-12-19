import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import {
  getObservationMedium,
  parsePreferenceTrajectory,
  parseRenderedObservation,
  type AcceptanceGatedCheck,
  type MediumKind,
  type PerceptualFieldMetrics,
  type RenderedDiff,
  type RenderedObservation
} from "@palate/ir";
import { PalateStore, resolveGlobalStoreDir } from "@palate/store";
import {
  computeCrossMediumDiff,
  computePerceptualField,
  computePerceptualVector,
  cosineSimilarity,
  createInitialTastePosterior,
  scorePairWithPosterior,
  synthesizeAndGateCheck,
  type PosteriorPairScore,
  type RenderCheckResult
} from "@palate/solver";
import { captureRenderedObservation, dissectLocalFile, redactText } from "@palate/dissect";
import { verifyTarget } from "./verify.js";
import type { PalateWorkspaceData } from "./workspace.js";

export interface PalateDiffRequest {
  before?: string;
  after?: string;
  beforeHtml?: string;
  afterHtml?: string;
  beforeObservation?: RenderedObservation;
  afterObservation?: RenderedObservation;
  platform?: string;
  surface?: string;
  productType?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  record?: boolean;
  global?: boolean;
  ownerWords?: string;
  homeDir?: string;
  globalStoreDir?: string;
}

export interface PerceptualFieldDelta {
  whitespaceRatio: number;
  quadtreeDensityEntropy: number;
  railSnapRatio: number;
  focalDominanceRatio: number;
  typeScaleSpread: number;
  chromaticAreaRatio: number;
  bodyMeasureCh: number;
}

export interface MotionShiftDelta {
  beforeSettleMs: number | null;
  afterSettleMs: number | null;
  beforeHoverShiftPx: number;
  afterHoverShiftPx: number;
  layoutShiftRegressed: boolean;
}

export interface PalateDiffReport {
  passed: boolean;
  medium: MediumKind;
  beforeTarget: string;
  afterTarget: string;
  perceptualCosineSimilarity: number | null;
  beforeField: PerceptualFieldMetrics | null;
  afterField: PerceptualFieldMetrics | null;
  perceptualFieldDeltas: PerceptualFieldDelta | null;
  motionDelta: MotionShiftDelta;
  checksDiff: {
    regressions: RenderCheckResult[];
    improvements: RenderCheckResult[];
    stillFailing: RenderCheckResult[];
    stillPassingCount: number;
  };
  posteriorAlignment: PosteriorPairScore;
  crossMediumDiff: RenderedDiff;
  recordedTrajectoryId: string | null;
  activatedChecks: string[];
  summary: string;
}

function r4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function isHttpUrl(target: string): boolean {
  return /^https?:\/\//i.test(target.trim());
}

async function resolveDiffObservation(
  label: "before" | "after",
  opts: {
    target?: string;
    html?: string;
    observation?: RenderedObservation;
    platform: string;
    surface: string;
    viewportWidth: number;
    viewportHeight: number;
  }
): Promise<{ obs: RenderedObservation; label: string }> {
  if (opts.observation) {
    return { obs: opts.observation, label: opts.observation.id };
  }
  if (opts.html) {
    const obs = await captureRenderedObservation(
      { html: opts.html },
      {
        width: opts.viewportWidth,
        height: opts.viewportHeight,
        context: { platform: opts.platform, surface: opts.surface }
      }
    );
    return { obs, label: `${label}:inline-html` };
  }
  if (!opts.target) {
    throw new Error(`Missing --${label} target (URL, HTML file, observation JSON, or cross-medium file).`);
  }

  const target = opts.target.trim();
  if (isHttpUrl(target)) {
    const obs = await captureRenderedObservation(
      { url: target },
      {
        width: opts.viewportWidth,
        height: opts.viewportHeight,
        context: { platform: opts.platform, surface: opts.surface }
      }
    );
    return { obs, label: target };
  }

  const resolvedPath = resolve(target);
  if (!existsSync(resolvedPath)) {
    throw new Error(`Target file not found for --${label}: ${target}`);
  }

  const ext = extname(resolvedPath).toLowerCase();
  if (ext === ".html" || ext === ".htm") {
    const html = readFileSync(resolvedPath, "utf8");
    const obs = await captureRenderedObservation(
      { html },
      {
        width: opts.viewportWidth,
        height: opts.viewportHeight,
        context: { platform: opts.platform, surface: opts.surface }
      }
    );
    return { obs, label: ext ? `${label}${ext}` : label };
  }

  if (ext === ".json") {
    const parsed = parseRenderedObservation(JSON.parse(readFileSync(resolvedPath, "utf8")));
    return { obs: parsed, label: parsed.id };
  }

  const dissected = await dissectLocalFile(resolvedPath, {
    surface: opts.surface
  });
  return { obs: dissected.observation, label: `${label}${ext || ""}` };
}

/**
 * Compares a `before` and `after` render or cross-medium artifact deterministically at $0:
 * computes 16-float PerceptualVector cosine similarity, PerceptualField and hover-shift deltas,
 * check regressions vs improvements, and Bradley-Terry posterior alignment probability.
 * Optionally persists verified improvements as a lossless trajectory with acceptance-gated checks.
 */
export async function runPalateDiff(
  request: PalateDiffRequest,
  workspace: PalateWorkspaceData
): Promise<PalateDiffReport> {
  const platform = request.platform ?? "web";
  const surface = request.surface ?? "primary";
  const viewportWidth = request.viewportWidth ?? 1440;
  const viewportHeight = request.viewportHeight ?? 900;

  const beforeResolved = await resolveDiffObservation("before", {
    target: request.before,
    html: request.beforeHtml,
    observation: request.beforeObservation,
    platform,
    surface,
    viewportWidth,
    viewportHeight
  });
  const afterResolved = await resolveDiffObservation("after", {
    target: request.after,
    html: request.afterHtml,
    observation: request.afterObservation,
    platform,
    surface,
    viewportWidth,
    viewportHeight
  });

  const beforeObs = beforeResolved.obs;
  const afterObs = afterResolved.obs;
  const medium = getObservationMedium(afterObs);

  const [beforeVerify, afterVerify] = await Promise.all([
    verifyTarget({ observation: beforeObs, platform, surface }, workspace),
    verifyTarget({ observation: afterObs, platform, surface }, workspace)
  ]);

  const beforeByKind = new Map(beforeVerify.checkResults.map((c) => [c.kind, c]));
  const afterByKind = new Map(afterVerify.checkResults.map((c) => [c.kind, c]));
  const allKinds = new Set([...beforeByKind.keys(), ...afterByKind.keys()]);

  const regressions: RenderCheckResult[] = [];
  const improvements: RenderCheckResult[] = [];
  const stillFailing: RenderCheckResult[] = [];
  let stillPassingCount = 0;

  for (const kind of allKinds) {
    const b = beforeByKind.get(kind);
    const a = afterByKind.get(kind);
    if (!a) continue;
    const bPass = b ? b.pass : true;
    const aPass = a.pass;
    if (bPass && !aPass) {
      regressions.push(a);
    } else if (!bPass && aPass) {
      improvements.push(a);
    } else if (!bPass && !aPass) {
      stillFailing.push(a);
    } else {
      stillPassingCount++;
    }
  }

  let beforeField: PerceptualFieldMetrics | null = null;
  let afterField: PerceptualFieldMetrics | null = null;
  let perceptualFieldDeltas: PerceptualFieldDelta | null = null;
  let perceptualCosineSimilarity: number | null = null;

  if (medium === "web_dom" && getObservationMedium(beforeObs) === "web_dom") {
    beforeField = beforeObs.perceptualField ?? computePerceptualField(beforeObs);
    afterField = afterObs.perceptualField ?? computePerceptualField(afterObs);
    const beforeVec = beforeObs.perceptualVector ?? computePerceptualVector(beforeObs, beforeField);
    const afterVec = afterObs.perceptualVector ?? computePerceptualVector(afterObs, afterField);
    perceptualCosineSimilarity = cosineSimilarity(beforeVec, afterVec);
    perceptualFieldDeltas = {
      whitespaceRatio: r4(afterField.whitespaceRatio - beforeField.whitespaceRatio),
      quadtreeDensityEntropy: r4(
        afterField.quadtreeDensityEntropy - beforeField.quadtreeDensityEntropy
      ),
      railSnapRatio: r4(afterField.railSnapRatio - beforeField.railSnapRatio),
      focalDominanceRatio: r4(afterField.focalDominanceRatio - beforeField.focalDominanceRatio),
      typeScaleSpread: r4(afterField.typeScaleSpread - beforeField.typeScaleSpread),
      chromaticAreaRatio: r4(afterField.chromaticAreaRatio - beforeField.chromaticAreaRatio),
      bodyMeasureCh: r4(afterField.bodyMeasureCh - beforeField.bodyMeasureCh)
    };
  }

  const beforeHoverShiftPx = beforeObs.motionTelemetry?.transitionLayoutShiftPx ?? 0;
  const afterHoverShiftPx = afterObs.motionTelemetry?.transitionLayoutShiftPx ?? 0;
  const motionDelta: MotionShiftDelta = {
    beforeSettleMs: beforeObs.motionTelemetry?.settleMs ?? null,
    afterSettleMs: afterObs.motionTelemetry?.settleMs ?? null,
    beforeHoverShiftPx,
    afterHoverShiftPx,
    layoutShiftRegressed: afterHoverShiftPx > beforeHoverShiftPx + 0.5 && afterHoverShiftPx > 1
  };

  const posterior = workspace.tastePosterior ?? createInitialTastePosterior();
  const posteriorAlignment = scorePairWithPosterior(beforeObs, afterObs, posterior);
  const crossMediumDiff = computeCrossMediumDiff(beforeObs, afterObs);

  const passed = regressions.length === 0 && !motionDelta.layoutShiftRegressed;

  let recordedTrajectoryId: string | null = null;
  const activatedChecks: string[] = [];

  if (request.record) {
    const now = new Date().toISOString();
    const trajId = `traj:diff-${createHash("sha256")
      .update(`${beforeObs.id}|${afterObs.id}|${now}`)
      .digest("hex")
      .slice(0, 12)}`;

    const synthesizedChecks: AcceptanceGatedCheck[] = [];
    for (const imp of improvements) {
      const gated = synthesizeAndGateCheck(
        {
          id: `chk:${trajId}:${imp.kind}`,
          trajectoryId: trajId,
          kind: imp.kind,
          params: {}
        },
        beforeObs,
        afterObs
      );
      if (gated.gateState === "active") {
        synthesizedChecks.push(gated);
        activatedChecks.push(gated.kind);
      }
    }

    const ownerWords = redactText(
      request.ownerWords?.trim() ||
        (improvements.length > 0
          ? `Resolved ${improvements.map((i) => i.kind).join(", ")} cleanly.`
          : "Recorded verified perceptual diff improvement.")
    ).replace(/\u2014/g, ", ");

    const trajectory = parsePreferenceTrajectory({
      schemaVersion: "palate.trajectory/v1",
      id: trajId,
      recordedAt: now,
      originLayer: request.global ? "global" : "workspace",
      source: { kind: "live_render_diff", confidence: 0.92 },
      context: {
        productType: request.productType ?? afterObs.context.productType,
        platform,
        surface,
        formFactor: afterObs.context.formFactor,
        occasion: "perceptual_diff",
        medium
      },
      beforeRejected: beforeObs,
      afterKept: afterObs,
      beforeSummary: redactText(
        `Before state had ${beforeVerify.failedCount} failing check(s).`
      ),
      afterSummary: redactText(
        `After state resolved ${improvements.length} check(s) with ${regressions.length} regression(s).`
      ),
      diff: crossMediumDiff,
      ownerWords,
      scope: request.global
        ? { level: "global", platform: "all" }
        : { level: "surface", platform, surface },
      ontologyTags: medium === "prose_doc" ? ["words.voice"] : ["quality.craft", "look.colour"],
      craftConceptIds: [],
      standing: "active",
      supersededBy: null,
      synthesizedChecks
    });

    const targetStoreDir = request.global
      ? resolveGlobalStoreDir({
          globalStoreDir: request.globalStoreDir,
          homeDir: request.homeDir
        })
      : workspace.storeDir;

    const store = new PalateStore(targetStoreDir);
    try {
      store.recordTrajectory(trajectory, "owner");
    } finally {
      store.close();
    }
    recordedTrajectoryId = trajId;
  }

  const summaryParts: string[] = [
    passed
      ? `PASS: 0 regressions, ${improvements.length} improvement(s)`
      : `FAIL: ${regressions.length} check regression(s)${motionDelta.layoutShiftRegressed ? " + hover layout shift regression" : ""}`
  ];
  if (perceptualCosineSimilarity !== null) {
    summaryParts.push(`perceptual cosine ${perceptualCosineSimilarity.toFixed(3)}`);
  }
  if (posteriorAlignment.calibrated) {
    summaryParts.push(
      `posterior P(after>before) ${(posteriorAlignment.winProbAfter * 100).toFixed(1)}% (${posteriorAlignment.verdict})`
    );
  }

  return {
    passed,
    medium,
    beforeTarget: redactText(beforeResolved.label),
    afterTarget: redactText(afterResolved.label),
    perceptualCosineSimilarity,
    beforeField,
    afterField,
    perceptualFieldDeltas,
    motionDelta,
    checksDiff: {
      regressions,
      improvements,
      stillFailing,
      stillPassingCount
    },
    posteriorAlignment,
    crossMediumDiff,
    recordedTrajectoryId,
    activatedChecks,
    summary: summaryParts.join(", ")
  };
}

function fmtSigned(n: number): string {
  return n >= 0 ? `+${n.toFixed(3)}` : n.toFixed(3);
}

/**
 * Formats a PalateDiffReport as concise Markdown separating measured deltas from inferred posterior alignment.
 */
export function formatPalateDiffMarkdown(report: PalateDiffReport): string {
  const lines: string[] = [
    "# Palate Perceptual Diff",
    "",
    `- Status [measured]: ${report.summary}`,
    `- Medium [measured]: ${report.medium}`,
    `- Checks [measured]: ${report.checksDiff.improvements.length} improved, ${report.checksDiff.regressions.length} regressed, ${report.checksDiff.stillFailing.length} still failing, ${report.checksDiff.stillPassingCount} passing`
  ];

  if (report.perceptualCosineSimilarity !== null && report.perceptualFieldDeltas) {
    const d = report.perceptualFieldDeltas;
    lines.push(
      `- Perceptual similarity [measured]: cosine ${report.perceptualCosineSimilarity.toFixed(4)} (whitespace ${fmtSigned(d.whitespaceRatio)}, entropy ${fmtSigned(d.quadtreeDensityEntropy)}, railSnap ${fmtSigned(d.railSnapRatio)}, focalDominance ${fmtSigned(d.focalDominanceRatio)}, chroma ${fmtSigned(d.chromaticAreaRatio)})`
    );
  }

  if (report.motionDelta.beforeHoverShiftPx > 0 || report.motionDelta.afterHoverShiftPx > 0) {
    lines.push(
      `- Hover layout shift [measured]: ${report.motionDelta.beforeHoverShiftPx.toFixed(1)}px -> ${report.motionDelta.afterHoverShiftPx.toFixed(1)}px`
    );
  }

  lines.push(`- ${report.posteriorAlignment.summary}`);

  if (report.checksDiff.regressions.length > 0) {
    lines.push("");
    lines.push("## Regressions [measured]");
    for (const r of report.checksDiff.regressions) {
      lines.push(`- ${r.kind}: ${r.message}`);
    }
  }

  if (report.checksDiff.improvements.length > 0) {
    lines.push("");
    lines.push("## Improvements [measured]");
    for (const imp of report.checksDiff.improvements) {
      lines.push(`- ${imp.kind}: ${imp.message}`);
    }
  }

  if (report.recordedTrajectoryId) {
    lines.push("");
    lines.push(
      `Recorded trajectory \`${report.recordedTrajectoryId}\` (activated checks: ${report.activatedChecks.join(", ") || "none"}).`
    );
  }

  return `${lines.join("\n").replace(/\u2014/g, ", ")}\n`;
}
