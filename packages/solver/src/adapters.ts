import {
  computeRenderedDiff,
  getObservationMedium,
  getObservationPayload,
  type MediumDeltaItem,
  type MediumKind,
  type RenderedDiff,
  type RenderedObservation
} from "@palate/ir";
import {
  evaluateWebDomRenderCheck,
  type RenderCheckResult,
  type RenderCheckSpec
} from "./renderChecks.js";

export interface MediumDiffResult {
  medium: MediumKind;
  summary: string;
  metricsDelta: Record<string, number | string | boolean | null>;
  changedItems: MediumDeltaItem[];
  renderedDiff?: RenderedDiff;
}

export interface MediumAdapter {
  readonly medium: MediumKind;
  readonly supportedCheckKinds: readonly string[];
  diff(before: RenderedObservation, after: RenderedObservation): MediumDiffResult;
  evaluateCheck(
    spec: RenderCheckSpec,
    observation: RenderedObservation,
    baseline?: RenderedObservation
  ): RenderCheckResult;
}

function r1(v: number): number {
  return Math.round(v * 10) / 10;
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export const WEB_DOM_CHECK_KINDS = [
  "actions_on_one_axis",
  "row_same_size",
  "min_hit_target",
  "one_surface",
  "sections_start_closed",
  "opens_beside",
  "opens_on_controls",
  "no_em_dash",
  "no_middle_dots",
  "no_eyebrow_count",
  "apca_contrast",
  "no_overlapping_text",
  "hover_wash_only",
  "reduced_motion_declared",
  "visual_hierarchy_separation",
  "alignment_rail_discipline",
  "whitespace_breathing_room",
  "typographic_measure_bounds",
  "motion_zero_layout_shift"
] as const;

export const TIMELINE_CUT_CHECK_KINDS = [
  "max_held_frame_ms",
  "shot_duration_bounds",
  "cut_pacing_variance"
] as const;

export const AUDIO_MIX_CHECK_KINDS = [
  "integrated_loudness_lufs",
  "true_peak_ceiling_db",
  "speech_music_ducking_db"
] as const;

export const PROSE_DOC_CHECK_KINDS = [
  "no_em_dash",
  "max_avg_sentence_words",
  "no_banned_filler"
] as const;

export const CUSTOM_CHECK_KINDS = ["metric_bounds"] as const;

const DEFAULT_BANNED_FILLER = [
  "please",
  "sorry",
  "maybe",
  "delighted",
  "seamless",
  "seamlessly",
  "leverage",
  "unlock"
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function computeSentenceWordCounts(texts: readonly string[]): number[] {
  const counts: number[] = [];
  for (const text of texts) {
    const sentences = text
      .split(/[.!?]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of sentences) {
      const words = s.split(/\s+/).filter(Boolean).length;
      if (words > 0) counts.push(words);
    }
  }
  return counts;
}

export const webDomAdapter: MediumAdapter = {
  medium: "web_dom",
  supportedCheckKinds: WEB_DOM_CHECK_KINDS,
  diff(before, after): MediumDiffResult {
    const baseDiff = computeRenderedDiff(before, after);
    const changedItems: MediumDeltaItem[] = baseDiff.styleChanges.map((sc) => ({
      key: sc.key,
      field: sc.property,
      before: sc.before,
      after: sc.after
    }));
    const metricsDelta: Record<string, number | string | boolean | null> = {
      boxCountDelta: baseDiff.topologySignals.boxCountDelta,
      maxMainShiftPx: baseDiff.topologySignals.maxMainShiftPx,
      buttonRowSpreadDeltaPx: r1(
        baseDiff.topologySignals.buttonRowSpreadAfterPx -
          baseDiff.topologySignals.buttonRowSpreadBeforePx
      ),
      movedBoxes: baseDiff.movedBoxes.length,
      styleChanges: baseDiff.styleChanges.length
    };
    return {
      medium: "web_dom",
      summary: `Web DOM diff: ${baseDiff.addedBoxKeys.length} added, ${baseDiff.removedBoxKeys.length} removed, ${baseDiff.movedBoxes.length} moved, ${baseDiff.styleChanges.length} style changes.`,
      metricsDelta,
      changedItems,
      renderedDiff: {
        ...baseDiff,
        medium: "web_dom",
        mediumDeltas: metricsDelta,
        changedItems
      }
    };
  },
  evaluateCheck(spec, observation, baseline): RenderCheckResult {
    return evaluateWebDomRenderCheck(spec, observation, baseline);
  }
};

export const timelineCutAdapter: MediumAdapter = {
  medium: "timeline_cut",
  supportedCheckKinds: TIMELINE_CUT_CHECK_KINDS,
  diff(before, after): MediumDiffResult {
    const bp = getObservationPayload(before);
    const ap = getObservationPayload(after);
    if (bp.medium !== "timeline_cut" || ap.medium !== "timeline_cut") {
      return {
        medium: "timeline_cut",
        summary: "Mismatched payload medium for timeline_cut diff.",
        metricsDelta: {},
        changedItems: []
      };
    }

    const beforeTotalMs = bp.shots.reduce((acc, s) => acc + s.durationMs, 0);
    const afterTotalMs = ap.shots.reduce((acc, s) => acc + s.durationMs, 0);
    const beforeMaxHeld = Math.max(0, ...bp.shots.map((s) => s.heldFrameMs));
    const afterMaxHeld = Math.max(0, ...ap.shots.map((s) => s.heldFrameMs));

    const beforeMap = new Map(bp.shots.map((s) => [s.id, s]));
    const changedItems: MediumDeltaItem[] = [];
    for (const shot of ap.shots) {
      const prev = beforeMap.get(shot.id);
      if (!prev) {
        changedItems.push({ key: shot.id, field: "durationMs", before: null, after: shot.durationMs });
        continue;
      }
      if (prev.durationMs !== shot.durationMs) {
        changedItems.push({
          key: shot.id,
          field: "durationMs",
          before: prev.durationMs,
          after: shot.durationMs
        });
      }
      if (prev.heldFrameMs !== shot.heldFrameMs) {
        changedItems.push({
          key: shot.id,
          field: "heldFrameMs",
          before: prev.heldFrameMs,
          after: shot.heldFrameMs
        });
      }
      if (prev.transitionKind !== shot.transitionKind) {
        changedItems.push({
          key: shot.id,
          field: "transitionKind",
          before: prev.transitionKind,
          after: shot.transitionKind
        });
      }
      if (prev.jCutOffsetMs !== shot.jCutOffsetMs) {
        changedItems.push({
          key: shot.id,
          field: "jCutOffsetMs",
          before: prev.jCutOffsetMs,
          after: shot.jCutOffsetMs
        });
      }
    }

    const metricsDelta = {
      shotCountDelta: ap.shots.length - bp.shots.length,
      totalDurationDeltaMs: r1(afterTotalMs - beforeTotalMs),
      maxHeldFrameDeltaMs: r1(afterMaxHeld - beforeMaxHeld),
      pacingVarianceDelta: r2(ap.pacingVariance - bp.pacingVariance)
    };

    return {
      medium: "timeline_cut",
      summary: `Timeline cut diff: total duration ${metricsDelta.totalDurationDeltaMs}ms, max held frame ${metricsDelta.maxHeldFrameDeltaMs}ms, pacing variance ${metricsDelta.pacingVarianceDelta}.`,
      metricsDelta,
      changedItems
    };
  },
  evaluateCheck(spec, observation): RenderCheckResult {
    const payload = getObservationPayload(observation);
    if (payload.medium !== "timeline_cut") {
      return {
        kind: spec.kind,
        pass: true,
        measured: { skipped: true },
        failingBoxKeys: [],
        message: `Check '${spec.kind}' requires timeline_cut payload.`
      };
    }

    switch (spec.kind) {
      case "max_held_frame_ms": {
        const maxMs = Number(spec.params.maxMs ?? 1200);
        const failing = payload.shots.filter((s) => s.heldFrameMs > maxMs);
        const maxObserved = Math.max(0, ...payload.shots.map((s) => s.heldFrameMs));
        const pass = failing.length === 0;
        return {
          kind: spec.kind,
          pass,
          measured: { maxObservedHeldFrameMs: r1(maxObserved), limitMs: maxMs, shots: payload.shots.length },
          failingBoxKeys: failing.map((s) => s.id),
          message: pass
            ? `All ${payload.shots.length} shots keep held frames <= ${maxMs}ms (max ${r1(maxObserved)}ms).`
            : `${failing.length} shot(s) exceed held-frame ceiling of ${maxMs}ms (max ${r1(maxObserved)}ms).`
        };
      }

      case "shot_duration_bounds": {
        const minMs = Number(spec.params.minMs ?? 400);
        const maxMs = Number(spec.params.maxMs ?? 8000);
        const failing = payload.shots.filter((s) => s.durationMs < minMs || s.durationMs > maxMs);
        const minObs = Math.min(...payload.shots.map((s) => s.durationMs));
        const maxObs = Math.max(...payload.shots.map((s) => s.durationMs));
        const pass = failing.length === 0;
        return {
          kind: spec.kind,
          pass,
          measured: { minObservedMs: r1(minObs), maxObservedMs: r1(maxObs), minMs, maxMs },
          failingBoxKeys: failing.map((s) => s.id),
          message: pass
            ? `All ${payload.shots.length} shots fall within [${minMs}ms, ${maxMs}ms].`
            : `${failing.length} shot(s) fall outside [${minMs}ms, ${maxMs}ms] duration bounds.`
        };
      }

      case "cut_pacing_variance": {
        const minVariance = Number(spec.params.minVariance ?? 0.05);
        const maxVariance = Number(spec.params.maxVariance ?? 0.45);
        const pass = payload.pacingVariance >= minVariance && payload.pacingVariance <= maxVariance;
        return {
          kind: spec.kind,
          pass,
          measured: {
            pacingVariance: r2(payload.pacingVariance),
            minVariance,
            maxVariance
          },
          failingBoxKeys: pass ? [] : ["timeline:pacing"],
          message: pass
            ? `Cut pacing variance ${r2(payload.pacingVariance)} stays inside [${minVariance}, ${maxVariance}].`
            : `Cut pacing variance ${r2(payload.pacingVariance)} is outside [${minVariance}, ${maxVariance}].`
        };
      }

      default:
        return {
          kind: spec.kind,
          pass: true,
          measured: {},
          failingBoxKeys: [],
          message: `Unregistered timeline_cut check '${spec.kind}' skipped.`
        };
    }
  }
};

export const audioMixAdapter: MediumAdapter = {
  medium: "audio_mix",
  supportedCheckKinds: AUDIO_MIX_CHECK_KINDS,
  diff(before, after): MediumDiffResult {
    const bp = getObservationPayload(before);
    const ap = getObservationPayload(after);
    if (bp.medium !== "audio_mix" || ap.medium !== "audio_mix") {
      return {
        medium: "audio_mix",
        summary: "Mismatched payload medium for audio_mix diff.",
        metricsDelta: {},
        changedItems: []
      };
    }

    const changedItems: MediumDeltaItem[] = [];
    const scalarFields: Array<["lufs" | "truePeakDb" | "speechToMusicDb" | "silenceGapMs", number, number]> = [
      ["lufs", bp.lufs, ap.lufs],
      ["truePeakDb", bp.truePeakDb, ap.truePeakDb],
      ["speechToMusicDb", bp.speechToMusicDb, ap.speechToMusicDb],
      ["silenceGapMs", bp.silenceGapMs, ap.silenceGapMs]
    ];
    for (const [field, bVal, aVal] of scalarFields) {
      if (bVal !== aVal) {
        changedItems.push({ key: "master_bus", field, before: bVal, after: aVal });
      }
    }

    const stemKeys = new Set([...Object.keys(bp.stemBalance), ...Object.keys(ap.stemBalance)]);
    for (const stem of stemKeys) {
      const prev = bp.stemBalance[stem] ?? null;
      const next = ap.stemBalance[stem] ?? null;
      if (prev !== next) {
        changedItems.push({ key: `stem:${stem}`, field: "gainDb", before: prev, after: next });
      }
    }

    const metricsDelta = {
      lufsDelta: r2(ap.lufs - bp.lufs),
      truePeakDeltaDb: r2(ap.truePeakDb - bp.truePeakDb),
      speechToMusicDeltaDb: r2(ap.speechToMusicDb - bp.speechToMusicDb),
      silenceGapDeltaMs: r1(ap.silenceGapMs - bp.silenceGapMs)
    };

    return {
      medium: "audio_mix",
      summary: `Audio mix diff: LUFS ${metricsDelta.lufsDelta}, true peak ${metricsDelta.truePeakDeltaDb} dB, ducking ${metricsDelta.speechToMusicDeltaDb} dB.`,
      metricsDelta,
      changedItems
    };
  },
  evaluateCheck(spec, observation): RenderCheckResult {
    const payload = getObservationPayload(observation);
    if (payload.medium !== "audio_mix") {
      return {
        kind: spec.kind,
        pass: true,
        measured: { skipped: true },
        failingBoxKeys: [],
        message: `Check '${spec.kind}' requires audio_mix payload.`
      };
    }

    switch (spec.kind) {
      case "integrated_loudness_lufs": {
        const targetLufs = Number(spec.params.targetLufs ?? -16);
        const toleranceDb = Number(spec.params.toleranceDb ?? 1.5);
        const delta = Math.abs(payload.lufs - targetLufs);
        const pass = delta <= toleranceDb;
        return {
          kind: spec.kind,
          pass,
          measured: {
            lufs: r2(payload.lufs),
            targetLufs,
            toleranceDb,
            deviationDb: r2(delta)
          },
          failingBoxKeys: pass ? [] : ["master_bus:lufs"],
          message: pass
            ? `Integrated loudness ${r2(payload.lufs)} LUFS is within +/-${toleranceDb} dB of ${targetLufs} LUFS.`
            : `Integrated loudness ${r2(payload.lufs)} LUFS deviates ${r2(delta)} dB from ${targetLufs} LUFS.`
        };
      }

      case "true_peak_ceiling_db": {
        const maxDb = Number(spec.params.maxDb ?? -1.0);
        const pass = payload.truePeakDb <= maxDb;
        return {
          kind: spec.kind,
          pass,
          measured: { truePeakDb: r2(payload.truePeakDb), maxDb },
          failingBoxKeys: pass ? [] : ["master_bus:true_peak"],
          message: pass
            ? `True peak ${r2(payload.truePeakDb)} dBTP stays under ceiling ${maxDb} dBTP.`
            : `True peak ${r2(payload.truePeakDb)} dBTP exceeds ceiling ${maxDb} dBTP.`
        };
      }

      case "speech_music_ducking_db": {
        const minSeparationDb = Number(spec.params.minSeparationDb ?? 12);
        const pass = payload.speechToMusicDb >= minSeparationDb;
        return {
          kind: spec.kind,
          pass,
          measured: { speechToMusicDb: r2(payload.speechToMusicDb), minSeparationDb },
          failingBoxKeys: pass ? [] : ["stem:music"],
          message: pass
            ? `Speech-to-music separation ${r2(payload.speechToMusicDb)} dB meets >= ${minSeparationDb} dB.`
            : `Speech-to-music separation ${r2(payload.speechToMusicDb)} dB falls below ${minSeparationDb} dB.`
        };
      }

      default:
        return {
          kind: spec.kind,
          pass: true,
          measured: {},
          failingBoxKeys: [],
          message: `Unregistered audio_mix check '${spec.kind}' skipped.`
        };
    }
  }
};

export const proseDocAdapter: MediumAdapter = {
  medium: "prose_doc",
  supportedCheckKinds: PROSE_DOC_CHECK_KINDS,
  diff(before, after): MediumDiffResult {
    const bp = getObservationPayload(before);
    const ap = getObservationPayload(after);
    if (bp.medium !== "prose_doc" || ap.medium !== "prose_doc") {
      return {
        medium: "prose_doc",
        summary: "Mismatched payload medium for prose_doc diff.",
        metricsDelta: {},
        changedItems: []
      };
    }

    const bLens = bp.sentenceLengths.length > 0 ? bp.sentenceLengths : computeSentenceWordCounts(bp.blocks.map((b) => b.text));
    const aLens = ap.sentenceLengths.length > 0 ? ap.sentenceLengths : computeSentenceWordCounts(ap.blocks.map((b) => b.text));
    const bAvg = bLens.length > 0 ? bLens.reduce((s, n) => s + n, 0) / bLens.length : 0;
    const aAvg = aLens.length > 0 ? aLens.reduce((s, n) => s + n, 0) / aLens.length : 0;

    const beforeMap = new Map(bp.blocks.map((b) => [b.id, b]));
    const changedItems: MediumDeltaItem[] = [];
    for (const blk of ap.blocks) {
      const prev = beforeMap.get(blk.id);
      if (!prev) {
        changedItems.push({ key: blk.id, field: "text", before: null, after: blk.text });
      } else if (prev.text !== blk.text) {
        changedItems.push({ key: blk.id, field: "text", before: prev.text, after: blk.text });
      }
    }

    const metricsDelta = {
      blockCountDelta: ap.blocks.length - bp.blocks.length,
      avgSentenceWordsDelta: r2(aAvg - bAvg),
      emDashDelta: ap.punctuationCounts.emDash - bp.punctuationCounts.emDash,
      exclamationDelta: ap.punctuationCounts.exclamation - bp.punctuationCounts.exclamation
    };

    return {
      medium: "prose_doc",
      summary: `Prose diff: avg sentence ${metricsDelta.avgSentenceWordsDelta} words, em dashes ${metricsDelta.emDashDelta}, ${changedItems.length} block(s) changed.`,
      metricsDelta,
      changedItems
    };
  },
  evaluateCheck(spec, observation): RenderCheckResult {
    const payload = getObservationPayload(observation);
    if (payload.medium !== "prose_doc") {
      return {
        kind: spec.kind,
        pass: true,
        measured: { skipped: true },
        failingBoxKeys: [],
        message: `Check '${spec.kind}' requires prose_doc payload.`
      };
    }

    switch (spec.kind) {
      case "no_em_dash": {
        const badBlocks = payload.blocks.filter((b) => b.text.includes("\u2014"));
        const totalHits = Math.max(badBlocks.length, payload.punctuationCounts.emDash);
        const pass = totalHits === 0;
        return {
          kind: spec.kind,
          pass,
          measured: { emDashCount: totalHits, offendingBlocks: badBlocks.length },
          failingBoxKeys: badBlocks.map((b) => b.id),
          message: pass
            ? "Zero em dash characters in prose document."
            : `Detected ${totalHits} em dash character(s) in prose document.`
        };
      }

      case "max_avg_sentence_words": {
        const maxWords = Number(spec.params.maxWords ?? 20);
        const lengths =
          payload.sentenceLengths.length > 0
            ? payload.sentenceLengths
            : computeSentenceWordCounts(payload.blocks.map((b) => b.text));
        const avgWords =
          lengths.length > 0 ? lengths.reduce((sum, n) => sum + n, 0) / lengths.length : 0;
        const pass = avgWords <= maxWords;
        return {
          kind: spec.kind,
          pass,
          measured: { avgSentenceWords: r2(avgWords), maxWords, sentences: lengths.length },
          failingBoxKeys: pass ? [] : ["prose:cadence"],
          message: pass
            ? `Average sentence length ${r2(avgWords)} words meets <= ${maxWords} words.`
            : `Average sentence length ${r2(avgWords)} words exceeds ${maxWords} word ceiling.`
        };
      }

      case "no_banned_filler": {
        const patterns = Array.isArray(spec.params.patterns)
          ? spec.params.patterns.map(String)
          : DEFAULT_BANNED_FILLER;
        const regexes = patterns.map((p) => new RegExp(`\\b${escapeRegExp(p)}\\b`, "i"));
        const badBlocks: string[] = [];
        const matchedWords = new Set<string>();
        for (const blk of payload.blocks) {
          for (let i = 0; i < regexes.length; i++) {
            if (regexes[i]!.test(blk.text)) {
              if (!badBlocks.includes(blk.id)) badBlocks.push(blk.id);
              matchedWords.add(patterns[i]!);
            }
          }
        }
        const pass = badBlocks.length === 0;
        return {
          kind: spec.kind,
          pass,
          measured: { hits: matchedWords.size, offendingBlocks: badBlocks.length },
          failingBoxKeys: badBlocks,
          message: pass
            ? "Zero banned filler terms found in prose blocks."
            : `Found banned filler term(s) (${[...matchedWords].join(", ")}) in ${badBlocks.length} block(s).`
        };
      }

      default:
        return {
          kind: spec.kind,
          pass: true,
          measured: {},
          failingBoxKeys: [],
          message: `Unregistered prose_doc check '${spec.kind}' skipped.`
        };
    }
  }
};

export const customMediumAdapter: MediumAdapter = {
  medium: "custom",
  supportedCheckKinds: CUSTOM_CHECK_KINDS,
  diff(before, after): MediumDiffResult {
    const bp = getObservationPayload(before);
    const ap = getObservationPayload(after);
    if (bp.medium !== "custom" || ap.medium !== "custom") {
      return {
        medium: "custom",
        summary: "Mismatched payload medium for custom diff.",
        metricsDelta: {},
        changedItems: []
      };
    }

    const keys = new Set([...Object.keys(bp.metrics), ...Object.keys(ap.metrics)]);
    const metricsDelta: Record<string, number | string | boolean | null> = {};
    const changedItems: MediumDeltaItem[] = [];

    for (const key of keys) {
      const prev = bp.metrics[key] ?? null;
      const next = ap.metrics[key] ?? null;
      if (prev !== next) {
        changedItems.push({ key: "metrics", field: key, before: prev, after: next });
        if (typeof prev === "number" && typeof next === "number") {
          metricsDelta[`${key}Delta`] = r2(next - prev);
        } else {
          metricsDelta[key] = next;
        }
      }
    }

    return {
      medium: "custom",
      summary: `Custom medium diff: ${changedItems.length} metric(s) changed.`,
      metricsDelta,
      changedItems
    };
  },
  evaluateCheck(spec, observation): RenderCheckResult {
    const payload = getObservationPayload(observation);
    if (payload.medium !== "custom") {
      return {
        kind: spec.kind,
        pass: true,
        measured: { skipped: true },
        failingBoxKeys: [],
        message: `Check '${spec.kind}' requires custom payload.`
      };
    }

    if (spec.kind === "metric_bounds") {
      const metric = String(spec.params.metric ?? "");
      const rawVal = payload.metrics[metric];
      if (typeof rawVal !== "number") {
        return {
          kind: spec.kind,
          pass: false,
          measured: { metric, found: false },
          failingBoxKeys: [metric || "metrics"],
          message: `Numeric metric '${metric}' is missing from custom observation.`
        };
      }
      const min = spec.params.min !== undefined ? Number(spec.params.min) : -Infinity;
      const max = spec.params.max !== undefined ? Number(spec.params.max) : Infinity;
      const pass = rawVal >= min && rawVal <= max;
      return {
        kind: spec.kind,
        pass,
        measured: { metric, value: r2(rawVal), min: Number.isFinite(min) ? min : "none", max: Number.isFinite(max) ? max : "none" },
        failingBoxKeys: pass ? [] : [metric],
        message: pass
          ? `Metric '${metric}' (${r2(rawVal)}) is within configured bounds.`
          : `Metric '${metric}' (${r2(rawVal)}) fell outside bounds.`
      };
    }

    return {
      kind: spec.kind,
      pass: true,
      measured: {},
      failingBoxKeys: [],
      message: `Unregistered custom check '${spec.kind}' skipped.`
    };
  }
};

export class MediumAdapterRegistry {
  private readonly adapters = new Map<MediumKind, MediumAdapter>();

  constructor(initialAdapters: readonly MediumAdapter[] = []) {
    for (const adapter of initialAdapters) {
      this.adapters.set(adapter.medium, adapter);
    }
  }

  register(adapter: MediumAdapter): void {
    this.adapters.set(adapter.medium, adapter);
  }

  get(medium: MediumKind): MediumAdapter {
    const found = this.adapters.get(medium);
    if (found) return found;
    return customMediumAdapter;
  }

  list(): MediumAdapter[] {
    return [...this.adapters.values()];
  }

  listCheckKinds(medium: MediumKind): readonly string[] {
    return this.get(medium).supportedCheckKinds;
  }
}

export const DEFAULT_MEDIUM_REGISTRY = new MediumAdapterRegistry([
  webDomAdapter,
  timelineCutAdapter,
  audioMixAdapter,
  proseDocAdapter,
  customMediumAdapter
]);

export function computeCrossMediumDiff(
  before: RenderedObservation,
  after: RenderedObservation,
  registry: MediumAdapterRegistry = DEFAULT_MEDIUM_REGISTRY
): RenderedDiff {
  const medium = getObservationMedium(after);
  const adapter = registry.get(medium);
  const res = adapter.diff(before, after);
  if (res.renderedDiff) {
    return {
      ...res.renderedDiff,
      medium,
      summary: res.summary,
      mediumDeltas: res.metricsDelta,
      changedItems: res.changedItems
    };
  }
  return {
    medium,
    summary: res.summary,
    addedBoxKeys: [],
    removedBoxKeys: [],
    movedBoxes: [],
    styleChanges: [],
    copyChanges: { added: [], removed: [] },
    topologySignals: {
      boxCountDelta: 0,
      maxMainShiftPx: 0,
      buttonRowSpreadBeforePx: 0,
      buttonRowSpreadAfterPx: 0,
      navLandmarkDelta: 0,
      switcherGroupDelta: 0
    },
    mediumDeltas: res.metricsDelta,
    changedItems: res.changedItems
  };
}
