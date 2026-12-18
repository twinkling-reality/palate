import type { DesignIR, DimensionName, FormFactor, OntologyLayerId } from "@palate/ir";
import type { SolverEdgeInput } from "@palate/graph";
import { computeApcaLc, reconcileColorForApca } from "./color.js";
import { analyzeMotionCurve } from "./motion.js";
import { verifyCopySlots, type CopySlotSample } from "./voice.js";

export type SolveMode = "diagnose" | "reconcile";

export interface ConstraintDiagnostic {
  id: string;
  code: string;
  dimension: DimensionName;
  ontologyNodeId?: string;
  layer?: OntologyLayerId;
  severity: "error" | "warning" | "pass";
  status: "pass" | "fail" | "unknown";
  message: string;
  measured?: number | string;
  expected?: number | string;
  nodesInvolved: string[];
}

export interface RepairAction {
  id: string;
  code: string;
  dimension: DimensionName;
  ontologyNodeId?: string;
  target: string;
  before: string | number;
  after: string | number;
  rationale: string;
}

export interface SolveReport {
  mode: SolveMode;
  resolvedIR: DesignIR;
  diagnostics: ConstraintDiagnostic[];
  repairs: RepairAction[];
  graphEdges: SolverEdgeInput[];
  summary: {
    passed: number;
    failed: number;
    warnings: number;
    unknown: number;
    repaired: number;
    deterministicPassRate: number;
  };
}

export interface SolveOptions {
  mode?: SolveMode;
  copySamples?: CopySlotSample[];
  targetFormFactor?: FormFactor;
}

function snapToGrid(value: number, unit: 2 | 4): number {
  if (value === 0) return 0;
  return Math.max(unit, Math.round(value / unit) * unit);
}

export function solveIR(inputIR: DesignIR, options: SolveOptions = {}): SolveReport {
  const mode: SolveMode = options.mode ?? "diagnose";
  const ir = structuredClone(inputIR);
  const diagnostics: ConstraintDiagnostic[] = [];
  const repairs: RepairAction[] = [];
  const graphEdges: SolverEdgeInput[] = [];

  const rootId = ir.source.kind === "composite" ? ir.id : ir.source.id;
  const modNode = (dim: DimensionName) =>
    ir.composition?.dimensionSources[dim]
      ? `mod:${ir.composition.dimensionSources[dim]}:${dim}`
      : `mod:${ir.source.id}:${dim}`;

  // 1. APCA 0.0.98G-4g Contrast Pairs
  for (const pair of ir.visual.pairs) {
    const fg = ir.visual.palette[pair.fgRole];
    const bg = ir.visual.palette[pair.bgRole];
    const lc = computeApcaLc(fg.hex, bg.hex);
    const absLc = Math.abs(lc);

    if (absLc < pair.minApcaLc) {
      if (mode === "reconcile") {
        const repaired = reconcileColorForApca(fg.oklch, bg.hex, pair.minApcaLc);
        const beforeHex = fg.hex;
        ir.visual.palette[pair.fgRole] = {
          ...fg,
          hex: repaired.hex,
          oklch: repaired.oklch,
          epistemic: "inferred"
        };
        repairs.push({
          id: `repair:apca:${pair.id}`,
          code: "APCA_CONTRAST_CLASH",
          dimension: "visual",
          ontologyNodeId: "quality.accessibility.contrast",
          target: `visual.palette.${pair.fgRole}`,
          before: `${beforeHex} (${absLc.toFixed(1)} Lc)`,
          after: `${repaired.hex} (${Math.abs(repaired.achievedLc).toFixed(1)} Lc)`,
          rationale: `Adjusted OKLCH lightness preserving hue ${fg.oklch[2]}deg to reach ${pair.minApcaLc} Lc against ${pair.bgRole}.`
        });
        diagnostics.push({
          id: `diag:apca:${pair.id}`,
          code: "APCA_CONTRAST_REPAIRED",
          dimension: "visual",
          ontologyNodeId: "quality.accessibility.contrast",
          layer: "quality",
          severity: "pass",
          status: "pass",
          message: `Reconciled ${pair.fgRole} on ${pair.bgRole} to ${Math.abs(repaired.achievedLc).toFixed(1)} Lc.`,
          measured: Math.abs(repaired.achievedLc),
          expected: pair.minApcaLc,
          nodesInvolved: [modNode("visual"), rootId]
        });
        graphEdges.push({
          id: `apca:${pair.id}`,
          code: "APCA_CONTRAST_CLASH",
          severity: "error",
          dimension: "visual",
          sourceNodeId: modNode("visual"),
          targetNodeId: rootId,
          message: `Repaired ${pair.fgRole}/${pair.bgRole} to ${Math.abs(repaired.achievedLc).toFixed(1)} Lc`,
          repaired: true
        });
      } else {
        diagnostics.push({
          id: `diag:apca:${pair.id}`,
          code: "APCA_CONTRAST_CLASH",
          dimension: "visual",
          ontologyNodeId: "quality.accessibility.contrast",
          layer: "quality",
          severity: "error",
          status: "fail",
          message: `${pair.fgRole} (${fg.hex}) on ${pair.bgRole} (${bg.hex}) scores ${absLc.toFixed(1)} Lc, below ${pair.minApcaLc} Lc.`,
          measured: absLc,
          expected: pair.minApcaLc,
          nodesInvolved: [modNode("visual"), rootId]
        });
        graphEdges.push({
          id: `apca:${pair.id}`,
          code: "APCA_CONTRAST_CLASH",
          severity: "error",
          dimension: "visual",
          sourceNodeId: modNode("visual"),
          targetNodeId: rootId,
          message: `${pair.fgRole}/${pair.bgRole}: ${absLc.toFixed(1)} Lc < ${pair.minApcaLc} Lc`
        });
      }
    } else {
      diagnostics.push({
        id: `diag:apca:${pair.id}`,
        code: "APCA_CONTRAST_PASS",
        dimension: "visual",
        ontologyNodeId: "quality.accessibility.contrast",
        layer: "quality",
        severity: "pass",
        status: "pass",
        message: `${pair.fgRole} on ${pair.bgRole} passes at ${absLc.toFixed(1)} Lc.`,
        measured: absLc,
        expected: pair.minApcaLc,
        nodesInvolved: [modNode("visual"), rootId]
      });
    }
  }

  // 2. Grid Alignment (2px or 4px base unit) & Sparse Control Height/Padding Coupling
  const baseUnit = ir.layout.grid.baseUnitPx;
  const offGridSpaces = ir.layout.spacingScalePx.filter((v) => v % baseUnit !== 0);
  const offGridComponents = Object.values(ir.components).filter(
    (c) => c.heightPx % baseUnit !== 0 || c.paddingX % baseUnit !== 0 || c.paddingY % baseUnit !== 0
  );

  if (offGridSpaces.length > 0 || offGridComponents.length > 0 || ir.visual.surfaceTreatment.gridUnitPx !== baseUnit) {
    if (mode === "reconcile") {
      ir.visual.surfaceTreatment.gridUnitPx = baseUnit;
      if (offGridSpaces.length > 0) {
        const before = ir.layout.spacingScalePx.join(",");
        ir.layout.spacingScalePx = Array.from(
          new Set(ir.layout.spacingScalePx.map((v) => snapToGrid(v, baseUnit)))
        ).sort((a, b) => a - b);
        repairs.push({
          id: "repair:grid:spacing",
          code: "GRID_ALIGNMENT_CLASH",
          dimension: "layout",
          ontologyNodeId: "layout.space",
          target: "layout.spacingScalePx",
          before,
          after: ir.layout.spacingScalePx.join(","),
          rationale: `Snapped spacing scale to ${baseUnit}px base grid.`
        });
      }
      for (const comp of offGridComponents) {
        const prevH = comp.heightPx;
        comp.heightPx = Math.max(24, snapToGrid(comp.heightPx, baseUnit));
        comp.paddingX = snapToGrid(comp.paddingX, baseUnit);
        comp.paddingY = snapToGrid(comp.paddingY, baseUnit);
        repairs.push({
          id: `repair:grid:comp:${comp.role}`,
          code: "GRID_ALIGNMENT_CLASH",
          dimension: "components",
          ontologyNodeId: "layout.size",
          target: `components.${comp.role}`,
          before: prevH,
          after: comp.heightPx,
          rationale: `Snapped ${comp.role} dimensions onto ${baseUnit}px grid.`
        });
      }
      diagnostics.push({
        id: "diag:grid",
        code: "GRID_ALIGNMENT_REPAIRED",
        dimension: "layout",
        ontologyNodeId: "layout.space",
        layer: "dimensions",
        severity: "pass",
        status: "pass",
        message: `Aligned spacing and controls to ${baseUnit}px base unit.`,
        nodesInvolved: [modNode("layout"), rootId]
      });
    } else {
      diagnostics.push({
        id: "diag:grid",
        code: "GRID_ALIGNMENT_CLASH",
        dimension: "layout",
        ontologyNodeId: "layout.space",
        layer: "dimensions",
        severity: "error",
        status: "fail",
        message: `Detected off-grid spacing (${offGridSpaces.join(",") || "none"}) or component metrics for ${baseUnit}px grid.`,
        nodesInvolved: [modNode("layout"), rootId]
      });
    }
  } else {
    diagnostics.push({
      id: "diag:grid",
      code: "GRID_ALIGNMENT_PASS",
      dimension: "layout",
      ontologyNodeId: "layout.space",
      layer: "dimensions",
      severity: "pass",
      status: "pass",
      message: `Spacing scale and controls align cleanly to ${baseUnit}px grid.`,
      nodesInvolved: [modNode("layout"), rootId]
    });
  }

  // 3. Structural Radius Cardinality (<= 4 excluding pill >= 999 and 0) & Concentric Corner Nesting
  const radiiEntries = Object.entries(ir.visual.surfaceTreatment.radiiByRole);
  const structuralRadii = Array.from(
    new Set(radiiEntries.map(([, v]) => v).filter((v) => v > 0 && v < 999))
  );
  const maxRadii = ir.quality?.coherence.maxDistinctRadii ?? 4;
  if (structuralRadii.length > maxRadii) {
    diagnostics.push({
      id: "diag:radius-budget",
      code: "RADIUS_BUDGET_WARNING",
      dimension: "visual",
      ontologyNodeId: "quality.coherence.distinct_values",
      layer: "quality",
      severity: "warning",
      status: "fail",
      message: `Found ${structuralRadii.length} distinct structural radii; budget is ${maxRadii}.`,
      measured: structuralRadii.length,
      expected: maxRadii,
      nodesInvolved: [modNode("visual"), rootId]
    });
  } else {
    diagnostics.push({
      id: "diag:radius-budget",
      code: "RADIUS_BUDGET_PASS",
      dimension: "visual",
      ontologyNodeId: "quality.coherence.distinct_values",
      layer: "quality",
      severity: "pass",
      status: "pass",
      message: `Structural radius set (${structuralRadii.length} distinct) fits within budget ${maxRadii}.`,
      nodesInvolved: [modNode("visual"), rootId]
    });
  }

  const outerR = ir.visual.surfaceTreatment.radiiByRole.panel;
  const innerR = ir.visual.surfaceTreatment.radiiByRole.inner;
  if (outerR !== undefined && innerR !== undefined) {
    const pad = Math.min(4, ir.layout.grid.baseUnitPx);
    const maxAllowedInner =
      ir.visual.surfaceTreatment.cornerStrategy === "sharp_zero" ? 0 : Math.max(0, outerR - pad);
    if (innerR > maxAllowedInner) {
      if (mode === "reconcile") {
        ir.visual.surfaceTreatment.radiiByRole.inner = maxAllowedInner;
        repairs.push({
          id: "repair:concentric-radius",
          code: "CONCENTRIC_RADIUS_CLASH",
          dimension: "visual",
          ontologyNodeId: "look.shape",
          target: "visual.surfaceTreatment.radiiByRole.inner",
          before: innerR,
          after: maxAllowedInner,
          rationale: `Clamped inner corner radius to outer (${outerR}px) minus inset (${pad}px).`
        });
      } else {
        diagnostics.push({
          id: "diag:concentric-radius",
          code: "CONCENTRIC_RADIUS_CLASH",
          dimension: "visual",
          ontologyNodeId: "look.shape",
          layer: "dimensions",
          severity: "error",
          status: "fail",
          message: `Inner radius (${innerR}px) exceeds concentric limit (${maxAllowedInner}px).`,
          nodesInvolved: [modNode("visual"), rootId]
        });
      }
    }
  }

  // 4. Typography Measure, Family Cap, and Small-Type Weight Floor (P5 empirical pairing)
  const familyCount = Object.values(ir.typography.families).filter(Boolean).length;
  const bodyMeasure = ir.typography.roles.body.maxMeasureCh;
  const smallLightRoles = Object.entries(ir.typography.roles).filter(
    ([, spec]) => spec.sizePx < 15 && spec.weight < 400
  );

  if (familyCount > 3 || (bodyMeasure !== undefined && (bodyMeasure < 45 || bodyMeasure > 80)) || smallLightRoles.length > 0) {
    if (mode === "reconcile" && smallLightRoles.length > 0) {
      for (const [roleName, spec] of smallLightRoles) {
        const prev = spec.weight;
        spec.weight = 400;
        repairs.push({
          id: `repair:type-weight:${roleName}`,
          code: "TYPE_SMALL_WEIGHT_CLASH",
          dimension: "typography",
          ontologyNodeId: "combinations.pairing.type_pairs",
          target: `typography.roles.${roleName}.weight`,
          before: prev,
          after: 400,
          rationale: "Raised sub-15px typography weight to 400 for screen legibility."
        });
      }
      if (bodyMeasure !== undefined && (bodyMeasure < 45 || bodyMeasure > 80)) {
        const clamped = Math.max(45, Math.min(80, bodyMeasure));
        repairs.push({
          id: "repair:type-measure",
          code: "TYPE_MEASURE_CLASH",
          dimension: "typography",
          ontologyNodeId: "layout.grid",
          target: "typography.roles.body.maxMeasureCh",
          before: bodyMeasure,
          after: clamped,
          rationale: "Clamped body reading measure into 45ch to 80ch band."
        });
        ir.typography.roles.body.maxMeasureCh = clamped;
      }
    } else {
      diagnostics.push({
        id: "diag:typography",
        code: "TYPOGRAPHY_CONSTRAINT_CLASH",
        dimension: "typography",
        ontologyNodeId: "look.type",
        layer: "dimensions",
        severity: "error",
        status: "fail",
        message: `Typography check failed: families=${familyCount}, measure=${bodyMeasure ?? "unset"}, smallLightRoles=${smallLightRoles.map(([r]) => r).join(",") || "none"}.`,
        nodesInvolved: [modNode("typography"), rootId]
      });
    }
  } else {
    diagnostics.push({
      id: "diag:typography",
      code: "TYPOGRAPHY_PASS",
      dimension: "typography",
      ontologyNodeId: "look.type",
      layer: "dimensions",
      severity: "pass",
      status: "pass",
      message: "Typography family count, reading measure, and sub-15px weights pass.",
      nodesInvolved: [modNode("typography"), rootId]
    });
  }

  // 5. Z-Layer Monotonicity
  let zMonotonic = true;
  for (let i = 1; i < ir.layout.zLayers.length; i++) {
    if (ir.layout.zLayers[i]!.zIndex < ir.layout.zLayers[i - 1]!.zIndex) {
      zMonotonic = false;
      break;
    }
  }
  if (!zMonotonic) {
    if (mode === "reconcile") {
      ir.layout.zLayers.sort((a, b) => a.zIndex - b.zIndex);
      repairs.push({
        id: "repair:z-layers",
        code: "Z_INDEX_ORDER_CLASH",
        dimension: "layout",
        ontologyNodeId: "layout.spatial",
        target: "layout.zLayers",
        before: "non-monotonic",
        after: "sorted-monotonic",
        rationale: "Ordered spatial z-layers monotonically."
      });
    } else {
      diagnostics.push({
        id: "diag:z-layers",
        code: "Z_INDEX_ORDER_CLASH",
        dimension: "layout",
        ontologyNodeId: "layout.spatial",
        layer: "dimensions",
        severity: "error",
        status: "fail",
        message: "Spatial z-layers are not monotonically ordered.",
        nodesInvolved: [modNode("layout"), rootId]
      });
    }
  }

  // 6. Motion Kinematics (no linear UI state transitions + cross-modal energy congruence)
  const primaryCurve = ir.motion.curves.primary ?? Object.values(ir.motion.curves)[0];
  if (primaryCurve) {
    const kin = analyzeMotionCurve(primaryCurve);
    if (kin.isLinear) {
      if (mode === "reconcile") {
        ir.motion.curves.primary = {
          kind: "cubic_bezier",
          value: [0.22, 1, 0.36, 1],
          epistemic: "inferred"
        };
        const nextKin = analyzeMotionCurve(ir.motion.curves.primary);
        ir.motion.energy = {
          ...ir.motion.energy,
          peakVelocity: nextKin.peakVelocity,
          peakAcceleration: nextKin.peakAcceleration,
          hasOvershoot: nextKin.hasOvershoot,
          energyBand: nextKin.energyBand
        };
        repairs.push({
          id: "repair:motion-linear",
          code: "MOTION_LINEAR_STATE_CLASH",
          dimension: "motion",
          ontologyNodeId: "motion.easing",
          target: "motion.curves.primary",
          before: "linear(0,0,1,1)",
          after: "cubic-bezier(0.22,1,0.36,1)",
          rationale: "Replaced linear UI state transition with calibrated ease-out curve."
        });
        diagnostics.push({
          id: "diag:motion-linear",
          code: "MOTION_LINEAR_STATE_REPAIRED",
          dimension: "motion",
          ontologyNodeId: "motion.easing",
          layer: "dimensions",
          severity: "pass",
          status: "pass",
          message: "Reconciled linear state transition to ease-out cubic-bezier.",
          nodesInvolved: [modNode("motion"), rootId]
        });
      } else {
        diagnostics.push({
          id: "diag:motion-linear",
          code: "MOTION_LINEAR_STATE_CLASH",
          dimension: "motion",
          ontologyNodeId: "motion.easing",
          layer: "dimensions",
          severity: "error",
          status: "fail",
          message: "Primary UI state curve is linear; non-linear ease-out is required.",
          nodesInvolved: [modNode("motion"), rootId]
        });
      }
    } else if (
      kin.hasOvershoot &&
      (ir.voice.register === "systems_frontier" || ir.voice.register === "telemetry_technical")
    ) {
      if (mode === "reconcile") {
        ir.motion.curves.primary = {
          kind: "cubic_bezier",
          value: [0.22, 1, 0.36, 1],
          epistemic: "inferred"
        };
        ir.motion.energy.hasOvershoot = false;
        ir.motion.energy.energyBand = "restrained";
        repairs.push({
          id: "repair:motion-energy",
          code: "MOTION_VOICE_ENERGY_CLASH",
          dimension: "motion",
          ontologyNodeId: "combinations.personality.energy",
          target: "motion.curves.primary",
          before: "overshoot_spring",
          after: "cubic-bezier(0.22,1,0.36,1)",
          rationale: "Reconciled overshooting spring to match restrained technical voice register."
        });
      } else {
        diagnostics.push({
          id: "diag:motion-energy",
          code: "MOTION_VOICE_ENERGY_CLASH",
          dimension: "motion",
          ontologyNodeId: "combinations.personality.energy",
          layer: "combinations",
          severity: "warning",
          status: "fail",
          message: "Overshooting motion clashes with restrained technical voice register.",
          nodesInvolved: [modNode("motion"), modNode("voice")]
        });
      }
    } else {
      diagnostics.push({
        id: "diag:motion",
        code: "MOTION_KINEMATICS_PASS",
        dimension: "motion",
        ontologyNodeId: "motion.easing",
        layer: "dimensions",
        severity: "pass",
        status: "pass",
        message: `Primary motion curve passes (${kin.energyBand}, peakVelocity=${kin.peakVelocity}).`,
        nodesInvolved: [modNode("motion"), rootId]
      });
    }
  }

  // 7. Voice Slot Verification (when samples supplied)
  if (options.copySamples && options.copySamples.length > 0) {
    const voiceRes = verifyCopySlots(options.copySamples, ir.voice);
    if (!voiceRes.passed) {
      for (const v of voiceRes.violations) {
        diagnostics.push({
          id: `diag:voice:${v.code}:${v.slot}`,
          code: v.code,
          dimension: "voice",
          ontologyNodeId: "words.voice",
          layer: "dimensions",
          severity: "error",
          status: "fail",
          message: v.message,
          nodesInvolved: [modNode("voice"), rootId]
        });
      }
    } else {
      diagnostics.push({
        id: "diag:voice",
        code: "VOICE_GRAMMAR_PASS",
        dimension: "voice",
        ontologyNodeId: "words.voice",
        layer: "dimensions",
        severity: "pass",
        status: "pass",
        message: `All ${voiceRes.checkedCount} copy slots pass active voice grammar.`,
        nodesInvolved: [modNode("voice"), rootId]
      });
    }
  }

  // 8. Behaviour Hit Target Minimum & Form Factor Guardrails
  if (ir.behaviour && ir.behaviour.input.minHitTargetPx < 24) {
    if (mode === "reconcile") {
      const prev = ir.behaviour.input.minHitTargetPx;
      ir.behaviour.input.minHitTargetPx = 24;
      repairs.push({
        id: "repair:hit-target",
        code: "WCAG_HIT_TARGET_CLASH",
        dimension: "components",
        ontologyNodeId: "quality.accessibility.target_size",
        target: "behaviour.input.minHitTargetPx",
        before: prev,
        after: 24,
        rationale: "Raised interactive hit target minimum to WCAG 2.2 24px floor."
      });
    } else {
      diagnostics.push({
        id: "diag:hit-target",
        code: "WCAG_HIT_TARGET_CLASH",
        dimension: "components",
        ontologyNodeId: "quality.accessibility.target_size",
        layer: "quality",
        severity: "error",
        status: "fail",
        message: `Hit target ${ir.behaviour.input.minHitTargetPx}px is below WCAG 2.2 24px minimum.`,
        nodesInvolved: [modNode("components"), rootId]
      });
    }
  }

  if (options.targetFormFactor && ir.facets?.formFactor.forbidden?.includes(options.targetFormFactor)) {
    diagnostics.push({
      id: "diag:form-factor",
      code: "FORM_FACTOR_FORBIDDEN",
      dimension: "layout",
      ontologyNodeId: "combinations.form_factor",
      layer: "facet",
      severity: "error",
      status: "fail",
      message: `Target form factor '${options.targetFormFactor}' is forbidden for this surface.`,
      nodesInvolved: [modNode("layout"), rootId]
    });
  }

  const passed = diagnostics.filter((d) => d.status === "pass").length;
  const failed = diagnostics.filter((d) => d.status === "fail" && d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length;
  const unknown = diagnostics.filter((d) => d.status === "unknown").length;
  const totalEvaluated = passed + failed + warnings;
  const deterministicPassRate =
    totalEvaluated === 0 ? 1 : Number((passed / totalEvaluated).toFixed(4));

  return {
    mode,
    resolvedIR: ir,
    diagnostics,
    repairs,
    graphEdges,
    summary: {
      passed,
      failed,
      warnings,
      unknown,
      repaired: repairs.length,
      deterministicPassRate
    }
  };
}
