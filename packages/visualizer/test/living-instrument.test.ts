import { describe, expect, it } from "vitest";
import { createInitialTastePosterior, updateTastePosterior } from "@palate/solver";
import type { OwnerTasteAxiom } from "@palate/graph";
import {
  buildActiveCalibrationViewState,
  derivePerceptualReadout,
  extractDissectUrlFromSearch,
  partitionAxiomsByScope
} from "../src/graph/livingInstrument.js";
import { getPublicFixtureBundle } from "../src/graph/fixturesData.js";
import { runCli } from "../../agent/src/cli.js";

describe("Track 6: Visualizer living-instrument helpers and bookmarklet CLI", () => {
  it("extracts safe http/https ?dissect= query params and rejects unsafe schemes", () => {
    expect(extractDissectUrlFromSearch("?dissect=https%3A%2F%2Flinear.app%2Ffeatures")).toBe(
      "https://linear.app/features"
    );
    expect(extractDissectUrlFromSearch("?foo=1&dissect=http://localhost:3000/demo")).toBe(
      "http://localhost:3000/demo"
    );
    expect(extractDissectUrlFromSearch("?dissect=javascript:alert(1)")).toBeNull();
    expect(extractDissectUrlFromSearch("?dissect=file:///etc/passwd")).toBeNull();
    expect(extractDissectUrlFromSearch("")).toBeNull();
  });

  it("computes quiet Perceptual Field readout separating measured vs inferred metrics", () => {
    const bundle = getPublicFixtureBundle();
    const linear = bundle.irs.find((ir) => ir.source.id === "src:linear") ?? bundle.irs[0]!;

    const inferredReadout = derivePerceptualReadout(linear);
    expect(inferredReadout.isMeasured).toBe(false);
    expect(inferredReadout.whitespacePct).toBeGreaterThan(0);
    expect(inferredReadout.whitespacePct).toBeLessThan(100);
    expect(inferredReadout.railsLabel).toMatch(/\d+x \/ \d+y/);
    expect(inferredReadout.focalRatioLabel).toMatch(/\d+\.\dx/);
    expect(inferredReadout.settleMsLabel).toMatch(/\d+ ms/);

    const withMeasured = {
      ...linear,
      perceptualField: {
        whitespaceRatio: 0.64,
        quadtreeDensityEntropy: 0.42,
        xRailCount: 4,
        yRailCount: 6,
        railSnapRatio: 0.92,
        focalDominanceRatio: 2.85,
        rmsSalienceContrast: 0.48,
        typeScaleSpread: 2.6,
        chromaticAreaRatio: 0.08,
        bodyMeasureCh: 64,
        lineHeightRatio: 1.5
      }
    };
    const measuredReadout = derivePerceptualReadout(withMeasured);
    expect(measuredReadout.isMeasured).toBe(true);
    expect(measuredReadout.whitespacePct).toBe(64);
    expect(measuredReadout.railsLabel).toBe("4x / 6y");
    expect(measuredReadout.focalRatioLabel).toBe("2.9x");
  });

  it("groups owner taste axioms cleanly into Global invariants vs Regime-scoped with subtle regime filtering", () => {
    const sampleAxioms: OwnerTasteAxiom[] = [
      {
        id: "ax:global-1",
        title: "Zero em dashes",
        statement: "Avoid em dashes in all interface copy.",
        ontologyNodeId: "words.punctuation",
        epistemic: "inferred",
        supportCount: 4,
        confidence: 0.94,
        sourceTrajectoryIds: ["t1", "t2", "t3", "t4"],
        mediums: ["web_dom", "prose_doc"],
        scopeTier: "global_invariant",
        regimeKey: "global",
        corroboratingRegimes: ["web_dom|editorial_gallery|light|review|airy", "web_dom|pro_workbench|dark|review|dense"]
      },
      {
        id: "ax:reg-1",
        title: "Obsidian hairline rows",
        statement: "Keep dark workbench telemetry compact with 1px rules.",
        ontologyNodeId: "layout.density",
        epistemic: "inferred",
        supportCount: 3,
        confidence: 0.88,
        sourceTrajectoryIds: ["t5", "t6", "t7"],
        mediums: ["web_dom"],
        scopeTier: "regime_scoped",
        regimeKey: "web_dom|pro_workbench|dark|review|dense",
        corroboratingRegimes: ["web_dom|pro_workbench|dark|review|dense"]
      },
      {
        id: "ax:reg-2",
        title: "Warm stone onboarding",
        statement: "Keep consumer onboarding airy on warm paper.",
        ontologyNodeId: "look.surface",
        epistemic: "inferred",
        supportCount: 2,
        confidence: 0.82,
        sourceTrajectoryIds: ["t8", "t9"],
        mediums: ["web_dom"],
        scopeTier: "regime_scoped",
        regimeKey: "web_dom|consumer_warm|light|review|airy",
        corroboratingRegimes: ["web_dom|consumer_warm|light|review|airy"]
      }
    ];

    const allGroups = partitionAxiomsByScope(sampleAxioms, "all");
    expect(allGroups.globalInvariants).toHaveLength(1);
    expect(allGroups.regimeScoped).toHaveLength(2);
    expect(allGroups.regimeOptions).toHaveLength(2);
    expect(allGroups.regimeOptions.every((o) => !o.label.includes("|") && !o.label.includes("\u2014"))).toBe(true);

    const filtered = partitionAxiomsByScope(
      sampleAxioms,
      "web_dom|pro_workbench|dark|review|dense"
    );
    expect(filtered.globalInvariants).toHaveLength(1);
    expect(filtered.regimeScoped).toHaveLength(1);
    expect(filtered.regimeScoped[0]!.id).toBe("ax:reg-1");
  });

  it("builds adaptive Active Calibration state with 8 axis certainties and parametric specimens", () => {
    const initial = createInitialTastePosterior();
    const state0 = buildActiveCalibrationViewState(initial);
    expect(state0.axes).toHaveLength(8);
    expect(state0.pair.optionA.observation.perceptualVector).toHaveLength(16);
    expect(state0.pair.optionB.observation.perceptualVector).toHaveLength(16);

    const updated = updateTastePosterior(initial, {
      axis: state0.pair.axis,
      valueA: state0.pair.valueA,
      valueB: state0.pair.valueB,
      kept: "A"
    });
    const state1 = buildActiveCalibrationViewState(updated);
    const updatedAxisRow = state1.axes.find((a) => a.id === state0.pair.axis)!;
    const initialAxisRow = state0.axes.find((a) => a.id === state0.pair.axis)!;
    expect(updatedAxisRow.certaintyPct).toBeGreaterThan(initialAxisRow.certaintyPct);
    expect(state1.totalObservations).toBe(1);
  });

  it("outputs a clean local bookmarklet via palate bookmarklet CLI", async () => {
    const res = await runCli(["bookmarklet"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("javascript:");
    expect(res.stdout).toContain("http://localhost:4173/?dissect=");
    expect(res.stdout.includes("\u2014")).toBe(false);

    const custom = await runCli(["bookmarklet", "--port", "5173"]);
    expect(custom.exitCode).toBe(0);
    expect(custom.stdout).toContain("http://localhost:5173/?dissect=");
  });
});
