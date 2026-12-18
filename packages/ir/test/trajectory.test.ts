import { describe, expect, it } from "vitest";
import {
  computeRenderedDiff,
  parsePreferenceTrajectory,
  parseRenderedObservation,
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
});
