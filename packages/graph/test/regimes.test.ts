import { describe, expect, it } from "vitest";
import type { PreferenceTrajectory } from "@palate/ir";
import {
  classifyTrajectoryRegime,
  detectRegimeForks,
  synthesizeOwnerTasteAxioms
} from "../src/index.js";

function makeTraj(overrides: Partial<PreferenceTrajectory> & { id: string }): PreferenceTrajectory {
  const { id, ...rest } = overrides;
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: "2026-12-18T12:00:00.000Z",
    source: { kind: "owner_correction", confidence: 0.95 },
    context: {
      productType: "editorial_gallery",
      platform: "web",
      surface: "docked_sheet",
      formFactor: "laptop",
      occasion: "inspection",
      medium: "web_dom",
      polarity: "light",
      densityBand: "airy"
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: "Before state.",
    afterSummary: "After state.",
    diff: null,
    ownerWords: "Keep interface clean.",
    scope: { level: "surface", platform: "web", surface: "docked_sheet" },
    ontologyTags: ["look.depth"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: [],
    ...rest
  };
}

describe("Track 1: Context-conditioned Taste Regimes and Bayesian anti-bleed axiom promotion", () => {
  it("classifies trajectories into inspectable Taste Regimes keyed on (medium, productType, polarity, occasion, densityBand)", () => {
    const traj = makeTraj({
      id: "traj:regime-open",
      context: {
        productType: "spatial_hud",
        platform: "vision_os",
        surface: "floating_deck",
        formFactor: "headset",
        occasion: "ambient_monitoring",
        medium: "web_dom",
        polarity: "dark_translucent",
        densityBand: "spacious_depth"
      }
    });

    const regime = classifyTrajectoryRegime(traj);
    expect(regime.medium).toBe("web_dom");
    expect(regime.productType).toBe("spatial_hud");
    expect(regime.polarity).toBe("dark_translucent");
    expect(regime.occasion).toBe("ambient_monitoring");
    expect(regime.densityBand).toBe("spacious_depth");
    expect(regime.key).toBe("web_dom|spatial_hud|dark_translucent|ambient_monitoring|spacious_depth");
  });

  it("enforces quarantined -> regime_scoped -> global_invariant promotion tiers without single-edit poisoning", () => {
    const oneOffNoise = makeTraj({
      id: "traj:one-off-blur",
      recordedAt: "2026-12-10T10:00:00.000Z",
      ownerWords: "Remove backdrop blur on this modal.",
      beforeSummary: "Modal had frosted glass backdrop blur.",
      afterSummary: "Flat opaque modal with no backdrop blur."
    });

    const regimeEdit1 = makeTraj({
      id: "traj:ed-shadow-1",
      recordedAt: "2026-12-11T10:00:00.000Z",
      ownerWords: "Remove drop shadows on docked sheet.",
      beforeSummary: "Shadowed docked sheet.",
      afterSummary: "Flat white sheet with 1px hairline and zero drop shadow."
    });
    const regimeEdit2 = makeTraj({
      id: "traj:ed-shadow-2",
      recordedAt: "2026-12-12T10:00:00.000Z",
      ownerWords: "Never use drop shadows on editorial cards.",
      beforeSummary: "Card used ambient box-shadow.",
      afterSummary: "Flat card with zero drop shadow."
    });

    const globalEditA = makeTraj({
      id: "traj:global-dash-1",
      recordedAt: "2026-12-13T10:00:00.000Z",
      context: {
        productType: "pro_workbench",
        platform: "web",
        surface: "toolbar",
        formFactor: "monitor",
        occasion: "debugging",
        medium: "web_dom",
        polarity: "dark",
        densityBand: "dense"
      },
      ownerWords: "Never use em dashes in workbench tooltips.",
      ontologyTags: ["words.voice"],
      synthesizedChecks: [
        {
          id: "chk:g-dash-1",
          trajectoryId: "traj:global-dash-1",
          kind: "no_em_dash",
          medium: "web_dom",
          params: {},
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 0, falseAlarms: 0 }
        }
      ]
    });

    const globalEditB = makeTraj({
      id: "traj:global-dash-2",
      recordedAt: "2026-12-14T10:00:00.000Z",
      context: {
        productType: "consumer_warm",
        platform: "web",
        surface: "onboarding",
        formFactor: "laptop",
        occasion: "reading",
        medium: "web_dom",
        polarity: "light",
        densityBand: "airy"
      },
      ownerWords: "Remove em dashes from consumer welcome copy.",
      ontologyTags: ["words.voice"],
      synthesizedChecks: [
        {
          id: "chk:g-dash-2",
          trajectoryId: "traj:global-dash-2",
          kind: "no_em_dash",
          medium: "web_dom",
          params: {},
          gateState: "active",
          verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
          laterKeptEvaluations: { total: 0, falseAlarms: 0 }
        }
      ]
    });

    const all = [oneOffNoise, regimeEdit1, regimeEdit2, globalEditA, globalEditB];

    // Default promoted view excludes 1-edit quarantined noise
    const promoted = synthesizeOwnerTasteAxioms(all);
    expect(promoted.find((a) => a.codeCheckId === "no_backdrop_blur")).toBeUndefined();

    const shadowAxiom = promoted.find((a) => a.codeCheckId === "no_shadows");
    expect(shadowAxiom).toBeDefined();
    expect(shadowAxiom!.scopeTier).toBe("regime_scoped");
    expect(shadowAxiom!.corroboratingRegimes).toHaveLength(1);
    expect(shadowAxiom!.regimeKey).toBe(shadowAxiom!.corroboratingRegimes[0]);

    const dashAxiom = promoted.find((a) => a.codeCheckId === "no_em_dash");
    expect(dashAxiom).toBeDefined();
    expect(dashAxiom!.scopeTier).toBe("global_invariant");
    expect(dashAxiom!.corroboratingRegimes.length).toBeGreaterThanOrEqual(2);

    // Inspecting with includeQuarantined exposes the 1-edit axiom strictly as quarantined
    const withQuarantined = synthesizeOwnerTasteAxioms(all, { includeQuarantined: true });
    const blurAxiom = withQuarantined.find((a) => a.codeCheckId === "no_backdrop_blur");
    expect(blurAxiom).toBeDefined();
    expect(blurAxiom!.scopeTier).toBe("quarantined");
    expect(blurAxiom!.supportCount).toBe(1);
    expect(blurAxiom!.surfaceScope).toBe("docked_sheet");
  });

  it("forks conflicting stylistic preferences cleanly across distinct regimes instead of poisoning global taste", () => {
    const darkDense1 = makeTraj({
      id: "traj:pro-dense-1",
      recordedAt: "2026-12-10T10:00:00.000Z",
      context: {
        productType: "pro_workbench",
        platform: "web",
        surface: "data_grid",
        formFactor: "monitor",
        occasion: "analysis",
        medium: "web_dom",
        polarity: "dark",
        densityBand: "dense"
      },
      beforeSummary: "Airy spaced rows wasted viewport height.",
      afterSummary: "Compact dense rows with tight 4px vertical rhythm.",
      ownerWords: "Keep pro workbench data tables dense and compact."
    });
    const darkDense2 = makeTraj({
      id: "traj:pro-dense-2",
      recordedAt: "2026-12-11T10:00:00.000Z",
      context: {
        productType: "pro_workbench",
        platform: "web",
        surface: "sidebar",
        formFactor: "monitor",
        occasion: "analysis",
        medium: "web_dom",
        polarity: "dark",
        densityBand: "dense"
      },
      beforeSummary: "Loose generous sidebar gaps.",
      afterSummary: "Tight compact sidebar tree rows.",
      ownerWords: "Keep pro workbench sidebar dense and tight."
    });

    const consumerAiry1 = makeTraj({
      id: "traj:cons-airy-1",
      recordedAt: "2026-12-12T10:00:00.000Z",
      context: {
        productType: "consumer_warm",
        platform: "web",
        surface: "story_card",
        formFactor: "laptop",
        occasion: "reading",
        medium: "web_dom",
        polarity: "light",
        densityBand: "airy"
      },
      beforeSummary: "Cramped dense card spacing.",
      afterSummary: "Spacious airy card with generous whitespace.",
      ownerWords: "Keep warm consumer cards airy with generous breathing room."
    });
    const consumerAiry2 = makeTraj({
      id: "traj:cons-airy-2",
      recordedAt: "2026-12-13T10:00:00.000Z",
      context: {
        productType: "consumer_warm",
        platform: "web",
        surface: "hero_band",
        formFactor: "laptop",
        occasion: "reading",
        medium: "web_dom",
        polarity: "light",
        densityBand: "airy"
      },
      beforeSummary: "Tight compact hero band.",
      afterSummary: "Calm spacious hero with open airy whitespace.",
      ownerWords: "Keep warm consumer hero airy and spacious."
    });

    const trajs = [darkDense1, darkDense2, consumerAiry1, consumerAiry2];
    const forks = detectRegimeForks(trajs);
    expect(forks.some((f) => f.axis === "density")).toBe(true);

    const axioms = synthesizeOwnerTasteAxioms(trajs);
    const denseAxiom = axioms.find((a) => a.clusterKey.includes("density:dense"));
    const airyAxiom = axioms.find((a) => a.clusterKey.includes("density:airy"));
    expect(denseAxiom).toBeDefined();
    expect(airyAxiom).toBeDefined();
    expect(denseAxiom!.scopeTier).toBe("regime_scoped");
    expect(airyAxiom!.scopeTier).toBe("regime_scoped");
    expect(denseAxiom!.regimeKey).not.toBe(airyAxiom!.regimeKey);
    // Neither should be promoted to global_invariant because regimes disagree
    expect(denseAxiom!.scopeTier).not.toBe("global_invariant");
    expect(airyAxiom!.scopeTier).not.toBe("global_invariant");
  });
});
