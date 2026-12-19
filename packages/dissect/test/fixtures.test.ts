import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseDesignIR,
  PreferenceTrajectorySchema,
  SkillArtifactSchema,
  CRAFT_VOCABULARY_MAP,
  type PreferenceTrajectory
} from "@palate/ir";
import { DesignGraph } from "@palate/graph";
import { evaluateRenderCheck } from "@palate/solver";
import { sanitizeIRForPublicExport } from "../src/sanitize.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

const REQUIRED_PUBLIC_DISSECTIONS = [
  "genesis-ai.ir.json",
  "chai-discovery.ir.json",
  "supermemory.ir.json",
  "exa.ir.json",
  "physical-intelligence.ir.json",
  "thinking-machines.ir.json",
  "linear.ir.json",
  "cursor.ir.json",
  "mercury.ir.json",
  "granola.ir.json",
  "teenage-engineering.ir.json",
  "vercel.ir.json",
  "aevion.ir.json",
  "anatomy.ir.json"
] as const;

const REQUIRED_PUBLIC_SKILLS = [
  "w3c-wcag-22.skill.json",
  "swiss-editorial-type.skill.json",
  "surface-restraint.skill.json"
] as const;

describe("Public reference dissections, standards specs, and synthetic trajectories", () => {
  it("loads and sanitizes all 14 live-measured public company dissections plus record_only fixture", () => {
    const dir = path.join(REPO_ROOT, "fixtures", "dissections");
    const graph = new DesignGraph();

    for (const file of [...REQUIRED_PUBLIC_DISSECTIONS, "legacy-saas-record-only.ir.json"]) {
      const fullPath = path.join(dir, file);
      expect(fs.existsSync(fullPath), `missing fixture ${file}`).toBe(true);
      const raw = JSON.parse(fs.readFileSync(fullPath, "utf8"));
      const parsed = parseDesignIR(raw);
      const sanitized = sanitizeIRForPublicExport(parsed);
      expect(sanitized.id).toBe(parsed.id);
      graph.ingestIR(sanitized);
    }

    const allIrs = graph.listIRs();
    const active = allIrs.filter((ir) => ir.source.standing === "taste");
    expect(active.length).toBe(14);
    expect(allIrs.length).toBe(15);
    expect(allIrs.some((ir) => ir.source.standing === "record_only")).toBe(true);
  });

  it("loads and validates all 3 public design standard specs", () => {
    const dir = path.join(REPO_ROOT, "fixtures", "skills");
    for (const file of REQUIRED_PUBLIC_SKILLS) {
      const fullPath = path.join(dir, file);
      expect(fs.existsSync(fullPath), `missing skill fixture ${file}`).toBe(true);
      const raw = JSON.parse(fs.readFileSync(fullPath, "utf8"));
      const spec = SkillArtifactSchema.parse(raw);
      expect(spec.claims.length).toBeGreaterThanOrEqual(5);
      expect(JSON.stringify(spec).includes("\u2014")).toBe(false);
    }
  });

  it("validates synthetic public trajectories and verifies every acceptance-gated check discriminates before vs after", () => {
    const trajPath = path.join(REPO_ROOT, "fixtures", "trajectories", "sample-trajectories.json");
    expect(fs.existsSync(trajPath)).toBe(true);

    const list = JSON.parse(fs.readFileSync(trajPath, "utf8")) as unknown[];
    expect(list.length).toBeGreaterThanOrEqual(4);

    for (const item of list) {
      const traj: PreferenceTrajectory = PreferenceTrajectorySchema.parse(item);
      expect(traj.beforeRejected).not.toBeNull();
      expect(traj.afterKept).not.toBeNull();
      expect(traj.diff).not.toBeNull();
      expect(traj.craftConceptIds.length).toBeGreaterThanOrEqual(1);

      for (const cid of traj.craftConceptIds) {
        expect(CRAFT_VOCABULARY_MAP.get(cid), `unknown craft concept ${cid}`).toBeDefined();
      }

      for (const check of traj.synthesizedChecks) {
        expect(check.gateState).toBe("active");
        const beforeRes = evaluateRenderCheck(
          { kind: check.kind, params: check.params },
          traj.beforeRejected!
        );
        const afterRes = evaluateRenderCheck(
          { kind: check.kind, params: check.params },
          traj.afterKept!
        );
        expect(beforeRes.pass, `${check.id} must FAIL on beforeRejected`).toBe(false);
        expect(afterRes.pass, `${check.id} must PASS on afterKept`).toBe(true);
      }
    }
  });

  it("validates cross-medium synthetic trajectories (timeline_cut, audio_mix, prose_doc) and verifies every check separates before vs after", () => {
    const crossPath = path.join(REPO_ROOT, "fixtures", "trajectories", "cross-medium-trajectories.json");
    expect(fs.existsSync(crossPath)).toBe(true);

    const list = JSON.parse(fs.readFileSync(crossPath, "utf8")) as unknown[];
    expect(list.length).toBeGreaterThanOrEqual(3);

    const seenMediums = new Set<string>();
    for (const item of list) {
      const traj = PreferenceTrajectorySchema.parse(item);
      expect(traj.beforeRejected).not.toBeNull();
      expect(traj.afterKept).not.toBeNull();
      expect(traj.diff).not.toBeNull();
      expect(traj.context.medium).toBeDefined();
      seenMediums.add(traj.context.medium!);

      for (const check of traj.synthesizedChecks) {
        expect(check.gateState).toBe("active");
        const beforeRes = evaluateRenderCheck(
          { kind: check.kind, params: check.params },
          traj.beforeRejected!
        );
        const afterRes = evaluateRenderCheck(
          { kind: check.kind, params: check.params },
          traj.afterKept!
        );
        expect(beforeRes.pass, `${check.id} must FAIL on beforeRejected`).toBe(false);
        expect(afterRes.pass, `${check.id} must PASS on afterKept`).toBe(true);
      }
    }

    expect(seenMediums.has("timeline_cut")).toBe(true);
    expect(seenMediums.has("audio_mix")).toBe(true);
    expect(seenMediums.has("prose_doc")).toBe(true);
  });

  it("validates expanded multi-domain chronological trajectories (16+ total including superseded shifts)", () => {
    const multiPath = path.join(REPO_ROOT, "fixtures", "trajectories", "multi-domain-trajectories.json");
    expect(fs.existsSync(multiPath)).toBe(true);

    const sample = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "fixtures", "trajectories", "sample-trajectories.json"), "utf8")
    ) as unknown[];
    const cross = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "fixtures", "trajectories", "cross-medium-trajectories.json"), "utf8")
    ) as unknown[];
    const multi = JSON.parse(fs.readFileSync(multiPath, "utf8")) as unknown[];

    expect(sample.length + cross.length + multi.length).toBeGreaterThanOrEqual(16);

    let supersededCount = 0;
    for (const item of multi) {
      const traj = PreferenceTrajectorySchema.parse(item);
      if (traj.standing === "superseded") {
        supersededCount++;
        expect(traj.supersededBy).toBeTruthy();
      }
      if (traj.beforeRejected && traj.afterKept) {
        for (const check of traj.synthesizedChecks) {
          expect(check.gateState).toBe("active");
          const beforeRes = evaluateRenderCheck(
            { kind: check.kind, params: check.params },
            traj.beforeRejected
          );
          const afterRes = evaluateRenderCheck(
            { kind: check.kind, params: check.params },
            traj.afterKept
          );
          expect(beforeRes.pass, `${check.id} must FAIL on beforeRejected`).toBe(false);
          expect(afterRes.pass, `${check.id} must PASS on afterKept`).toBe(true);
        }
      }
    }
    expect(supersededCount).toBeGreaterThanOrEqual(2);
  });
});
