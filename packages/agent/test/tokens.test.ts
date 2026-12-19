import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PalateStore } from "@palate/store";
import { createInitialTastePosterior, updateTastePosterior } from "@palate/solver";
import {
  compileDesignBrief,
  exportSynthesizedTokens,
  loadPalateWorkspace,
  runCli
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

describe("Posterior-driven token synthesis, palate tokens CLI, and posterior-aware briefs", () => {
  it("hydrates calibrated taste posterior into workspace and surfaces learned signature in compileDesignBrief", () => {
    const storeDir = makeTempDir("palate-posterior-brief-");
    const store = new PalateStore(storeDir);
    try {
      let posterior = createInitialTastePosterior("2026-12-19T00:00:00.000Z");
      for (let i = 0; i < 3; i++) {
        posterior = updateTastePosterior(posterior, {
          axis: "surfaceSeparation",
          valueA: 0.1,
          valueB: 0.9,
          kept: "A"
        });
        posterior = updateTastePosterior(posterior, {
          axis: "cornerGeometry",
          valueA: 0.1,
          valueB: 0.9,
          kept: "A"
        });
      }
      store.saveTastePosterior(posterior);
    } finally {
      store.close();
    }

    const ws = loadPalateWorkspace({
      storeDir,
      includeFixtures: true,
      includeGlobalStore: false
    });

    expect(ws.tastePosterior).not.toBeNull();
    expect(ws.tastePosterior!.totalComparisons).toBe(6);
    expect(ws.posteriorOrigin).toBe("workspace");

    const brief = compileDesignBrief(
      { task: "Design a docked editorial inspector sheet", polarity: "light" },
      ws
    );
    expect(brief.posteriorProfile.length).toBe(8);
    expect(brief.markdown).toContain("## Learned Taste Signature");
    expect(brief.markdown).toContain("[inferred]");
    expect(brief.markdown).toContain("Quiet 1px hairline");
    expect(brief.markdown.includes("\u2014")).toBe(false);
  });

  it("exports reconciled CSS, Tailwind v4, and W3C DTCG tokens via exportSynthesizedTokens and palate tokens CLI", async () => {
    const storeDir = makeTempDir("palate-tokens-cli-");
    const outDir = makeTempDir("palate-tokens-out-");
    const store = new PalateStore(storeDir);
    try {
      let posterior = createInitialTastePosterior("2026-12-19T00:00:00.000Z");
      for (let i = 0; i < 3; i++) {
        posterior = updateTastePosterior(posterior, {
          axis: "spatialDensity",
          valueA: 0.15,
          valueB: 0.85,
          kept: "B"
        });
      }
      store.saveTastePosterior(posterior);
    } finally {
      store.close();
    }

    const ws = loadPalateWorkspace({
      storeDir,
      includeFixtures: true,
      includeGlobalStore: false
    });

    const cssOut = join(outDir, "tokens.css");
    const resCss = exportSynthesizedTokens(ws, {
      format: "css",
      polarity: "light",
      accentHex: "#386a34",
      outPath: cssOut
    });
    expect(resCss.comparisons).toBe(3);
    expect(resCss.failedConstraints).toBe(0);
    expect(existsSync(cssOut)).toBe(true);
    expect(readFileSync(cssOut, "utf8")).toContain("--palate-ground:");
    expect(readFileSync(cssOut, "utf8")).toContain("@media (prefers-reduced-motion: reduce)");

    const twCli = await runCli(
      ["tokens", "--format", "tailwind-v4", "--polarity", "dark", "--accent", "#386a34"],
      { storeDir }
    );
    expect(twCli.exitCode).toBe(0);
    expect(twCli.stdout).toContain("@theme {");
    expect(twCli.stdout).toContain("--color-ground:");
    expect(twCli.stdout.includes("\u2014")).toBe(false);

    const dtcgCli = await runCli(["tokens", "--format", "dtcg", "--polarity", "light"], {
      storeDir
    });
    expect(dtcgCli.exitCode).toBe(0);
    const parsedDtcg = JSON.parse(dtcgCli.stdout);
    expect(parsedDtcg.$schema).toBe("https://www.designtokens.org/schemas/2025.10/format.json");
    expect(parsedDtcg.color.ink.$value.hex).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
