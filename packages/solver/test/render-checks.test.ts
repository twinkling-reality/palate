import { describe, expect, it } from "vitest";
import { parseRenderedObservation, type RenderedBox, type RenderedObservation } from "@palate/ir";
import {
  evaluateRenderCheck,
  synthesizeAndGateCheck
} from "../src/index.js";

function box(overrides: Partial<RenderedBox> & { id: number; key: string }): RenderedBox {
  return {
    parentId: null,
    tag: "div",
    role: null,
    headingLevel: null,
    name: null,
    text: null,
    textLines: null,
    rect: { x: 0, y: 0, w: 100, h: 32 },
    textExtent: null,
    opacity: 1,
    visibleShare: 1,
    position: "static",
    zIndex: 1,
    bgHex: "#eaeaea",
    colorHex: "#050505",
    filled: false,
    bordered: false,
    isMedia: false,
    font: { family: "Geist", sizePx: 14, weight: 400 },
    radiusPx: 0,
    paddingPx: [0, 0, 0, 0],
    focusable: false,
    expanded: null,
    selected: null,
    controlsId: null,
    domId: null,
    href: null,
    ...overrides
  };
}

function obs(id: string, boxes: RenderedBox[], copyLines: RenderedObservation["copyLines"] = []): RenderedObservation {
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "dev_tool",
      platform: "web",
      surface: "inspector",
      formFactor: "laptop",
      occasion: "inspect"
    },
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: "#eaeaea",
    boxes,
    copyLines
  });
}

describe("@palate/solver acceptance-gated live render checks", () => {
  it("activates a synthesized check ONLY when it fails on beforeRejected and passes on afterKept", () => {
    const beforeRejected = obs("obs:before", [
      box({ id: 1, key: "btn:close", tag: "button", role: "button", name: "Close", text: "Close", rect: { x: 1360, y: 24, w: 32, h: 32 }, focusable: true }),
      box({ id: 2, key: "btn:remove", tag: "button", role: "button", name: "Remove", text: "Remove", rect: { x: 1080, y: 820, w: 72, h: 32 }, focusable: true })
    ]);
    const afterKept = obs("obs:after", [
      box({ id: 1, key: "btn:done", tag: "button", role: "button", name: "Done", text: "Done", rect: { x: 1170, y: 820, w: 68, h: 32 }, focusable: true }),
      box({ id: 2, key: "btn:remove", tag: "button", role: "button", name: "Remove", text: "Remove", rect: { x: 1080, y: 820, w: 72, h: 32 }, focusable: true })
    ]);

    const gated = synthesizeAndGateCheck(
      {
        id: "chk:axis-1",
        trajectoryId: "traj:1",
        kind: "actions_on_one_axis",
        params: { maxSpreadPx: 4 }
      },
      beforeRejected,
      afterKept
    );
    expect(gated.gateState).toBe("active");
    expect(gated.verifiedOnTeachingPair).toEqual({ failedBefore: true, passedAfter: true });

    // A check that passes on BOTH rejected and kept fails to separate the pair and stays pending
    const nonSeparating = synthesizeAndGateCheck(
      {
        id: "chk:hit-noop",
        trajectoryId: "traj:1",
        kind: "min_hit_target",
        params: { minPx: 24 }
      },
      beforeRejected,
      afterKept
    );
    expect(nonSeparating.gateState).toBe("pending");
    expect(nonSeparating.verifiedOnTeachingPair).toEqual({ failedBefore: false, passedAfter: true });
  });

  it("evaluates mechanical checks for hit targets, one_surface, no_em_dash, no_eyebrow_count, and opens_beside", () => {
    const rest = obs("obs:rest", [
      box({ id: 1, key: "p:line1", tag: "p", role: "paragraph", text: "Main document line", rect: { x: 40, y: 100, w: 600, h: 24 }, textExtent: { x: 40, y: 100, w: 240, h: 18 } }),
      box({ id: 2, key: "btn:tiny", tag: "button", role: "button", name: "x", rect: { x: 900, y: 20, w: 16, h: 16 }, focusable: true })
    ], [
      { slot: "heading", text: "3 items" },
      { slot: "body", text: "Hello \u2014 world" }
    ]);

    expect(evaluateRenderCheck({ kind: "min_hit_target", params: { minPx: 24 } }, rest).pass).toBe(false);
    expect(evaluateRenderCheck({ kind: "no_em_dash", params: {} }, rest).pass).toBe(false);
    expect(evaluateRenderCheck({ kind: "no_eyebrow_count", params: {} }, rest).pass).toBe(false);

    const openedBeside = obs("obs:opened-good", [
      box({ id: 1, key: "p:line1", tag: "p", role: "paragraph", text: "Main document line", rect: { x: 40, y: 100, w: 600, h: 24 }, textExtent: { x: 40, y: 100, w: 240, h: 18 } }),
      box({ id: 3, key: "aside:sheet", tag: "aside", role: "complementary", filled: true, rect: { x: 1040, y: 0, w: 400, h: 900 } })
    ]);
    const openedModalOverlap = obs("obs:opened-bad", [
      box({ id: 1, key: "p:line1", tag: "p", role: "paragraph", text: "Main document line", rect: { x: 40, y: 100, w: 600, h: 24 }, textExtent: { x: 40, y: 100, w: 240, h: 18 } }),
      box({ id: 3, key: "dialog:modal", tag: "dialog", role: "dialog", filled: true, rect: { x: 100, y: 50, w: 600, h: 400 } })
    ]);

    expect(evaluateRenderCheck({ kind: "opens_beside", params: {} }, openedBeside, rest).pass).toBe(true);
    expect(evaluateRenderCheck({ kind: "opens_beside", params: {} }, openedModalOverlap, rest).pass).toBe(false);
  });
});
