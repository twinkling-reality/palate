import { describe, expect, it } from "vitest";
import { createInitialTastePosterior, updateTastePosterior } from "@palate/solver";
import type { OwnerTasteAxiom } from "@palate/graph";
import {
  buildActiveCalibrationViewState,
  buildThemeStudioPreview,
  computeTrajectoryPerceptualDiff,
  deriveAccentSwatchesFromSources,
  derivePerceptualReadout,
  extractDissectUrlFromSearch,
  formatBrowserRegimeRules,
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
    expect(initialAxisRow.leaningLabel).toBe("Unprobed");
    expect(updatedAxisRow.leaningLabel).not.toBe("Unprobed");

    // Verify low vs high leaning labels across key axes
    let lowDensity = createInitialTastePosterior();
    for (let i = 0; i < 3; i++) {
      lowDensity = updateTastePosterior(lowDensity, {
        axis: "spatialDensity",
        valueA: 0.15,
        valueB: 0.85,
        kept: "A"
      });
    }
    const lowState = buildActiveCalibrationViewState(lowDensity);
    expect(lowState.axes.find((a) => a.id === "spatialDensity")?.leaningLabel).toBe("Compact");

    let highDensity = createInitialTastePosterior();
    for (let i = 0; i < 3; i++) {
      highDensity = updateTastePosterior(highDensity, {
        axis: "spatialDensity",
        valueA: 0.15,
        valueB: 0.85,
        kept: "B"
      });
    }
    const highState = buildActiveCalibrationViewState(highDensity);
    expect(highState.axes.find((a) => a.id === "spatialDensity")?.leaningLabel).toBe("Airy");
  });

  it("compiles clean regime-scoped rules in the browser for Copy rules without em dashes or cross-regime bleed", () => {
    const sampleAxioms: OwnerTasteAxiom[] = [
      {
        id: "ax:global-1",
        title: "Zero em dashes",
        statement: "Never use em dashes in interface copy.",
        ontologyNodeId: "words.voice",
        epistemic: "inferred",
        medium: "web_dom",
        clusterKey: "no_em_dash",
        clusterKind: "check_kind",
        polarity: "dont",
        supportCount: 4,
        confidence: 0.94,
        sourceTrajectoryIds: ["t1", "t2", "t3", "t4"],
        latestRecordedAt: "2026-12-18T12:00:00.000Z",
        scopeTier: "global_invariant",
        regimeKey: "global",
        corroboratingRegimes: ["web_dom|editorial_gallery|light|review|airy", "web_dom|pro_workbench|dark|review|dense"]
      },
      {
        id: "ax:reg-dark",
        title: "Obsidian compact rows",
        statement: "Use compact rows in dark workbench tables.",
        ontologyNodeId: "layout.space",
        epistemic: "inferred",
        medium: "web_dom",
        clusterKey: "dense_dark",
        clusterKind: "regime_axis",
        polarity: "do",
        supportCount: 2,
        confidence: 0.85,
        sourceTrajectoryIds: ["t5", "t6"],
        latestRecordedAt: "2026-12-18T12:00:00.000Z",
        scopeTier: "regime_scoped",
        regimeKey: "web_dom|pro_workbench|dark|review|dense",
        corroboratingRegimes: ["web_dom|pro_workbench|dark|review|dense"]
      },
      {
        id: "ax:reg-light",
        title: "Warm paper airy field",
        statement: "Keep airy breathing room on light editorial screens.",
        ontologyNodeId: "layout.space",
        epistemic: "inferred",
        medium: "web_dom",
        clusterKey: "airy_light",
        clusterKind: "regime_axis",
        polarity: "do",
        supportCount: 2,
        confidence: 0.84,
        sourceTrajectoryIds: ["t7", "t8"],
        latestRecordedAt: "2026-12-18T12:00:00.000Z",
        scopeTier: "regime_scoped",
        regimeKey: "web_dom|editorial_gallery|light|review|airy",
        corroboratingRegimes: ["web_dom|editorial_gallery|light|review|airy"]
      }
    ];

    const text = formatBrowserRegimeRules(
      sampleAxioms,
      [
        {
          id: "chk:1",
          trajectoryId: "t1",
          kind: "no_em_dash",
          params: {},
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 0, falseAlarms: 0 }
        }
      ],
      "web_dom|editorial_gallery|light|review|airy"
    );

    expect(text).toContain("[inferred]");
    expect(text).toContain("[measured]");
    expect(text).toContain("Zero em dashes");
    expect(text).toContain("Warm paper airy field");
    expect(text).not.toContain("Obsidian compact rows");
    expect(text.includes("\u2014")).toBe(false);
    expect(text.includes("\u00b7")).toBe(false);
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

  it("derives dynamic accent swatches, synthesizes Light/Dark Theme Studio previews, and computes trajectory perceptual diffs", () => {
    const bundle = getPublicFixtureBundle();
    const swatches = deriveAccentSwatchesFromSources(bundle.irs);
    expect(swatches.length).toBeGreaterThanOrEqual(3);
    expect(swatches.length).toBeLessThanOrEqual(5);
    expect(swatches.every((s) => /^#[0-9a-f]{6}$/i.test(s.hex) && s.label.length > 0)).toBe(true);

    let posterior = createInitialTastePosterior();
    posterior = updateTastePosterior(posterior, {
      axis: "spatialDensity",
      valueA: 0.15,
      valueB: 0.85,
      kept: "B"
    });
    const lightTheme = buildThemeStudioPreview(posterior, {
      polarity: "light",
      accentHex: swatches[0]!.hex
    });
    const darkTheme = buildThemeStudioPreview(posterior, {
      polarity: "dark",
      accentHex: swatches[0]!.hex
    });

    expect(lightTheme.bodyLc).toBeGreaterThanOrEqual(75);
    expect(lightTheme.secondaryLc).toBeGreaterThanOrEqual(60);
    expect(lightTheme.accentLc).toBeGreaterThanOrEqual(60);
    expect(darkTheme.bodyLc).toBeGreaterThanOrEqual(75);
    expect(darkTheme.ir.visual.polarity).toBe("dark");
    expect(lightTheme.cssText).toContain("--palate-ground:");
    expect(lightTheme.tailwindText).toContain("@theme {");
    expect(lightTheme.dtcgJson).toContain("2025.10");
    expect(lightTheme.cssText.includes("\u2014")).toBe(false);
    expect(lightTheme.tailwindText.includes("\u2014")).toBe(false);

    const webTraj = bundle.trajectories.find((t) => t.beforeRejected && t.afterKept)!;
    expect(webTraj).toBeDefined();
    const diff = computeTrajectoryPerceptualDiff(webTraj, posterior);
    expect(diff).not.toBeNull();
    expect(diff!.cosineSimilarity).toBeGreaterThanOrEqual(0);
    expect(diff!.cosineSimilarity).toBeLessThanOrEqual(1);
    expect(diff!.posteriorScore.calibrated).toBe(true);
  });
});
