import { describe, expect, it } from "vitest";
import {
  CANONICAL_ONTOLOGY_LINKS,
  CANONICAL_ONTOLOGY_NODES,
  CRAFT_VOCABULARY,
  ONTOLOGY_NODE_MAP,
  advanceCraftStage,
  formatQuietCraftNote,
  resolveOntologyAlias,
  validateOntologyNaming
} from "../src/index.js";

describe("@palate/ir 4-layer ontology lens and craft vocabulary", () => {
  it("contains all 5 roots and 31 level-1 branches with valid unique Title Case naming", () => {
    const roots = CANONICAL_ONTOLOGY_NODES.filter((n) => n.depth === 0);
    const level1 = CANONICAL_ONTOLOGY_NODES.filter((n) => n.depth === 1);
    expect(roots).toHaveLength(5);
    expect(level1).toHaveLength(31);

    const naming = validateOntologyNaming(CANONICAL_ONTOLOGY_NODES);
    expect(naming.valid).toBe(true);
    expect(naming.duplicateNames).toEqual([]);
    expect(naming.unjustifiedJoinedNames).toEqual([]);

    for (const link of CANONICAL_ONTOLOGY_LINKS) {
      expect(ONTOLOGY_NODE_MAP.has(link.source)).toBe(true);
      expect(ONTOLOGY_NODE_MAP.has(link.target)).toBe(true);
    }
    expect(resolveOntologyAlias("sound.tactile")).toBe("haptics");
  });

  it("models craft vocabulary with aliases, ontology links, and monotonic zero-score progression", () => {
    expect(CRAFT_VOCABULARY.length).toBeGreaterThanOrEqual(16);
    for (const concept of CRAFT_VOCABULARY) {
      expect(ONTOLOGY_NODE_MAP.has(concept.ontologyNodeId)).toBe(true);
      expect(concept.aliases.length).toBeGreaterThanOrEqual(1);
    }

    const s1 = advanceCraftStage("unseen", "met");
    const s2 = advanceCraftStage(s1, "guided");
    const s3 = advanceCraftStage(s2, "unaided");
    const s4 = advanceCraftStage(s3, "guided"); // never regresses
    expect([s1, s2, s3, s4]).toEqual(["met", "guided", "unaided", "unaided"]);

    const note = formatQuietCraftNote(CRAFT_VOCABULARY[0]!);
    expect(note).toContain(CRAFT_VOCABULARY[0]!.name);
    expect(note).not.toContain("\u2014");
  });
});
