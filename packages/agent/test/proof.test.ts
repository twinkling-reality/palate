import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPalateWorkspace } from "../src/workspace.js";
import { compileDesignBrief } from "../src/brief.js";
import { verifyTarget } from "../src/verify.js";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const REPO_ROOT = resolve(__dirname, "../../..");

describe("Real A/B empirical build proof (Arm A unguided vs Arm B Palate)", () => {
  it("proves Arm A fails live Chromium CDP checks while Arm B built from Palate brief passes 100%", async () => {
    const ws = loadPalateWorkspace({ repoRoot: REPO_ROOT, includeLocalStore: false });
    const armAPath = join(REPO_ROOT, "proof", "arm-a-raw.html");
    const armBPath = join(REPO_ROOT, "proof", "arm-b-palate.html");
    const comparePath = join(REPO_ROOT, "proof", "compare.html");

    expect(existsSync(armAPath)).toBe(true);
    expect(existsSync(armBPath)).toBe(true);
    expect(existsSync(comparePath)).toBe(true);

    // Confirm brief compiles cleanly for this exact task
    const brief = compileDesignBrief(
      {
        task: "Build a token deployment inspector workspace with Clear and Done actions",
        platform: "web",
        surface: "docked_sheet",
        productType: "design_inspector",
        polarity: "light"
      },
      ws
    );
    expect(brief.retrievedTrajectories.length).toBeGreaterThanOrEqual(3);
    expect(brief.activeChecks.length).toBeGreaterThanOrEqual(4);

    const armAHtml = readFileSync(armAPath, "utf8");
    const armBHtml = readFileSync(armBPath, "utf8");

    const armAReport = await verifyTarget(
      { html: armAHtml, platform: "web", surface: "docked_sheet" },
      ws
    );
    const armBReport = await verifyTarget(
      { html: armBHtml, platform: "web", surface: "docked_sheet" },
      ws
    );

    const armAFailed = armAReport.checkResults.filter((r) => !r.pass).map((r) => r.kind);
    const armBFailed = armBReport.checkResults.filter((r) => !r.pass).map((r) => r.kind);

    expect(armAReport.passed).toBe(false);
    expect(armAFailed.length).toBeGreaterThanOrEqual(5);
    expect(armAFailed).toContain("one_surface");
    expect(armAFailed).toContain("min_hit_target");
    expect(armAFailed).toContain("row_same_size");
    expect(armAFailed).toContain("apca_contrast");
    expect(armAFailed).toContain("no_middle_dots");

    expect(armBFailed).toEqual([]);
    expect(armBReport.passed).toBe(true);
    expect(armBReport.checkResults.length).toBeGreaterThanOrEqual(8);
  }, 25000);
});
