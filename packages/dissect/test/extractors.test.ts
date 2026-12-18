import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  dissectRepo,
  dissectSkillDirectory,
  extractTrajectoriesFromSessionTranscript,
  sanitizeIRForPublicExport
} from "../src/index.js";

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

describe("@palate/dissect repo, skill, and silent session extractors", () => {
  it("dissects a local repository into opaque repo:<slug> IR with 18 static codeTraits and zero local paths", () => {
    const dir = makeDir("palate-repo-");
    writeFileSync(
      join(dir, "styles.css"),
      `
        :root { --bg: #eaeaea; --ink: #050505; --accent: #386a34; }
        body { background: #eaeaea; color: #050505; font-family: "Geist", sans-serif; font-size: 14px; }
        .metric { font-variant-numeric: tabular-nums; }
        .btn { border-radius: 999px; transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1); border: 1px solid #d0d0d0; }
        @media (prefers-reduced-motion: reduce) { .btn { transition: none; } }
      `,
      "utf8"
    );

    const ir = dissectRepo(dir, { slug: "demo-studio", standing: "taste" });
    expect(ir.source.handle).toBe("repo:demo-studio");
    expect(ir.codeTraits?.usesPillControls).toBe(true);
    expect(ir.codeTraits?.honorsReducedMotion).toBe(true);
    expect(ir.codeTraits?.usesTabularNums).toBe(true);
    expect(ir.codeTraits?.usesShadows).toBe(false);
    expect(() => sanitizeIRForPublicExport(ir)).not.toThrow();
  });

  it("dissects multi-file Agent Skills (SKILL.md + reference/*.md) with SPDX classification", () => {
    const dir = makeDir("palate-skill-");
    mkdirSync(join(dir, "reference"), { recursive: true });
    writeFileSync(
      join(dir, "SKILL.md"),
      `---
name: Clean Surface
license: MIT
---
- Never use drop shadows on flat panels.
- Never use em dashes in UI copy.
`,
      "utf8"
    );
    writeFileSync(
      join(dir, "reference", "motion.md"),
      "- Always honor prefers-reduced-motion.\n- Avoid linear easing on state changes.\n",
      "utf8"
    );

    const skill = dissectSkillDirectory(dir, { id: "skill:clean-surface", name: "Clean Surface", spdx: "MIT" });
    expect(skill.license.redistribution).toBe("permissive");
    expect(skill.artifact.claims.some((c) => c.codeCheckId === "no_shadows")).toBe(true);
    expect(skill.artifact.claims.some((c) => c.codeCheckId === "no_em_dash")).toBe(true);
    expect(skill.artifact.claims.some((c) => c.codeCheckId === "honor_reduced_motion")).toBe(true);
  });

  it("extracts high-confidence PreferenceTrajectories from session transcripts using P6 prefilter and human-origin guard", () => {
    const turns = [
      {
        id: "t1",
        timestamp: "2026-12-18T12:00:00.000Z",
        originKind: "human" as const,
        text: "Build an inspector page.",
        touchedUiFiles: []
      },
      {
        id: "t2",
        timestamp: "2026-12-18T12:02:00.000Z",
        originKind: "agent" as const,
        text: "Why is there a drop shadow and divider line in this modal?",
        touchedUiFiles: ["src/Inspector.tsx"]
      },
      {
        id: "t3",
        timestamp: "2026-12-18T12:05:00.000Z",
        originKind: "human" as const,
        text: "Remove the drop shadow and open details in a docked side panel instead of a modal covering the document.",
        touchedUiFiles: ["src/Inspector.tsx", "src/styles.css"],
        previousAgentSummary: "Rendered details inside a centered modal overlay with drop shadow.",
        nextAgentSummary: "Replaced modal with flat docked side sheet beside the document."
      },
      {
        id: "t4",
        timestamp: "2026-12-18T12:08:00.000Z",
        originKind: "human" as const,
        text: "Run pnpm test.",
        touchedUiFiles: []
      }
    ];

    const extracted = extractTrajectoriesFromSessionTranscript(turns, {
      platform: "web",
      productType: "dev_tool",
      minConfidence: 0.7
    });

    // Agent-origin turn (t2), turn 1 (t1), and non-UI turn (t4) are filtered out; only t3 passes P6 + 0.7 gate
    expect(extracted.trajectories).toHaveLength(1);
    const traj = extracted.trajectories[0]!;
    expect(traj.ontologyTags).toContain("information.disclosure");
    expect(traj.craftConceptIds).toContain("craft:opens-beside");
    expect(traj.source.confidence).toBeGreaterThanOrEqual(0.7);
  });
});
