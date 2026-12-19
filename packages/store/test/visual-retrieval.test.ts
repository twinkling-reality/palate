import { describe, expect, it } from "vitest";
import { parseRenderedObservation, type PreferenceTrajectory } from "@palate/ir";
import { retrieveBrief } from "../src/index.js";

function makeObsWithVec(id: string, vector: number[]) {
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id,
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "web_app",
      platform: "web",
      surface: "primary",
      formFactor: "laptop",
      occasion: "review",
      medium: "web_dom"
    },
    viewport: { widthPx: 1440, heightPx: 900, dpr: 1 },
    scroll: { x: 0, y: 0, docHeightPx: 900 },
    pageBackgroundHex: "#eaeaea",
    boxes: [],
    copyLines: [],
    perceptualVector: vector
  });
}

function makeTraj(
  id: string,
  ownerWords: string,
  beforeVec: number[],
  afterVec: number[]
): PreferenceTrajectory {
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: "2026-12-18T10:00:00.000Z",
    source: { kind: "live_render_diff", confidence: 0.95 },
    context: {
      productType: "web_app",
      platform: "web",
      surface: "primary",
      formFactor: "laptop",
      occasion: "review",
      medium: "web_dom"
    },
    beforeRejected: makeObsWithVec(`obs:${id}:before`, beforeVec),
    afterKept: makeObsWithVec(`obs:${id}:after`, afterVec),
    beforeSummary: "Previous structural state.",
    afterSummary: "Updated structural state.",
    diff: null,
    ownerWords,
    scope: { level: "platform", platform: "web", surface: "primary" },
    ontologyTags: ["layout.grid"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: []
  };
}

describe("Track 2: 5-signal hybrid retrieval with PerceptualVector cosine similarity", () => {
  it("retrieves visually matching past rejection via PerceptualVector cosine similarity despite zero lexical overlap", () => {
    const clutteredRejectionVec = [
      0.08, 0.94, 0.15, 0.91, 0.89, 0.05, 0.06, 0.04, 0.82, 0.92, 0.1, 0.95, 0.72, 0.15, 0.45, 0.35
    ];
    const calmEditorialVec = [
      0.78, 0.31, 0.95, 0.18, 0.22, 0.85, 0.72, 0.76, 0.06, 0.52, 0.55, 0.92, 0.88, 0.4, 0.14, 0.25
    ];
    const denseDarkTableVec = [
      0.24, 0.62, 0.96, 0.25, 0.84, 0.32, 0.28, 0.2, 0.04, 0.48, 0.35, 0.08, 0.84, 0.08, 0.22, 0.15
    ];

    const trajClutteredMatch = makeTraj(
      "traj:visual-match-zero-lex",
      "Fix overcrowded crimson wall mosaic.",
      clutteredRejectionVec,
      calmEditorialVec
    );
    const trajUnrelatedTable = makeTraj(
      "traj:unrelated-table",
      "Tune spreadsheet column header padding.",
      denseDarkTableVec,
      denseDarkTableVec
    );
    const trajUnrelatedModal = makeTraj(
      "traj:unrelated-modal",
      "Adjust dialog backdrop spacing.",
      calmEditorialVec,
      calmEditorialVec
    );

    // Query has completely different words / class names (ZERO lexical overlap with trajClutteredMatch)
    // but supplies a structurally similar 16-float PerceptualVector to clutteredRejectionVec
    const queryVec = [
      0.1, 0.92, 0.18, 0.88, 0.87, 0.07, 0.08, 0.06, 0.79, 0.9, 0.12, 0.94, 0.7, 0.16, 0.43, 0.33
    ];

    const ranked = retrieveBrief([trajUnrelatedTable, trajUnrelatedModal, trajClutteredMatch], {
      query: "Refactor alpha widget container",
      medium: "web_dom",
      platform: "web",
      perceptualVector: queryVec,
      topK: 3
    });

    expect(ranked[0]!.trajectory.id).toBe("traj:visual-match-zero-lex");
    expect(ranked[0]!.matchedSignals.some((s) => s.startsWith("perceptual_cos:"))).toBe(true);
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
  });
});
