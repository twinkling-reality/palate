import { describe, expect, it } from "vitest";
import type { PreferenceTrajectory, SkillArtifact } from "@palate/ir";
import {
  DesignGraph,
  detectAxiomSkillContradictions,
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
      productType: "web_app",
      platform: "web",
      surface: "docked_sheet",
      formFactor: "laptop",
      occasion: "review",
      medium: "web_dom"
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: "Before defect.",
    afterSummary: "Clean after state.",
    diff: null,
    ownerWords: "Keep it clean.",
    scope: { level: "platform", platform: "web", surface: "docked_sheet" },
    ontologyTags: ["look.depth"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: [],
    ...rest
  };
}

describe("Track C: Recurring-theme Owner Taste Axiom synthesis and skill contradiction detection", () => {
  it("clusters 2+ recurring active trajectories into epistemic inferred Owner Taste Axioms with full provenance and ignores superseded records", () => {
    const trajs: PreferenceTrajectory[] = [
      makeTraj({
        id: "traj:shadow-1",
        recordedAt: "2026-12-10T10:00:00.000Z",
        beforeSummary: "Docked sheet used a heavy drop shadow.",
        afterSummary: "Flat matte white sheet with 1px hairline and zero shadow.",
        ownerWords: "Remove drop shadows from docked sheets."
      }),
      makeTraj({
        id: "traj:shadow-2",
        recordedAt: "2026-12-12T10:00:00.000Z",
        beforeSummary: "Popover had ambient box-shadow elevation.",
        afterSummary: "Flat popover with 1px border and no drop shadow.",
        ownerWords: "Never use drop shadows on popovers."
      }),
      makeTraj({
        id: "traj:dash-1",
        recordedAt: "2026-12-13T10:00:00.000Z",
        context: {
          productType: "technical_docs",
          platform: "docs_prose",
          surface: "release_notes",
          formFactor: "laptop",
          occasion: "copy_edit",
          medium: "prose_doc"
        },
        ownerWords: "Remove em dashes from release notes.",
        ontologyTags: ["words.voice"],
        synthesizedChecks: [
          {
            id: "chk:dash-1",
            trajectoryId: "traj:dash-1",
            kind: "no_em_dash",
            medium: "prose_doc",
            params: {},
            gateState: "active",
            verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
            laterKeptEvaluations: { total: 0, falseAlarms: 0 }
          }
        ]
      }),
      makeTraj({
        id: "traj:dash-2",
        recordedAt: "2026-12-14T10:00:00.000Z",
        ownerWords: "Never put em dashes inside UI copy.",
        ontologyTags: ["words.voice"],
        synthesizedChecks: [
          {
            id: "chk:dash-2",
            trajectoryId: "traj:dash-2",
            kind: "no_em_dash",
            medium: "web_dom",
            params: {},
            gateState: "active",
            verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
            laterKeptEvaluations: { total: 0, falseAlarms: 0 }
          }
        ]
      }),
      // Superseded records must NOT synthesize axioms
      makeTraj({
        id: "traj:sup-1",
        standing: "superseded",
        supersededBy: "traj:shadow-1",
        ownerWords: "Avoid backdrop blur everywhere."
      }),
      makeTraj({
        id: "traj:sup-2",
        standing: "superseded",
        supersededBy: "traj:shadow-2",
        ownerWords: "No backdrop blur glass surfaces."
      })
    ];

    const axioms = synthesizeOwnerTasteAxioms(trajs);
    expect(axioms.length).toBeGreaterThanOrEqual(2);
    for (const ax of axioms) {
      expect(ax.epistemic).toBe("inferred");
      expect(ax.sourceTrajectoryIds.length).toBeGreaterThanOrEqual(2);
    }

    const shadowAxiom = axioms.find((a) => a.codeCheckId === "no_shadows");
    expect(shadowAxiom).toBeDefined();
    expect(shadowAxiom!.sourceTrajectoryIds).toEqual(
      expect.arrayContaining(["traj:shadow-1", "traj:shadow-2"])
    );

    const dashAxiom = axioms.find((a) => a.codeCheckId === "no_em_dash");
    expect(dashAxiom).toBeDefined();
    expect(dashAxiom!.sourceTrajectoryIds).toEqual(
      expect.arrayContaining(["traj:dash-1", "traj:dash-2"])
    );

    // Superseded backdrop-blur trajectories must not form an axiom
    expect(axioms.find((a) => a.codeCheckId === "no_backdrop_blur")).toBeUndefined();
  });

  it("detects contradictions between synthesized Owner Taste Axioms and external skill claims", () => {
    const trajs: PreferenceTrajectory[] = [
      makeTraj({
        id: "traj:s1",
        ownerWords: "Never use drop shadows on white sheets."
      }),
      makeTraj({
        id: "traj:s2",
        ownerWords: "Remove drop shadows on popovers and panels."
      })
    ];

    const externalSkill: SkillArtifact = {
      sourceId: "skill:external-ui-guide",
      name: "External UI Guide",
      license: { spdx: "MIT", redistribution: "permissive" },
      independenceGroup: "grp:external",
      contentHash: "abc12345",
      standing: "taste",
      claims: [
        {
          id: "claim:ext:shadow-do",
          sourceId: "skill:external-ui-guide",
          ontologyNodeId: "look.depth",
          layer: "dimensions",
          polarity: "do",
          ruleKind: "pattern",
          statement: "Use layered drop shadows on floating cards and sheets to create elevation.",
          codeCheckId: "no_shadows",
          scope: { platform: "all" },
          independenceGroup: "grp:external",
          standing: "taste"
        }
      ]
    };

    const axioms = synthesizeOwnerTasteAxioms(trajs);
    const clashes = detectAxiomSkillContradictions(axioms, [externalSkill]);
    expect(clashes).toHaveLength(1);
    expect(clashes[0]!.claimId).toBe("claim:ext:shadow-do");
    expect(clashes[0]!.axiomId).toBe(axioms[0]!.id);
    expect(clashes[0]!.precedenceWinner).toBe("owner_axiom");

    // Also wired cleanly through DesignGraph
    const graph = new DesignGraph();
    for (const t of trajs) graph.ingestTrajectory(t);
    graph.ingestSkill(externalSkill);
    expect(graph.synthesizeAxioms().length).toBeGreaterThanOrEqual(1);
    expect(graph.analyzeAxiomContradictions()).toHaveLength(1);
  });
});
