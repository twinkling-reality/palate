import { describe, expect, it } from "vitest";
import { parseTasteRegimeKey } from "../src/regime.js";
import {
  ObservationPayloadSchema,
  computeRenderedDiff,
  getObservationMedium,
  getObservationPayload,
  parsePreferenceTrajectory,
  parseRenderedObservation,
  resolveTrajectoryMedium,
  type RenderedObservation
} from "../src/trajectory.js";

function makeObservation(overrides: Partial<RenderedObservation> = {}): RenderedObservation {
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: "obs:before-1",
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "spatial_webgpu_studio",
      platform: "web",
      surface: "inspector_drawer",
      formFactor: "laptop",
      occasion: "inspect"
    },
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: "#eaeaea",
    boxes: [
      {
        id: 1,
        key: "main:doc#1",
        parentId: null,
        tag: "main",
        role: "main",
        headingLevel: null,
        name: "Document",
        text: "Primary canvas content",
        textLines: 1,
        rect: { x: 40, y: 80, w: 920, h: 600 },
        textExtent: { x: 40, y: 80, w: 220, h: 20 },
        opacity: 1,
        visibleShare: 1,
        position: "static",
        zIndex: 1,
        bgHex: "#eaeaea",
        colorHex: "#050505",
        filled: true,
        bordered: false,
        isMedia: false,
        font: { family: "Geist", sizePx: 15, weight: 400 },
        radiusPx: 0,
        paddingPx: [0, 0, 0, 0],
        focusable: false,
        expanded: null,
        selected: null,
        controlsId: null,
        domId: "doc",
        href: null
      },
      {
        id: 2,
        key: "button:close#1",
        parentId: null,
        tag: "button",
        role: "button",
        headingLevel: null,
        name: "Close",
        text: "Close",
        textLines: 1,
        rect: { x: 1360, y: 24, w: 32, h: 32 },
        textExtent: { x: 1366, y: 32, w: 20, h: 14 },
        opacity: 1,
        visibleShare: 1,
        position: "fixed",
        zIndex: 10,
        bgHex: "#ffffff",
        colorHex: "#050505",
        filled: true,
        bordered: true,
        isMedia: false,
        font: { family: "Geist", sizePx: 13, weight: 500 },
        radiusPx: 8,
        paddingPx: [6, 10, 6, 10],
        focusable: true,
        expanded: null,
        selected: null,
        controlsId: null,
        domId: "btn-close",
        href: null
      },
      {
        id: 3,
        key: "button:remove#1",
        parentId: null,
        tag: "button",
        role: "button",
        headingLevel: null,
        name: "Remove",
        text: "Remove",
        textLines: 1,
        rect: { x: 1060, y: 820, w: 80, h: 32 },
        textExtent: { x: 1072, y: 828, w: 56, h: 14 },
        opacity: 1,
        visibleShare: 1,
        position: "fixed",
        zIndex: 10,
        bgHex: "#ffffff",
        colorHex: "#b53a2a",
        filled: true,
        bordered: true,
        isMedia: false,
        font: { family: "Geist", sizePx: 13, weight: 500 },
        radiusPx: 8,
        paddingPx: [6, 12, 6, 12],
        focusable: true,
        expanded: null,
        selected: null,
        controlsId: null,
        domId: "btn-remove",
        href: null
      }
    ],
    copyLines: [
      { slot: "heading", text: "Inspector", boxKey: "main:doc#1" },
      { slot: "control", text: "Close", boxKey: "button:close#1" }
    ],
    ...overrides
  });
}

describe("@palate/ir lossless trajectory primitives", () => {
  it("accepts open extensible descriptors for future UI paradigms without failing validation", () => {
    const obs = makeObservation({
      context: {
        productType: "volumetric_xr_workbench",
        platform: "vision_spatial_webgpu",
        surface: "floating_orb_inspector",
        formFactor: "spatial_headset",
        occasion: "live_choreography"
      }
    });
    expect(obs.context.productType).toBe("volumetric_xr_workbench");
    expect(obs.context.platform).toBe("vision_spatial_webgpu");
  });

  it("rejects local filesystem paths inside trajectory or observation records", () => {
    const syntheticLocalPath = ["", "Users", "someone", "secret", "Button.tsx"].join("/");
    expect(() =>
      parseRenderedObservation({
        ...makeObservation(),
        codeDiff: {
          filesTouchedCount: 1,
          changedSelectors: [syntheticLocalPath],
          changedTokens: [],
          patchSummary: "Moved close button"
        }
      })
    ).toThrow();
  });

  it("computes deterministic box, style, copy, and topology diffs from beforeRejected to afterKept", () => {
    const before = makeObservation({ id: "obs:before" });
    const after = makeObservation({
      id: "obs:after",
      boxes: [
        before.boxes[0]!,
        {
          ...before.boxes[1]!,
          rect: { x: 1152, y: 820, w: 68, h: 32 },
          radiusPx: 999
        },
        before.boxes[2]!
      ],
      copyLines: [
        { slot: "control", text: "Done", boxKey: "button:close#1" }
      ]
    });

    const diff = computeRenderedDiff(before, after);
    expect(diff.movedBoxes).toHaveLength(1);
    expect(diff.movedBoxes[0]?.key).toBe("button:close#1");
    expect(diff.movedBoxes[0]?.dy).toBe(796);
    expect(diff.styleChanges.some((s) => s.key === "button:close#1" && s.property === "radiusPx")).toBe(true);
    expect(diff.copyChanges.added).toContain("Done");
    expect(diff.copyChanges.removed).toContain("Close");
    expect(diff.topologySignals.maxMainShiftPx).toBe(0);
    expect(diff.topologySignals.buttonRowSpreadBeforePx).toBeGreaterThan(700);
    expect(diff.topologySignals.buttonRowSpreadAfterPx).toBe(0);

    const traj = parsePreferenceTrajectory({
      schemaVersion: "palate.trajectory/v1",
      id: "traj:panel-actions-axis",
      recordedAt: "2026-12-18T12:05:00.000Z",
      source: { kind: "owner_correction", confidence: 0.96 },
      context: after.context,
      beforeRejected: before,
      afterKept: after,
      beforeSummary: "Close sat top-right while Remove sat bottom-left.",
      afterSummary: "Done and Remove sit together on one bottom axis.",
      diff,
      ownerWords: "Keep panel actions together on one axis at the bottom.",
      scope: { level: "platform", platform: "web" },
      ontologyTags: ["layout.grouping", "behaviour.overlays"],
      craftConceptIds: ["craft:actions-on-one-axis"],
      standing: "active",
      supersededBy: null,
      synthesizedChecks: [
        {
          id: "chk:panel-actions-axis",
          trajectoryId: "traj:panel-actions-axis",
          kind: "actions_on_one_axis",
          params: { maxSpreadPx: 4 },
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 0, falseAlarms: 0 }
        }
      ]
    });

    expect(traj.standing).toBe("active");
    expect(traj.supersededBy).toBeNull();
    expect(traj.synthesizedChecks[0]?.gateState).toBe("active");
  });

  it("enforces acceptance-gate invariant: active checks must fail before and pass after", () => {
    const before = makeObservation({ id: "obs:b" });
    const after = makeObservation({ id: "obs:a" });
    expect(() =>
      parsePreferenceTrajectory({
        schemaVersion: "palate.trajectory/v1",
        id: "traj:bad-gate",
        recordedAt: "2026-12-18T12:05:00.000Z",
        source: { kind: "owner_correction", confidence: 0.9 },
        context: after.context,
        beforeRejected: before,
        afterKept: after,
        beforeSummary: "Before",
        afterSummary: "After",
        diff: null,
        ownerWords: "Fix spacing",
        scope: { level: "surface", platform: "web", surface: "inspector" },
        ontologyTags: ["layout.space"],
        craftConceptIds: [],
        standing: "active",
        supersededBy: null,
        synthesizedChecks: [
          {
            id: "chk:unverified",
            trajectoryId: "traj:bad-gate",
            kind: "actions_on_one_axis",
            params: {},
            gateState: "active",
            verifiedOnTeachingPair: { failedBefore: false, passedAfter: true },
            laterKeptEvaluations: { total: 0, falseAlarms: 0 }
          }
        ]
      })
    ).toThrow(/failedBefore/);
  });

  it("supports discriminated cross-medium ObservationPayload union while preserving palate.observation/v1 compatibility", () => {
    const legacyWeb = makeObservation({ id: "obs:legacy-v1" });
    expect(getObservationMedium(legacyWeb)).toBe("web_dom");
    const legacyPayload = getObservationPayload(legacyWeb);
    expect(legacyPayload.medium).toBe("web_dom");
    if (legacyPayload.medium === "web_dom") {
      expect(legacyPayload.boxes).toHaveLength(3);
      expect(legacyPayload.viewport.widthPx).toBe(1440);
    }

    const timelineObs = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:timeline-1",
      capturedAt: "2026-12-18T12:10:00.000Z",
      context: {
        productType: "film_editor",
        platform: "video_timeline",
        surface: "rough_cut",
        formFactor: "monitor",
        occasion: "pacing_review",
        medium: "timeline_cut"
      },
      payload: {
        medium: "timeline_cut",
        shots: [
          {
            id: "shot:1",
            label: "Establishing wide",
            durationMs: 2400,
            heldFrameMs: 420,
            transitionKind: "hard_cut",
            jCutOffsetMs: -180
          },
          {
            id: "shot:2",
            label: "Hands on hardware",
            durationMs: 1850,
            heldFrameMs: 310,
            transitionKind: "j_cut",
            jCutOffsetMs: -240
          }
        ],
        pacingVariance: 0.18,
        fps: 24
      }
    });
    expect(getObservationMedium(timelineObs)).toBe("timeline_cut");
    expect(getObservationPayload(timelineObs).medium).toBe("timeline_cut");

    const audioObs = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:audio-1",
      capturedAt: "2026-12-18T12:12:00.000Z",
      context: {
        productType: "podcast_master",
        platform: "audio_daw",
        surface: "master_bus",
        formFactor: "monitor",
        occasion: "loudness_pass",
        medium: "audio_mix"
      },
      payload: {
        medium: "audio_mix",
        lufs: -16.2,
        truePeakDb: -1.4,
        speechToMusicDb: 14.5,
        silenceGapMs: 380,
        stemBalance: { speech: 0, music: -14.5, ambience: -24 }
      }
    });
    expect(getObservationMedium(audioObs)).toBe("audio_mix");

    const proseObs = parseRenderedObservation({
      schemaVersion: "palate.observation/v1",
      id: "obs:prose-1",
      capturedAt: "2026-12-18T12:14:00.000Z",
      context: {
        productType: "technical_docs",
        platform: "docs_prose",
        surface: "release_notes",
        formFactor: "laptop",
        occasion: "editing",
        medium: "prose_doc"
      },
      payload: {
        medium: "prose_doc",
        blocks: [
          { id: "blk:1", kind: "heading", text: "Local Ledger Verification" },
          { id: "blk:2", kind: "paragraph", text: "Each event links to the prior hash. Verification runs offline." }
        ],
        sentenceLengths: [8, 3],
        punctuationCounts: { emDash: 0, exclamation: 0, middleDot: 0, semicolon: 0 },
        registerCues: ["plain_english", "outcome_first"]
      }
    });
    expect(getObservationMedium(proseObs)).toBe("prose_doc");

    const customPayload = ObservationPayloadSchema.parse({
      medium: "custom",
      mediumName: "industrial_cad_housing",
      metrics: { filletMm: 1.5, wallThicknessMm: 2.2, matteFinish: true },
      notes: "Bead-blasted aluminum enclosure"
    });
    expect(customPayload.medium).toBe("custom");

    const audioTraj = parsePreferenceTrajectory({
      schemaVersion: "palate.trajectory/v1",
      id: "traj:audio-1",
      recordedAt: "2026-12-18T12:15:00.000Z",
      source: { kind: "owner_correction", confidence: 0.95 },
      context: audioObs.context,
      beforeRejected: audioObs,
      afterKept: audioObs,
      beforeSummary: "Music sat 5 dB under dialogue.",
      afterSummary: "Ducked music 14.5 dB under dialogue at -16.2 LUFS.",
      diff: null,
      ownerWords: "Keep dialogue clear above background music.",
      scope: { level: "platform", platform: "audio_daw", surface: "master_bus" },
      ontologyTags: ["sound"],
      craftConceptIds: [],
      standing: "active",
      supersededBy: null,
      synthesizedChecks: []
    });
    expect(resolveTrajectoryMedium(audioTraj)).toBe("audio_mix");

    // Local filesystem paths must still be rejected inside cross-medium payloads
    const badPath = ["", "Users", "editor", "clip.mov"].join("/");
    expect(() =>
      ObservationPayloadSchema.parse({
        medium: "prose_doc",
        blocks: [{ id: "blk:bad", kind: "paragraph", text: `Open ${badPath}` }],
        sentenceLengths: [2],
        punctuationCounts: { emDash: 0, exclamation: 0, middleDot: 0, semicolon: 0 },
        registerCues: []
      })
    ).toThrow();
  });

  it("parses canonical and partial TasteRegime keys deterministically", () => {
    const full = parseTasteRegimeKey("web_dom|pro_workbench|dark|coding|dense");
    expect(full.key).toBe("web_dom|pro_workbench|dark|coding|dense");
    expect(full.medium).toBe("web_dom");
    expect(full.productType).toBe("pro_workbench");
    expect(full.polarity).toBe("dark");
    expect(full.occasion).toBe("coding");
    expect(full.densityBand).toBe("dense");
    expect(full.label).toBe("Pro Workbench / Dark / Dense");

    const partial = parseTasteRegimeKey(" AUDIO_MIX | Podcast Master | Light ");
    expect(partial.key).toBe("audio_mix|podcast_master|light|general|balanced");
    expect(partial.medium).toBe("audio_mix");
    expect(partial.productType).toBe("podcast_master");
    expect(partial.polarity).toBe("light");
    expect(partial.occasion).toBe("general");
    expect(partial.densityBand).toBe("balanced");
    expect(partial.label).toBe("Podcast Master / Light / Audio Mix");

    const fallback = parseTasteRegimeKey("unknown_medium||");
    expect(fallback.medium).toBe("web_dom");
    expect(fallback.productType).toBe("general");
    expect(fallback.polarity).toBe("unspecified");
    expect(fallback.key).toBe("web_dom|general|unspecified|general|balanced");
  });
});
