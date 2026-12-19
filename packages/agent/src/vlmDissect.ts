import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDesignIR, type DesignIR, type ExemplarNode } from "@palate/ir";
import {
  dissectLiveUrl,
  redactText,
  sanitizeIRForPublicExport,
  type DissectLiveUrlOptions
} from "@palate/dissect";
import {
  SpendCapExceededError,
  resolveConfiguredModelWorker,
  type ModelProviderPresetId,
  type ModelUsage,
  type ModelWorker
} from "./critic.js";

export interface VlmDissectOptions extends DissectLiveUrlOptions {
  worker?: ModelWorker | null;
  preset?: ModelProviderPresetId;
}

export interface VlmSemanticPayload {
  brandCharacter?: string;
  energyBand?: "still" | "restrained" | "kinetic" | "expressive";
  delightMode?: string;
  signatures?: string[];
  negativeSpaceRhythm?: string;
  antiExemplars?: string[];
  proportion?: {
    maxPrimariesPerGroup?: number;
    maxAccentSharePct?: number;
    maxGlassSharePct?: number;
    minContentSharePct?: number;
    maxDistinctRadii?: number;
  };
}

export interface VlmDissectResult {
  ir: DesignIR;
  vlmApplied: boolean;
  telemetry: ModelUsage;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function cleanStr(raw: unknown, fallback: string): string {
  const s = typeof raw === "string" ? redactText(raw).trim() : "";
  return s.length > 0 ? s.slice(0, 180) : fallback;
}

function cleanStrArray(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => redactText(v).trim().slice(0, 120))
    .slice(0, 8);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Dissects a live URL combining deterministic headless Chromium computed style
 * measurement with an opt-in vision-capable model (for example Nebius Token Factory
 * NVIDIA Nemotron VLM). Captures a temporary PNG inside `tmpdir()`, passes it with
 * measured computed tokens to extract semantic proportion hierarchy, personality,
 * negative-space rhythm, and anti-exemplars, merges those strictly as
 * `epistemic: "inferred"` fields (never overwriting measured tokens), and deletes
 * the temporary screenshot immediately in `finally`.
 */
export async function dissectUrlWithVlm(
  url: string,
  options: VlmDissectOptions = {}
): Promise<VlmDissectResult> {
  const tempScreenshotPath = join(tmpdir(), `palate-vlm-${randomUUID()}.png`);

  try {
    const measuredIr = await dissectLiveUrl(url, {
      ...options,
      screenshotPath: tempScreenshotPath
    });

    const activeWorker =
      options.worker !== undefined
        ? options.worker
        : resolveConfiguredModelWorker({
            preset: options.preset,
            useVisionModel: true
          });

    if (!activeWorker) {
      return {
        ir: sanitizeIRForPublicExport(measuredIr),
        vlmApplied: false,
        telemetry: {
          promptTokens: 0,
          completionTokens: 0,
          estimatedCostUsd: 0,
          latencyMs: 0,
          fallbackUsed: true,
          fallbackReason: "No vision-capable model worker configured."
        }
      };
    }

    const imageBase64 = existsSync(tempScreenshotPath)
      ? readFileSync(tempScreenshotPath).toString("base64")
      : undefined;

    const system =
      "You are a design-system analyst inspecting a web page screenshot alongside its measured computed tokens. Return strict JSON only with no em dashes: {brandCharacter, energyBand: 'still'|'restrained'|'kinetic'|'expressive', delightMode, signatures: string[], negativeSpaceRhythm: string, antiExemplars: string[], proportion: {maxPrimariesPerGroup, maxAccentSharePct, maxGlassSharePct, minContentSharePct, maxDistinctRadii}}.";

    const measuredSummary = JSON.stringify({
      name: measuredIr.name,
      polarity: measuredIr.visual.polarity,
      palette: {
        ground: measuredIr.visual.palette.ground.hex,
        surface: measuredIr.visual.palette.surface.hex,
        ink: measuredIr.visual.palette.ink.hex,
        accent: measuredIr.visual.palette.accent.hex
      },
      fonts: {
        sans: measuredIr.typography.families.sans.name,
        mono: measuredIr.typography.families.mono.name
      },
      radiiByRole: measuredIr.visual.surfaceTreatment.radiiByRole,
      controlDurationMs: measuredIr.motion.durationsMs.control
    });

    const completion = await activeWorker.completeJson<VlmSemanticPayload>({
      system,
      user: `Measured computed tokens:\n${measuredSummary}\n\nExtract semantic proportion hierarchy, visual personality, negative-space rhythm, and anti-exemplars. Do not contradict measured colors or font sizes.`,
      imageBase64,
      maxTokens: 420
    });

    const vlm = completion.json ?? {};
    const validBands = new Set(["still", "restrained", "kinetic", "expressive"]);
    const energyBand =
      vlm.energyBand && validBands.has(vlm.energyBand)
        ? vlm.energyBand
        : measuredIr.motion.energy.energyBand;

    const prop = vlm.proportion ?? {};
    const mergedCombinations: NonNullable<DesignIR["combinations"]> = {
      pairing: measuredIr.combinations?.pairing ?? {
        borderTintMatchesFillHue: true,
        numericUsesMono: true,
        largeTypeLightWeight: true,
        smallTypeAvoidLightWeight: true,
        smallElementsPillThresholdPx: 36,
        noChromaticTextOnDarkNeutral: true,
        largeTypeFullContrast: true
      },
      proportion: {
        maxPrimariesPerGroup: Math.round(
          clamp(Number(prop.maxPrimariesPerGroup ?? measuredIr.combinations?.proportion.maxPrimariesPerGroup ?? 1), 1, 5)
        ),
        maxAccentSharePct: clamp(
          Number(prop.maxAccentSharePct ?? measuredIr.combinations?.proportion.maxAccentSharePct ?? 12),
          0,
          100
        ),
        maxGlassSharePct: clamp(
          Number(prop.maxGlassSharePct ?? measuredIr.combinations?.proportion.maxGlassSharePct ?? 0),
          0,
          100
        ),
        minContentSharePct: clamp(
          Number(prop.minContentSharePct ?? measuredIr.combinations?.proportion.minContentSharePct ?? 60),
          0,
          100
        ),
        maxDistinctRadii: Math.round(
          clamp(Number(prop.maxDistinctRadii ?? measuredIr.combinations?.proportion.maxDistinctRadii ?? 4), 1, 12)
        )
      },
      personality: {
        brandCharacter: cleanStr(vlm.brandCharacter, "Measured studio interface"),
        energyBand,
        signatures: cleanStrArray(vlm.signatures, ["calibrated neutral ground"]),
        delightMode: cleanStr(vlm.delightMode, "restrained_precision").replace(/[^a-zA-Z0-9_ -]/g, "_")
      }
    };

    const slug = measuredIr.id.replace(/^ir:/, "");
    const rhythmNote = cleanStr(
      vlm.negativeSpaceRhythm,
      "Balanced negative space framing the primary subject."
    );
    const vlmExemplar: ExemplarNode = {
      id: `ex:${slug}:vlm-semantic`,
      sourceId: measuredIr.source.id,
      dimension: "layout",
      ontologyNodeId: "combinations.personality",
      layer: "combinations",
      name: `${measuredIr.name} visual hierarchy`,
      archetype: mergedCombinations.personality.delightMode,
      structuralSignature: mergedCombinations.personality.signatures,
      parameterAnchors: {
        negativeSpaceRhythm: rhythmNote,
        maxAccentSharePct: mergedCombinations.proportion.maxAccentSharePct,
        minContentSharePct: mergedCombinations.proportion.minContentSharePct
      },
      qualitativeFeel: `${mergedCombinations.personality.brandCharacter}. ${rhythmNote}`,
      antiExemplars: cleanStrArray(vlm.antiExemplars, ["uncalibrated visual clutter"]),
      epistemic: "inferred",
      referenceUrl: measuredIr.source.url
    };

    // Never overwrite measured visual, typography, layout, components, motion, or voice tokens
    const mergedIr = parseDesignIR({
      ...measuredIr,
      combinations: mergedCombinations,
      exemplars: [
        ...measuredIr.exemplars.filter((e) => e.id !== vlmExemplar.id),
        vlmExemplar
      ]
    });

    return {
      ir: sanitizeIRForPublicExport(mergedIr),
      vlmApplied: true,
      telemetry: {
        ...completion.usage,
        fallbackUsed: false
      }
    };
  } catch (err) {
    if (err instanceof SpendCapExceededError) {
      throw err;
    }
    throw err;
  } finally {
    if (existsSync(tempScreenshotPath)) {
      rmSync(tempScreenshotPath, { force: true });
    }
  }
}
