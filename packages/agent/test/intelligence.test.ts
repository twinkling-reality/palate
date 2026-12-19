import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parsePreferenceTrajectory } from "@palate/ir";
import { synthesizeOwnerTasteAxioms } from "@palate/graph";
import { PalateStore } from "@palate/store";
import {
  createInitialTastePosterior,
  projectDesignIRToTasteAxes,
  scoreDesignIRAgainstPosterior,
  synthesizeThemeFromPosterior,
  updateTastePosterior
} from "@palate/solver";
import {
  compileDesignBrief,
  loadPalateWorkspace,
  resolveFixWebChecks
} from "../src/index.js";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Zero-hardcoding intelligence: posterior-informed reference ranking, dynamic fix checks, and open-ended custom axioms", () => {
  it("projects DesignIRs onto the 8 taste axes and steers whole-module brief reference selection using calibrated taste posterior", () => {
    // Build two distinct whole references (same polarity so polarity alone does not decide!)
    let airySharpPost = createInitialTastePosterior();
    let densePillPost = createInitialTastePosterior();
    for (let i = 0; i < 5; i++) {
      airySharpPost = updateTastePosterior(airySharpPost, { axis: "spatialDensity", valueA: 0.1, valueB: 0.9, kept: "B" });
      airySharpPost = updateTastePosterior(airySharpPost, { axis: "cornerGeometry", valueA: 0.1, valueB: 0.9, kept: "A" });
      airySharpPost = updateTastePosterior(airySharpPost, { axis: "chromaticRestraint", valueA: 0.1, valueB: 0.9, kept: "A" });
      airySharpPost = updateTastePosterior(airySharpPost, { axis: "motionPhysics", valueA: 0.1, valueB: 0.9, kept: "A" });

      densePillPost = updateTastePosterior(densePillPost, { axis: "spatialDensity", valueA: 0.1, valueB: 0.9, kept: "A" });
      densePillPost = updateTastePosterior(densePillPost, { axis: "cornerGeometry", valueA: 0.1, valueB: 0.9, kept: "B" });
      densePillPost = updateTastePosterior(densePillPost, { axis: "chromaticRestraint", valueA: 0.1, valueB: 0.9, kept: "B" });
      densePillPost = updateTastePosterior(densePillPost, { axis: "motionPhysics", valueA: 0.1, valueB: 0.9, kept: "B" });
    }

    const refAiry = synthesizeThemeFromPosterior(airySharpPost, {
      polarity: "light",
      id: "ir:ref-alpha",
      name: "System Alpha"
    }).ir;
    refAiry.source.id = "src:ref-alpha";

    const refDense = synthesizeThemeFromPosterior(densePillPost, {
      polarity: "light",
      id: "ir:ref-beta",
      name: "System Beta"
    }).ir;
    refDense.source.id = "src:ref-beta";

    const projAiry = projectDesignIRToTasteAxes(refAiry);
    const projDense = projectDesignIRToTasteAxes(refDense);
    expect(projAiry.spatialDensity).toBeGreaterThan(projDense.spatialDensity);
    expect(projAiry.cornerGeometry).toBeLessThan(projDense.cornerGeometry);

    expect(scoreDesignIRAgainstPosterior(refAiry, airySharpPost)).toBeGreaterThan(
      scoreDesignIRAgainstPosterior(refDense, airySharpPost)
    );
    expect(scoreDesignIRAgainstPosterior(refDense, densePillPost)).toBeGreaterThan(
      scoreDesignIRAgainstPosterior(refAiry, densePillPost)
    );

    // Store both references + airySharpPost and compile a neutral-worded brief (zero lexical hints!)
    const storeDir = makeTempDir("palate-intel-ref-");
    const store = new PalateStore(storeDir);
    try {
      store.recordSource(refDense, "owner");
      store.recordSource(refAiry, "owner");
      store.saveTastePosterior(airySharpPost);
    } finally {
      store.close();
    }

    const ws = loadPalateWorkspace({
      storeDir,
      includeFixtures: false,
      includeGlobalStore: false
    });

    const brief = compileDesignBrief({ task: "Design a primary workspace screen", polarity: "light" }, ws);
    expect(brief.nearestReference?.source.id).toBe("src:ref-alpha");
    expect(brief.referenceRationale).toContain("posterior:");
  });

  it("merges scoped active workspace checks into palate fix with stricter owner thresholds overriding baseline defaults", () => {
    const storeDir = makeTempDir("palate-intel-fix-");
    const store = new PalateStore(storeDir);
    try {
      store.recordTrajectory(
        parsePreferenceTrajectory({
          schemaVersion: "palate.trajectory/v1",
          id: "traj:strict-contrast",
          recordedAt: "2026-12-19T08:00:00.000Z",
          source: { kind: "owner_correction", confidence: 0.95 },
          context: {
            productType: "editorial_docs",
            platform: "web",
            surface: "article_body",
            formFactor: "laptop",
            occasion: "reading"
          },
          beforeRejected: null,
          afterKept: null,
          beforeSummary: "Body text sat at 62 Lc.",
          afterSummary: "Raised body text to 80 Lc.",
          diff: null,
          ownerWords: "Keep article body contrast at least 75 Lc and buttons at least 32px.",
          scope: { level: "surface", platform: "web", surface: "article_body" },
          ontologyTags: ["look.colour"],
          craftConceptIds: [],
          standing: "active",
          supersededBy: null,
          synthesizedChecks: [
            {
              id: "chk:strict-apca",
              trajectoryId: "traj:strict-contrast",
              kind: "apca_contrast",
              medium: "web_dom",
              params: { minLc: 75 },
              gateState: "active",
              verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
              laterKeptEvaluations: { total: 0, falseAlarms: 0 }
            },
            {
              id: "chk:strict-hit",
              trajectoryId: "traj:strict-contrast",
              kind: "min_hit_target",
              medium: "web_dom",
              params: { minPx: 32 },
              gateState: "active",
              verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
              laterKeptEvaluations: { total: 0, falseAlarms: 0 }
            }
          ]
        }),
        "owner"
      );
    } finally {
      store.close();
    }

    const ws = loadPalateWorkspace({
      storeDir,
      includeFixtures: false,
      includeGlobalStore: false
    });

    const checks = resolveFixWebChecks(ws, { platform: "web", surface: "article_body" });
    const apca = checks.find((c) => c.kind === "apca_contrast");
    const hit = checks.find((c) => c.kind === "min_hit_target");
    expect(apca?.params.minLc).toBe(75);
    expect(hit?.params.minPx).toBe(32);
  });

  it("synthesizes readable inferred axioms for open-ended custom medium checks outside any hardcoded check map", () => {
    const makeCustomTraj = (id: string, recordedAt: string, productType: string) =>
      parsePreferenceTrajectory({
        schemaVersion: "palate.trajectory/v1",
        id,
        recordedAt,
        source: { kind: "owner_correction", confidence: 0.94 },
        context: {
          productType,
          platform: "cad_studio",
          surface: "enclosure",
          formFactor: "monitor",
          occasion: "dfm_check",
          medium: "custom"
        },
        beforeRejected: null,
        afterKept: null,
        beforeSummary: "Enclosure wall was 1.1mm.",
        afterSummary: "Raised enclosure wall to 2.2mm.",
        diff: null,
        ownerWords: "Keep machined aluminum wall thickness at or above 2mm.",
        scope: { level: "platform", platform: "cad_studio" },
        ontologyTags: ["quality.craft"],
        craftConceptIds: [],
        standing: "active",
        supersededBy: null,
        synthesizedChecks: [
          {
            id: `chk:${id}`,
            trajectoryId: id,
            kind: "cad_wall_thickness_mm",
            medium: "custom",
            params: { minMm: 2 },
            gateState: "active",
            verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
            laterKeptEvaluations: { total: 0, falseAlarms: 0 }
          }
        ]
      });

    const axioms = synthesizeOwnerTasteAxioms([
      makeCustomTraj("traj:cad-1", "2026-12-18T10:00:00.000Z", "hardware_enclosure"),
      makeCustomTraj("traj:cad-2", "2026-12-19T10:00:00.000Z", "audio_interface")
    ]);

    const customAxiom = axioms.find((a) => a.clusterKey === "check:cad_wall_thickness_mm");
    expect(customAxiom).toBeDefined();
    expect(customAxiom!.scopeTier).toBe("global_invariant");
    expect(customAxiom!.title).toBe("Cad wall thickness mm");
    expect(customAxiom!.statement).toContain("minMm=2");
    expect(customAxiom!.supportCount).toBe(2);
    expect(customAxiom!.medium).toBe("custom");
  });
});
