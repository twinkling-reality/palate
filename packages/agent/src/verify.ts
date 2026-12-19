import { getObservationMedium, type DesignIR, type RenderedObservation } from "@palate/ir";
import {
  DEFAULT_MEDIUM_REGISTRY,
  evaluateRenderCheck,
  solveIR,
  verifyCopySlots,
  type CopySlotSample,
  type RenderCheckResult,
  type RenderCheckSpec
} from "@palate/solver";
import { captureRenderedObservation } from "@palate/dissect";
import { PalateStore } from "@palate/store";
import type { PalateWorkspaceData } from "./workspace.js";

export interface VerifyRequest {
  url?: string;
  html?: string;
  observation?: RenderedObservation;
  baselineRest?: RenderedObservation;
  ir?: DesignIR;
  copySamples?: CopySlotSample[];
  sourceCode?: string;
  platform?: string;
  surface?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  screenshotPath?: string;
  isKeptRender?: boolean;
  persistCheckHealth?: boolean;
}

export interface StaticIssue {
  kind: string;
  message: string;
  severity: "error" | "warning";
}

export interface VerificationReport {
  passed: boolean;
  tier: "static" | "live_render";
  summary: string;
  checkResults: RenderCheckResult[];
  staticIssues: StaticIssue[];
  observation: RenderedObservation | null;
  checkedCount: number;
  failedCount: number;
}

const BASELINE_RENDER_CHECKS: readonly RenderCheckSpec[] = [
  { kind: "min_hit_target", params: { minPx: 24 } },
  { kind: "row_same_size", params: { maxSpreadPx: 1 } },
  { kind: "apca_contrast", params: { minLc: 60 } },
  { kind: "no_em_dash", params: {} },
  { kind: "no_middle_dots", params: {} },
  { kind: "no_eyebrow_count", params: {} },
  { kind: "no_overlapping_text", params: {} }
];

function runStaticChecks(request: VerifyRequest, workspace: PalateWorkspaceData): StaticIssue[] {
  const issues: StaticIssue[] = [];

  if (request.ir) {
    const irReport = solveIR(request.ir, { mode: "diagnose" });
    for (const d of irReport.diagnostics) {
      if (d.status !== "pass") {
        issues.push({
          kind: d.code,
          message: d.message,
          severity: d.severity === "warning" ? "warning" : "error"
        });
      }
    }
  }

  if (request.copySamples && request.copySamples.length > 0) {
    const refVoice = request.ir?.voice ?? workspace.sources[0]?.voice;
    if (refVoice) {
      const voiceRes = verifyCopySlots(request.copySamples, refVoice);
      for (const violation of voiceRes.violations) {
        issues.push({
          kind: `voice:${violation.code}`,
          message: violation.message,
          severity: "error"
        });
      }
    }
  }

  if (request.sourceCode) {
    if (request.sourceCode.includes("\u2014")) {
      issues.push({
        kind: "no_em_dash",
        message: "Source code contains forbidden em dash (U+2014).",
        severity: "error"
      });
    }
    if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/i.test(request.sourceCode)) {
      issues.push({
        kind: "wcag_allow_zoom",
        message: "Viewport meta blocks pinch-to-zoom (WCAG 1.4.4).",
        severity: "error"
      });
    }
  }

  return issues;
}

/**
 * 3-tier verification runner:
 * - Tier 1 (Static): IR invariants, voice copy grammar, static source checks.
 * - Tier 2 (Live Render): Captures RenderedObservation via headless Chromium CDP (or evaluates
 *   supplied observation) against baseline physical checks plus all active acceptance-gated checks.
 * - Auto-narrowing hook: when `isKeptRender` and `persistCheckHealth` are true, feeds pass/fail
 *   back to PalateStore so false alarms on kept renders automatically narrow or detach checks.
 */
export async function verifyTarget(
  request: VerifyRequest,
  workspace: PalateWorkspaceData
): Promise<VerificationReport> {
  const staticIssues = runStaticChecks(request, workspace);

  let observation: RenderedObservation | null = request.observation ?? null;
  if (!observation && (request.url || request.html)) {
    observation = await captureRenderedObservation(
      { url: request.url, html: request.html },
      {
        width: request.viewportWidth ?? 1440,
        height: request.viewportHeight ?? 900,
        screenshotPath: request.screenshotPath,
        context: {
          platform: request.platform ?? "web",
          surface: request.surface ?? "primary"
        }
      }
    );
  }

  if (!observation) {
    const errorCount = staticIssues.filter((i) => i.severity === "error").length;
    return {
      passed: errorCount === 0,
      tier: "static",
      summary:
        errorCount === 0
          ? "Static verification passed with zero errors (no live render provided)."
          : `Static verification failed with ${errorCount} error(s).`,
      checkResults: [],
      staticIssues,
      observation: null,
      checkedCount: staticIssues.length,
      failedCount: errorCount
    };
  }

  const platform = (request.platform ?? observation.context.platform).toLowerCase();
  const surface = (request.surface ?? observation.context.surface).toLowerCase();
  const medium = getObservationMedium(observation);

  const activeWorkspaceChecks = workspace.checks.filter((chk) => {
    if (chk.gateState !== "active" && chk.gateState !== "narrowed") return false;
    const chkMedium = chk.medium ?? "web_dom";
    if (chkMedium !== medium) return false;
    const cp = chk.scopePlatform.toLowerCase();
    if (cp !== "all" && cp !== platform) return false;
    if (chk.scopeLevel === "surface" && chk.scopeSurface) {
      return chk.scopeSurface.toLowerCase() === surface;
    }
    return true;
  });

  // Merge active acceptance-gated checks with baseline invariants for the observation's medium
  const seenKinds = new Set<string>();
  const specsToRun: Array<{ checkId: string | null; spec: RenderCheckSpec }> = [];

  for (const chk of activeWorkspaceChecks) {
    if (seenKinds.has(chk.kind)) continue;
    seenKinds.add(chk.kind);
    specsToRun.push({ checkId: chk.id, spec: { kind: chk.kind, params: chk.params } });
  }
  const baselineForMedium: readonly RenderCheckSpec[] =
    medium === "web_dom"
      ? BASELINE_RENDER_CHECKS
      : DEFAULT_MEDIUM_REGISTRY.listCheckKinds(medium).map((kind) => ({ kind, params: {} }));
  for (const base of baselineForMedium) {
    if (seenKinds.has(base.kind)) continue;
    seenKinds.add(base.kind);
    specsToRun.push({ checkId: null, spec: base });
  }

  const checkResults: RenderCheckResult[] = [];
  let store: PalateStore | null = null;
  if (request.isKeptRender && request.persistCheckHealth) {
    store = new PalateStore(workspace.storeDir);
  }

  try {
    for (const item of specsToRun) {
      const res = evaluateRenderCheck(item.spec, observation, request.baselineRest);
      checkResults.push(res);
      if (store && item.checkId) {
        store.recordLaterKeptEvaluation(item.checkId, res.pass);
      }
    }
  } finally {
    store?.close();
  }

  const failedRender = checkResults.filter((r) => !r.pass).length;
  const failedStatic = staticIssues.filter((i) => i.severity === "error").length;
  const failedCount = failedRender + failedStatic;
  const passed = failedCount === 0;

  return {
    passed,
    tier: "live_render",
    summary: passed
      ? `Live render passed ${checkResults.length}/${checkResults.length} mechanical checks.`
      : `Live render failed ${failedRender}/${checkResults.length} render check(s) and ${failedStatic} static error(s).`,
    checkResults,
    staticIssues,
    observation,
    checkedCount: checkResults.length + staticIssues.length,
    failedCount
  };
}
