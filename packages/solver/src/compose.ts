import type { DesignIR, DimensionName, ExemplarNode, FormFactor, RuleNode } from "@palate/ir";
import { solveIR, type SolveMode, type SolveReport } from "./solver.js";
import type { CopySlotSample } from "./voice.js";

export type ExtendedLayerPickKey =
  | "information"
  | "behaviour"
  | "sound"
  | "haptics"
  | "combinations"
  | "quality"
  | "practice"
  | "facets";

export interface CompositionPlan {
  id: string;
  name: string;
  picks: Record<DimensionName, string>;
  layerPicks?: Partial<Record<ExtendedLayerPickKey, string>>;
  targetFormFactor?: FormFactor;
  overrides?: {
    baseUnitPx?: 2 | 4;
    primaryButtonRadiusPx?: number;
    injectBouncySpring?: boolean;
  };
}

export interface ComposeOptions {
  mode?: SolveMode;
  allowRecordOnly?: boolean;
  copySamples?: CopySlotSample[];
}

const DIMENSIONS: readonly DimensionName[] = [
  "visual",
  "typography",
  "layout",
  "components",
  "motion",
  "voice"
];

/**
 * Composes coherent dimension modules whole across dissected references without
 * averaging loose visual parts (preventing Frankenstein UIs), then reconciles
 * cross-module seams deterministically via solveIR.
 */
export function composeIR(
  plan: CompositionPlan,
  sources: Map<string, DesignIR>,
  options: ComposeOptions = {}
): SolveReport {
  const pickedSources = new Map<DimensionName, DesignIR>();

  for (const dim of DIMENSIONS) {
    const sourceId = plan.picks[dim];
    const sourceIR = sources.get(sourceId);
    if (!sourceIR) {
      throw new Error(`Missing source '${sourceId}' for dimension '${dim}'.`);
    }
    if (
      !options.allowRecordOnly &&
      (sourceIR.source.standing === "record_only" || sourceIR.source.standing === "superseded")
    ) {
      throw new Error(
        `Source '${sourceId}' has standing '${sourceIR.source.standing}' and cannot be composed without explicit override.`
      );
    }
    pickedSources.set(dim, sourceIR);
  }

  const exemplars: ExemplarNode[] = [];
  const rules: RuleNode[] = [];
  const seenEx = new Set<string>();
  const seenRules = new Set<string>();

  for (const dim of DIMENSIONS) {
    const src = pickedSources.get(dim)!;
    for (const ex of src.exemplars) {
      if (ex.dimension === dim && !seenEx.has(ex.id)) {
        seenEx.add(ex.id);
        exemplars.push(structuredClone(ex));
      }
    }
    for (const rule of src.rules) {
      if (rule.dimension === dim && rule.standing === "taste" && !seenRules.has(rule.id)) {
        seenRules.add(rule.id);
        rules.push(structuredClone(rule));
      }
    }
  }

  const appliedOverrides: string[] = [];
  const visual = structuredClone(pickedSources.get("visual")!.visual);
  const typography = structuredClone(pickedSources.get("typography")!.typography);
  const layout = structuredClone(pickedSources.get("layout")!.layout);
  const components = structuredClone(pickedSources.get("components")!.components);
  const motion = structuredClone(pickedSources.get("motion")!.motion);
  const voice = structuredClone(pickedSources.get("voice")!.voice);

  const pickOptionalLayer = <K extends ExtendedLayerPickKey>(
    key: K,
    fallbackDim: DimensionName
  ): DesignIR[K] => {
    const explicitSourceId = plan.layerPicks?.[key];
    if (explicitSourceId) {
      const explicitIR = sources.get(explicitSourceId);
      if (!explicitIR) {
        throw new Error(`Missing source '${explicitSourceId}' for layer '${key}'.`);
      }
      if (
        !options.allowRecordOnly &&
        (explicitIR.source.standing === "record_only" || explicitIR.source.standing === "superseded")
      ) {
        throw new Error(
          `Source '${explicitSourceId}' has standing '${explicitIR.source.standing}' and cannot be composed without explicit override.`
        );
      }
      return explicitIR[key] ? structuredClone(explicitIR[key]) : undefined;
    }
    const fallback = pickedSources.get(fallbackDim)!;
    return fallback[key] ? structuredClone(fallback[key]) : undefined;
  };

  if (plan.overrides?.baseUnitPx !== undefined) {
    layout.grid.baseUnitPx = plan.overrides.baseUnitPx;
    appliedOverrides.push(`baseUnitPx=${plan.overrides.baseUnitPx}`);
  }
  if (plan.overrides?.primaryButtonRadiusPx !== undefined) {
    visual.surfaceTreatment.radiiByRole.button = plan.overrides.primaryButtonRadiusPx;
    appliedOverrides.push(`buttonRadius=${plan.overrides.primaryButtonRadiusPx}`);
  }
  if (plan.overrides?.injectBouncySpring) {
    motion.curves.primary = {
      kind: "spring",
      stiffness: 460,
      damping: 9,
      mass: 1,
      epistemic: "inferred"
    };
    appliedOverrides.push("injectBouncySpring=true");
  }

  const compositeIR: DesignIR = {
    schemaVersion: "palate.ir/v3",
    id: plan.id,
    name: plan.name,
    source: {
      id: `src:composite:${plan.id}`,
      kind: "composite",
      name: plan.name,
      capturedAt: new Date().toISOString(),
      license: { spdx: "Owner-Private", redistribution: "owner" },
      standing: "taste"
    },
    composition: {
      dimensionSources: { ...plan.picks },
      layerSources: plan.layerPicks ? { ...plan.layerPicks } : undefined,
      appliedOverrides
    },
    visual,
    typography,
    layout,
    components,
    motion,
    voice,
    information: pickOptionalLayer("information", "layout"),
    behaviour: pickOptionalLayer("behaviour", "components"),
    sound: pickOptionalLayer("sound", "motion"),
    haptics: pickOptionalLayer("haptics", "motion"),
    combinations: pickOptionalLayer("combinations", "visual"),
    quality: pickOptionalLayer("quality", "visual"),
    practice: pickOptionalLayer("practice", "voice"),
    facets: pickOptionalLayer("facets", "layout"),
    exemplars,
    rules
  };

  return solveIR(compositeIR, {
    mode: options.mode ?? "reconcile",
    copySamples: options.copySamples,
    targetFormFactor: plan.targetFormFactor
  });
}
