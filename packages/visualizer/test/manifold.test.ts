import { describe, it, expect } from "vitest";
import {
  filterTrajectoriesByMedium,
  loadInitialGraphModel
} from "../src/graph/realStore.js";
import { buildManifoldScene, getNearestNeighbors } from "../src/graph/manifoldLayout.js";

describe("@palate/visualizer store hydration and 3D chromatic manifold layout", () => {
  it("hydrates 14 public references, 3 standards specs, cross-medium trajectories, and craft vocabulary state", async () => {
    const model = await loadInitialGraphModel();
    expect(model.irs.length).toBe(14);
    expect(model.skills.length).toBe(3);
    expect(model.trajectories.length).toBeGreaterThanOrEqual(8);
    expect(filterTrajectoriesByMedium(model.trajectories, "all").length).toBe(model.trajectories.length);
    expect(filterTrajectoriesByMedium(model.trajectories, "web_dom").length).toBeGreaterThanOrEqual(5);
    expect(filterTrajectoriesByMedium(model.trajectories, "timeline_cut").length).toBeGreaterThanOrEqual(1);
    expect(filterTrajectoriesByMedium(model.trajectories, "audio_mix").length).toBeGreaterThanOrEqual(1);
    expect(filterTrajectoriesByMedium(model.trajectories, "prose_doc").length).toBeGreaterThanOrEqual(1);
    expect(model.craftSummary.length).toBeGreaterThanOrEqual(10);
    expect(model.craftSummary.filter((c) => c.stage !== "unseen").length).toBeGreaterThanOrEqual(4);
    expect(model.ontologyNodes.length).toBeGreaterThanOrEqual(20);
  });

  it("projects finite 3D cloud, 2D mosaic, and 5-layer ontology strata coordinates with zero em dashes", async () => {
    const model = await loadInitialGraphModel();
    const scene = buildManifoldScene(model);

    expect(scene.sources.length).toBe(14);
    expect(scene.particles.length).toBeGreaterThan(1000);
    expect(scene.ontologyNodes.length).toBeGreaterThan(10);

    for (const src of scene.sources) {
      for (const v of [...src.likenessPos, ...src.mosaicPos, ...src.strataPos]) {
        expect(Number.isFinite(v)).toBe(true);
      }
      expect(src.name.includes("\u2014")).toBe(false);
    }

    for (const tile of scene.particles) {
      for (const v of [...tile.cloudPos, ...tile.mosaicPos, ...tile.ontologyPos]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }

    const linearNeighbors = getNearestNeighbors(scene, "src:linear", 3);
    expect(linearNeighbors.length).toBe(3);
  });
});
