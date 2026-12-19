import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TASTE_AXIS_IDS, parseRenderedObservation } from "@palate/ir";
import { PalateStore } from "@palate/store";
import { dissectWebSnapshot } from "@palate/dissect";
import {
  handleCalibrateChoice,
  handleDistillExport,
  handleUrlDissect,
  readLocalStoreSnapshot
} from "../server/localStoreApi.js";
import {
  buildActiveCalibrationTrajectoryPayload,
  generateParametricSpecimenPair
} from "../src/data/parametricSpecimens.js";
import { loadInitialGraphModel } from "../src/graph/realStore.js";

const tempDirs: string[] = [];
function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeRowHeightObservation(id: string, heights: [number, number, number]) {
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "design_workspace",
      platform: "web",
      surface: "bottom_dock",
      formFactor: "laptop",
      occasion: "calibration"
    },
    viewport: { widthPx: 420, heightPx: 140, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 140 },
    pageBackgroundHex: "#ffffff",
    boxes: heights.map((h, i) => ({
      id: i + 1,
      key: `btn:dock-${i + 1}`,
      parentId: null,
      tag: "button",
      role: "button",
      headingLevel: null,
      name: ["Map", "Search", "History"][i]!,
      text: ["Map", "Search", "History"][i]!,
      textLines: 1,
      rect: { x: 16 + i * 96, y: 40, w: 84, h },
      textExtent: { x: 24 + i * 96, y: 48, w: 68, h: 16 },
      opacity: 1,
      visibleShare: 1,
      position: "static",
      zIndex: null,
      bgHex: "#ffffff",
      colorHex: "#050505",
      filled: true,
      bordered: true,
      isMedia: false,
      font: { family: "Geist", sizePx: 12, weight: 500, lineHeightPx: 16 },
      radiusPx: 999,
      paddingPx: [0, 10, 0, 10],
      focusable: true,
      interactive: true,
      expanded: null,
      selected: null,
      controlsId: null,
      domId: null,
      href: null
    }))
  });
}

describe("Track E: Zero-CLI visualizer dissect, active calibration, axioms, and DPO export", () => {
  it("generates clean parametric calibration specimens across all 8 taste axes with zero em dashes, middle dots, or external media", () => {
    expect(TASTE_AXIS_IDS).toHaveLength(8);
    for (const axis of TASTE_AXIS_IDS) {
      const pair = generateParametricSpecimenPair({
        pairId: `cal:${axis}:test`,
        axis,
        valueA: 0.2,
        valueB: 0.8,
        predictedWinProbA: 0.5,
        expectedInformationGain: 0.34,
        rationale: "Calibration probe"
      });
      const serialized = JSON.stringify(pair);
      expect(serialized.includes("\u2014")).toBe(false);
      expect(serialized.includes("\u00b7")).toBe(false);
      expect(/data:(image|video|audio|font)\//i.test(serialized)).toBe(false);
      expect(pair.optionA.label.length).toBeGreaterThan(0);
      expect(pair.optionB.label.length).toBeGreaterThan(0);

      const payload = buildActiveCalibrationTrajectoryPayload(pair, "A");
      expect(payload.keptOption).toBe("A");
      expect(payload.afterObservation.id).toBe(pair.optionA.observation.id);
      expect(payload.beforeObservation.id).toBe(pair.optionB.observation.id);
    }
  });

  it("handles POST /api/palate/dissect saving dissected DesignIR into local SQLite store and returning refreshed snapshot", async () => {
    const storeDir = makeDir("palate-vis-dissect-");
    const res = await handleUrlDissect(
      storeDir,
      { url: "https://example.com/studio" },
      PalateStore,
      {
        dissectFn: async (url) =>
          dissectWebSnapshot({
            id: "ir:example-studio",
            sourceId: "src:example-studio",
            name: "Example Studio",
            url,
            kind: "live_site",
            colors: { ground: "#f4f4f4", ink: "#0a0a0a", accent: "#386a34" }
          })
      }
    );

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.sourceId).toBe("src:example-studio");
    const snap = readLocalStoreSnapshot(storeDir);
    expect(
      (snap.sources as Array<{ source: { id: string } }>).some(
        (s) => s.source.id === "src:example-studio"
      )
    ).toBe(true);
  });

  it("handles POST /api/palate/calibrate persisting real (before_rejected, after_kept) trajectories and activating deterministic checks immediately", async () => {
    const storeDir = makeDir("palate-vis-calibrate-");
    const payload = {
      pairId: "cal:row-rhythm",
      keptOption: "A",
      medium: "web_dom",
      platform: "web",
      surface: "bottom_dock",
      productType: "design_workspace",
      ownerWords: "Controls sharing a row must match height cleanly.",
      beforeSummary: "Mixed 38px, 26px, and 22px dock buttons.",
      afterSummary: "Uniform 34px height across every dock control.",
      beforeObservation: makeRowHeightObservation("obs:cal-row-before", [38, 26, 22]),
      afterObservation: makeRowHeightObservation("obs:cal-row-after", [34, 34, 34]),
      ontologyTags: ["layout"],
      craftConceptIds: ["craft:row-rhythm"],
      candidateCheckKinds: ["row_same_size"]
    };

    const res = await handleCalibrateChoice(storeDir, payload, PalateStore);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.activatedChecks as string[]).toContain("row_same_size");

    const store = new PalateStore(storeDir);
    try {
      expect(store.listTrajectories()).toHaveLength(1);
      expect(store.listChecks({ activeOnly: true }).map((c) => c.kind)).toContain("row_same_size");
      expect(store.verifyLedgerIntegrity().ok).toBe(true);
    } finally {
      store.close();
    }
  });

  it("handles POST /api/palate/distill writing JSONL and TRL/Axolotl configs into .palate/store/distill/", async () => {
    const storeDir = makeDir("palate-vis-distill-");
    const model = await loadInitialGraphModel();
    expect(model.axioms.length).toBeGreaterThanOrEqual(2);

    const res = await handleDistillExport(
      storeDir,
      { trajectories: model.trajectories },
      PalateStore
    );
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const outDir = join(storeDir, "distill");
    expect(existsSync(join(outDir, "dpo_train.jsonl"))).toBe(true);
    expect(existsSync(join(outDir, "trl_dpo_config.yaml"))).toBe(true);
    expect(existsSync(join(outDir, "axolotl_lora_config.yaml"))).toBe(true);
    expect(readFileSync(join(outDir, "dataset_health.json"), "utf8")).toContain(
      "chronologicalSplitVerified"
    );
  });
});
