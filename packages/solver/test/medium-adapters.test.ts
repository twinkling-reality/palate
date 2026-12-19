import { describe, expect, it } from "vitest";
import { parseRenderedObservation } from "@palate/ir";
import {
  DEFAULT_MEDIUM_REGISTRY,
  MediumAdapterRegistry,
  computeCrossMediumDiff,
  evaluateRenderCheck,
  synthesizeAndGateCheck,
  type MediumAdapter
} from "../src/index.js";

describe("@palate/solver pluggable MediumAdapter registry and cross-medium checks", () => {
  it("evaluates web_dom hover_wash_only and reduced_motion_declared checks via adapter and acceptance gating", () => {
    const before = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:web:before",
      capturedAt: "2026-12-18T12:00:00.000Z",
      context: {
        productType: "workspace_ui",
        platform: "web",
        surface: "dock_toolbar",
        formFactor: "laptop",
        occasion: "hover_audit",
        medium: "web_dom"
      },
      viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
      scroll: { x: 0, y: 0, docHeightPx: 900 },
      pageBackgroundHex: "#eaeaea",
      boxes: [],
      interactiveStates: [
        {
          boxKey: "button:cloud#1",
          selector: ".dock-mode-btn",
          restBgHex: "#ffffff",
          hoverBgHex: "#050505",
          restBorderHex: "#d4d4d4",
          hoverBorderHex: "#386a34",
          focusOutlineWidthPx: 0,
          focusOutlineStyle: "none",
          focusOutlineColorHex: null,
          hoverLayoutShiftPx: 2,
          focusLayoutShiftPx: 0,
          hoverUsesWashOnly: false
        }
      ],
      reducedMotionDeclared: false
    });

    const after = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:web:after",
      capturedAt: "2026-12-18T12:05:00.000Z",
      context: before.context,
      viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
      scroll: { x: 0, y: 0, docHeightPx: 900 },
      pageBackgroundHex: "#eaeaea",
      boxes: [],
      interactiveStates: [
        {
          boxKey: "button:cloud#1",
          selector: ".dock-mode-btn",
          restBgHex: "#ffffff",
          hoverBgHex: "#f3f3f3",
          restBorderHex: "#d4d4d4",
          hoverBorderHex: "#d4d4d4",
          focusOutlineWidthPx: 2,
          focusOutlineStyle: "solid",
          focusOutlineColorHex: "#386a34",
          hoverLayoutShiftPx: 0,
          focusLayoutShiftPx: 0,
          hoverUsesWashOnly: true
        }
      ],
      reducedMotionDeclared: true
    });

    const hoverGate = synthesizeAndGateCheck(
      { id: "chk:hover-1", trajectoryId: "traj:web-1", kind: "hover_wash_only" },
      before,
      after
    );
    expect(hoverGate.gateState).toBe("active");
    expect(hoverGate.medium).toBe("web_dom");

    const motionGate = synthesizeAndGateCheck(
      { id: "chk:motion-1", trajectoryId: "traj:web-1", kind: "reduced_motion_declared" },
      before,
      after
    );
    expect(motionGate.gateState).toBe("active");
  });

  it("diffs and acceptance-gates timeline_cut checks (max_held_frame_ms, shot_duration_bounds, cut_pacing_variance)", () => {
    const before = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:tl:before",
      capturedAt: "2026-12-18T12:00:00.000Z",
      context: {
        productType: "product_film",
        platform: "video_timeline",
        surface: "hero_cut",
        formFactor: "monitor",
        occasion: "pacing_pass",
        medium: "timeline_cut"
      },
      payload: {
        medium: "timeline_cut",
        shots: [
          { id: "shot:1", label: "Intro", durationMs: 9200, heldFrameMs: 2400, transitionKind: "hard_cut", jCutOffsetMs: 0 },
          { id: "shot:2", label: "Detail", durationMs: 220, heldFrameMs: 1800, transitionKind: "hard_cut", jCutOffsetMs: 0 }
        ],
        pacingVariance: 0.72,
        fps: 24
      }
    });

    const after = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:tl:after",
      capturedAt: "2026-12-18T12:10:00.000Z",
      context: before.context,
      payload: {
        medium: "timeline_cut",
        shots: [
          { id: "shot:1", label: "Intro", durationMs: 2600, heldFrameMs: 400, transitionKind: "j_cut", jCutOffsetMs: -180 },
          { id: "shot:2", label: "Detail", durationMs: 1900, heldFrameMs: 320, transitionKind: "hard_cut", jCutOffsetMs: 0 }
        ],
        pacingVariance: 0.16,
        fps: 24
      }
    });

    const diff = computeCrossMediumDiff(before, after);
    expect(diff.medium).toBe("timeline_cut");
    expect(diff.mediumDeltas?.maxHeldFrameDeltaMs).toBe(-2000);

    const heldGate = synthesizeAndGateCheck(
      { id: "chk:tl:held", trajectoryId: "traj:tl:1", kind: "max_held_frame_ms", params: { maxMs: 900 } },
      before,
      after
    );
    const durGate = synthesizeAndGateCheck(
      { id: "chk:tl:dur", trajectoryId: "traj:tl:1", kind: "shot_duration_bounds", params: { minMs: 500, maxMs: 5000 } },
      before,
      after
    );
    const paceGate = synthesizeAndGateCheck(
      { id: "chk:tl:pace", trajectoryId: "traj:tl:1", kind: "cut_pacing_variance", params: { minVariance: 0.05, maxVariance: 0.35 } },
      before,
      after
    );

    expect(heldGate.gateState).toBe("active");
    expect(heldGate.medium).toBe("timeline_cut");
    expect(durGate.gateState).toBe("active");
    expect(paceGate.gateState).toBe("active");
  });

  it("diffs and acceptance-gates audio_mix checks (integrated_loudness_lufs, true_peak_ceiling_db, speech_music_ducking_db)", () => {
    const before = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:aud:before",
      capturedAt: "2026-12-18T12:00:00.000Z",
      context: {
        productType: "voice_narration",
        platform: "audio_daw",
        surface: "master_bus",
        formFactor: "monitor",
        occasion: "mastering",
        medium: "audio_mix"
      },
      payload: {
        medium: "audio_mix",
        lufs: -11.4,
        truePeakDb: -0.2,
        speechToMusicDb: 5.5,
        silenceGapMs: 900,
        stemBalance: { speech: 0, music: -5.5 }
      }
    });

    const after = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:aud:after",
      capturedAt: "2026-12-18T12:10:00.000Z",
      context: before.context,
      payload: {
        medium: "audio_mix",
        lufs: -16.1,
        truePeakDb: -1.3,
        speechToMusicDb: 15.0,
        silenceGapMs: 320,
        stemBalance: { speech: 0, music: -15.0 }
      }
    });

    const diff = computeCrossMediumDiff(before, after);
    expect(diff.medium).toBe("audio_mix");
    expect(diff.mediumDeltas?.lufsDelta).toBe(-4.7);

    expect(
      synthesizeAndGateCheck(
        { id: "chk:aud:lufs", trajectoryId: "traj:aud:1", kind: "integrated_loudness_lufs", params: { targetLufs: -16, toleranceDb: 1.5 } },
        before,
        after
      ).gateState
    ).toBe("active");

    expect(
      synthesizeAndGateCheck(
        { id: "chk:aud:peak", trajectoryId: "traj:aud:1", kind: "true_peak_ceiling_db", params: { maxDb: -1.0 } },
        before,
        after
      ).gateState
    ).toBe("active");

    expect(
      synthesizeAndGateCheck(
        { id: "chk:aud:duck", trajectoryId: "traj:aud:1", kind: "speech_music_ducking_db", params: { minSeparationDb: 12 } },
        before,
        after
      ).gateState
    ).toBe("active");
  });

  it("diffs and acceptance-gates prose_doc checks (no_em_dash, max_avg_sentence_words, no_banned_filler) and supports custom adapters", () => {
    const before = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:prose:before",
      capturedAt: "2026-12-18T12:00:00.000Z",
      context: {
        productType: "product_docs",
        platform: "docs_prose",
        surface: "changelog",
        formFactor: "laptop",
        occasion: "copy_review",
        medium: "prose_doc"
      },
      payload: {
        medium: "prose_doc",
        blocks: [
          {
            id: "blk:1",
            kind: "paragraph",
            text: "We are delighted to seamlessly unlock a brand new experience \u2014 please leverage this comprehensive capability across every single workflow you build today."
          }
        ],
        sentenceLengths: [26],
        punctuationCounts: { emDash: 1, exclamation: 0, middleDot: 0, semicolon: 0 },
        registerCues: ["marketing_hype"]
      }
    });

    const after = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:prose:after",
      capturedAt: "2026-12-18T12:05:00.000Z",
      context: before.context,
      payload: {
        medium: "prose_doc",
        blocks: [
          {
            id: "blk:1",
            kind: "paragraph",
            text: "Checks run before review. Active rules fail on rejected renders and pass on kept renders."
          }
        ],
        sentenceLengths: [4, 11],
        punctuationCounts: { emDash: 0, exclamation: 0, middleDot: 0, semicolon: 0 },
        registerCues: ["plain_english", "outcome_first"]
      }
    });

    const diff = computeCrossMediumDiff(before, after);
    expect(diff.medium).toBe("prose_doc");
    expect(diff.mediumDeltas?.emDashDelta).toBe(-1);

    expect(
      synthesizeAndGateCheck(
        { id: "chk:p:dash", trajectoryId: "traj:p:1", kind: "no_em_dash" },
        before,
        after
      ).gateState
    ).toBe("active");

    expect(
      synthesizeAndGateCheck(
        { id: "chk:p:len", trajectoryId: "traj:p:1", kind: "max_avg_sentence_words", params: { maxWords: 16 } },
        before,
        after
      ).gateState
    ).toBe("active");

    expect(
      synthesizeAndGateCheck(
        { id: "chk:p:filler", trajectoryId: "traj:p:1", kind: "no_banned_filler" },
        before,
        after
      ).gateState
    ).toBe("active");

    // Verify pluggable custom adapter registration
    const customRegistry = new MediumAdapterRegistry(DEFAULT_MEDIUM_REGISTRY.list());
    const customAdapter: MediumAdapter = {
      medium: "custom",
      supportedCheckKinds: ["metric_bounds", "tactile_fillet_min"],
      diff: () => ({
        medium: "custom",
        summary: "Updated fillet radius.",
        metricsDelta: { filletMm: 0.7 },
        changedItems: [{ key: "housing", field: "filletMm", before: 0.8, after: 1.5 }]
      }),
      evaluateCheck: (spec, observation) => {
        const val =
          observation.payload?.medium === "custom" ? Number(observation.payload.metrics.filletMm ?? 0) : 0;
        const min = Number(spec.params.minMm ?? 1.2);
        return {
          kind: spec.kind,
          pass: val >= min,
          measured: { filletMm: val, minMm: min },
          failingBoxKeys: val >= min ? [] : ["housing"],
          message: val >= min ? "Fillet meets tactile minimum." : "Fillet edge too sharp."
        };
      }
    };
    customRegistry.register(customAdapter);

    const sharp = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:cad:before",
      capturedAt: "2026-12-18T12:00:00.000Z",
      context: {
        productType: "hardware_enclosure",
        platform: "industrial_cad",
        surface: "outer_bezel",
        formFactor: "handheld",
        occasion: "ergonomics",
        medium: "custom"
      },
      payload: {
        medium: "custom",
        mediumName: "industrial_cad",
        metrics: { filletMm: 0.6 }
      }
    });

    const chamfered = parseRenderedObservation({
      ...sharp,
      id: "obs:cad:after",
      payload: {
        medium: "custom",
        mediumName: "industrial_cad",
        metrics: { filletMm: 1.5 }
      }
    });

    const customGate = synthesizeAndGateCheck(
      { id: "chk:cad:fillet", trajectoryId: "traj:cad:1", kind: "tactile_fillet_min", params: { minMm: 1.2 } },
      sharp,
      chamfered,
      customRegistry
    );
    expect(customGate.gateState).toBe("active");
    expect(evaluateRenderCheck({ kind: "metric_bounds", params: { metric: "filletMm", min: 1.0, max: 2.0 } }, chamfered).pass).toBe(true);
  });
});
