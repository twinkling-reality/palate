import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parseDesignIR, type PreferenceTrajectory, type TastePosteriorState } from "@palate/ir";
import { DesignGraph } from "@palate/graph";
import { PalateStore, retrieveRelevantTrajectories } from "@palate/store";
import { exportTasteBundle, importTasteBundle } from "../src/bundle.js";
import { compileExportRules } from "../src/exportRules.js";
import { runCli } from "../src/cli.js";
import { loadPalateWorkspace } from "../src/workspace.js";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const REPO_ROOT = resolve(__dirname, "../../..");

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

function makeTraj(
  id: string,
  opts: {
    recordedAt: string;
    productType: string;
    polarity: "light" | "dark";
    densityBand: "airy" | "dense";
    surface: string;
    ownerWords: string;
    beforeSummary: string;
    afterSummary: string;
    checkKind?: string;
    scopeLevel?: "surface" | "platform" | "product" | "global";
  }
): PreferenceTrajectory {
  return {
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt: opts.recordedAt,
    source: { kind: "owner_correction", confidence: 1 },
    context: {
      productType: opts.productType,
      platform: "web",
      surface: opts.surface,
      formFactor: "laptop",
      occasion: "inspect",
      medium: "web_dom",
      polarity: opts.polarity,
      densityBand: opts.densityBand
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary: opts.beforeSummary,
    afterSummary: opts.afterSummary,
    diff: null,
    ownerWords: opts.ownerWords,
    scope: {
      level: opts.scopeLevel ?? "platform",
      platform: "web",
      surface: opts.surface,
      productType: opts.productType
    },
    ontologyTags: ["look.colour", "words.voice"],
    craftConceptIds: [],
    standing: "active",
    supersededBy: null,
    synthesizedChecks: opts.checkKind
      ? [
          {
            id: `chk:${id}`,
            trajectoryId: id,
            kind: opts.checkKind,
            medium: "web_dom",
            params: {},
            gateState: "active",
            verifiedOnTeachingPair: { failedBefore: true, passedAfter: true },
            laterKeptEvaluations: { total: 0, falseAlarms: 0 }
          }
        ]
      : []
  };
}

describe("Track 3: Portable sanitized taste bundles and export-rules compiler", () => {
  it("exports redacted bundle with SHA-256 digest, refuses tampered/unsafe imports, and round-trips identically into a fresh store", async () => {
    const srcStoreDir = makeTempDir("palate-bundle-src-");
    const dstStoreDir = makeTempDir("palate-bundle-dst-");
    const outDir = makeTempDir("palate-bundle-out-");
    const bundlePath = join(outDir, "taste.bundle.json");

    // Synthetic secret & email in stored trajectory (redacted on export) + unsafe local path rejected on import
    const syntheticLocalPath = ["", "Users", "demo", "private", "app.tsx"].join("/");
    const syntheticSecret = ["sk", "1234567890abcdef1234567890"].join("-");
    const syntheticEmail = "owner@example.com";

    const linearFixture = parseDesignIR(
      JSON.parse(readFileSync(join(REPO_ROOT, "fixtures/dissections/linear.ir.json"), "utf8"))
    );

    const posterior: TastePosteriorState = {
      totalComparisons: 6,
      updatedAt: "2026-12-18T16:00:00.000Z",
      axes: {
        surfaceSeparation: { axis: "surfaceSeparation", mean: 0.22, variance: 0.025, comparisons: 2, updatedAt: "2026-12-18T16:00:00.000Z" },
        spatialDensity: { axis: "spatialDensity", mean: 0.78, variance: 0.025, comparisons: 2, updatedAt: "2026-12-18T16:00:00.000Z" },
        chromaticRestraint: { axis: "chromaticRestraint", mean: 0.25, variance: 0.03, comparisons: 2, updatedAt: "2026-12-18T16:00:00.000Z" },
        typographicContrast: { axis: "typographicContrast", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: "2026-12-18T16:00:00.000Z" },
        cornerGeometry: { axis: "cornerGeometry", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: "2026-12-18T16:00:00.000Z" },
        hierarchySharpness: { axis: "hierarchySharpness", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: "2026-12-18T16:00:00.000Z" },
        motionPhysics: { axis: "motionPhysics", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: "2026-12-18T16:00:00.000Z" },
        voiceTerseness: { axis: "voiceTerseness", mean: 0.5, variance: 0.12, comparisons: 0, updatedAt: "2026-12-18T16:00:00.000Z" }
      }
    };

    const srcStore = new PalateStore(srcStoreDir);
    srcStore.recordSource(linearFixture, "owner");
    srcStore.recordTrajectory(
      makeTraj("traj:b1", {
        recordedAt: "2026-12-18T10:00:00.000Z",
        productType: "editorial_gallery",
        polarity: "light",
        densityBand: "airy",
        surface: "docked_sheet",
        ownerWords: `Remove em dashes for ${syntheticEmail} with token ${syntheticSecret}.`,
        beforeSummary: "Copy used em dashes and dense layout.",
        afterSummary: "Plain commas and calm spacing.",
        checkKind: "no_em_dash"
      }),
      "owner"
    );
    srcStore.recordTrajectory(
      makeTraj("traj:b2", {
        recordedAt: "2026-12-18T11:00:00.000Z",
        productType: "pro_workbench",
        polarity: "dark",
        densityBand: "dense",
        surface: "command_bar",
        ownerWords: "Keep zero em dashes across dense dark pro workbench command bar.",
        beforeSummary: "Command hints used em dashes.",
        afterSummary: "Command hints used plain concise phrases.",
        checkKind: "no_em_dash"
      }),
      "owner"
    );
    srcStore.saveTastePosterior(posterior);
    srcStore.close();

    // 1. Export via CLI with --include-posterior
    const expCli = await runCli(
      ["bundle", "export", "--out", bundlePath, "--include-posterior", "--json"],
      { repoRoot: REPO_ROOT, storeDir: srcStoreDir }
    );
    expect(expCli.exitCode).toBe(0);
    expect(existsSync(bundlePath)).toBe(true);

    const rawBundleText = readFileSync(bundlePath, "utf8");
    expect(rawBundleText).not.toContain(syntheticEmail);
    expect(rawBundleText).not.toContain(syntheticSecret);
    expect(rawBundleText.includes("\u2014")).toBe(false);
    expect(rawBundleText).toContain("[redacted-email]");
    expect(rawBundleText).toContain("[redacted-secret]");

    const bundleJson = JSON.parse(rawBundleText) as {
      schemaVersion: string;
      sha256Digest: string;
      sources: unknown[];
      trajectories: PreferenceTrajectory[];
      axioms: unknown[];
      posterior: TastePosteriorState | null;
    };
    expect(bundleJson.schemaVersion).toBe("palate.bundle/v1");
    expect(bundleJson.sha256Digest).toMatch(/^[0-9a-f]{64}$/);
    expect(bundleJson.sources.length).toBeGreaterThanOrEqual(1);
    expect(bundleJson.trajectories.length).toBe(2);
    expect(bundleJson.axioms.length).toBeGreaterThanOrEqual(1);
    expect(bundleJson.posterior?.totalComparisons).toBe(6);

    // 2. Tampered digest or unsafe path/secret payload must be rejected cleanly
    const tamperedPath = join(outDir, "tampered.bundle.json");
    writeFileSync(
      tamperedPath,
      JSON.stringify({ ...bundleJson, sha256Digest: "0".repeat(64) }, null, 2),
      "utf8"
    );
    expect(() => importTasteBundle(tamperedPath, { targetStoreDir: dstStoreDir })).toThrow(
      /digest/i
    );

    const unsafeBundlePath = join(outDir, "unsafe.bundle.json");
    const unsafeTrajs = bundleJson.trajectories.map((t, i) =>
      i === 0 ? { ...t, ownerWords: `Leak ${syntheticLocalPath} and ${syntheticSecret}` } : t
    );
    writeFileSync(
      unsafeBundlePath,
      JSON.stringify({ ...bundleJson, trajectories: unsafeTrajs }, null, 2),
      "utf8"
    );
    expect(() => importTasteBundle(unsafeBundlePath, { targetStoreDir: dstStoreDir })).toThrow(
      /path|secret|rejected/i
    );

    // 3. Dry-run import previews counts without creating DB
    const dryRes = await runCli(
      ["bundle", "import", bundlePath, "--dry-run", "--json"],
      { repoRoot: REPO_ROOT, storeDir: dstStoreDir }
    );
    expect(dryRes.exitCode).toBe(0);
    const dryReport = JSON.parse(dryRes.stdout) as {
      dryRun: boolean;
      digestVerified: boolean;
      importedTrajectories: number;
    };
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.digestVerified).toBe(true);
    expect(dryReport.importedTrajectories).toBe(2);
    expect(existsSync(join(dstStoreDir, "palate.db"))).toBe(false);

    // 4. Real import + idempotent second import
    const imp1 = await runCli(["bundle", "import", bundlePath, "--json"], {
      repoRoot: REPO_ROOT,
      storeDir: dstStoreDir
    });
    expect(imp1.exitCode).toBe(0);
    const imp1Json = JSON.parse(imp1.stdout) as {
      importedTrajectories: number;
      skippedTrajectories: number;
      posteriorImported: boolean;
    };
    expect(imp1Json.importedTrajectories).toBe(2);
    expect(imp1Json.skippedTrajectories).toBe(0);
    expect(imp1Json.posteriorImported).toBe(true);

    const imp2 = await runCli(["bundle", "import", bundlePath, "--json"], {
      repoRoot: REPO_ROOT,
      storeDir: dstStoreDir
    });
    expect(imp2.exitCode).toBe(0);
    const imp2Json = JSON.parse(imp2.stdout) as {
      importedTrajectories: number;
      skippedTrajectories: number;
    };
    expect(imp2Json.importedTrajectories).toBe(0);
    expect(imp2Json.skippedTrajectories).toBe(2);

    // 5. Verify identical retrieval and synthesized axioms between source and destination stores
    const srcRead = new PalateStore(srcStoreDir);
    const dstRead = new PalateStore(dstStoreDir);
    try {
      const srcTrajs = srcRead.listTrajectories();
      const dstTrajs = dstRead.listTrajectories();
      expect(dstTrajs.map((t) => t.id).sort()).toEqual(srcTrajs.map((t) => t.id).sort());

      const srcHits = retrieveRelevantTrajectories(srcTrajs, {
        query: "remove em dashes from docked sheet",
        platform: "web",
        surface: "docked_sheet",
        polarity: "light",
        densityBand: "airy"
      });
      const dstHits = retrieveRelevantTrajectories(dstTrajs, {
        query: "remove em dashes from docked sheet",
        platform: "web",
        surface: "docked_sheet",
        polarity: "light",
        densityBand: "airy"
      });
      expect(dstHits.map((h) => h.trajectory.id)).toEqual(srcHits.map((h) => h.trajectory.id));

      const gSrc = new DesignGraph();
      const gDst = new DesignGraph();
      for (const t of srcTrajs) gSrc.ingestTrajectory(t);
      for (const t of dstTrajs) gDst.ingestTrajectory(t);
      expect(gDst.synthesizeAxioms().map((a) => a.title)).toEqual(
        gSrc.synthesizeAxioms().map((a) => a.title)
      );
      expect(dstRead.getTastePosterior()?.totalComparisons).toBe(6);
    } finally {
      srcRead.close();
      dstRead.close();
    }
  });

  it("compiles context-conditioned rules across formats with [measured] vs [inferred] labels and zero cross-regime bleed", async () => {
    const storeDir = makeTempDir("palate-rules-store-");
    const outDir = makeTempDir("palate-rules-out-");
    const store = new PalateStore(storeDir);

    // Global invariant: 2 edits across 2 regimes
    store.recordTrajectory(
      makeTraj("traj:r1", {
        recordedAt: "2026-12-18T09:00:00.000Z",
        productType: "editorial_gallery",
        polarity: "light",
        densityBand: "airy",
        surface: "docked_sheet",
        ownerWords: "Never use em dashes anywhere in light editorial copy.",
        beforeSummary: "Header used em dashes.",
        afterSummary: "Header used commas.",
        checkKind: "no_em_dash"
      }),
      "owner"
    );
    store.recordTrajectory(
      makeTraj("traj:r2", {
        recordedAt: "2026-12-18T10:00:00.000Z",
        productType: "pro_workbench",
        polarity: "dark",
        densityBand: "dense",
        surface: "table_view",
        ownerWords: "Never use em dashes anywhere in dark workbench tables.",
        beforeSummary: "Cells used em dashes.",
        afterSummary: "Cells used clean hyphens.",
        checkKind: "no_em_dash"
      }),
      "owner"
    );

    // Dark dense regime-scoped preference (2 edits in dark dense pro_workbench)
    store.recordTrajectory(
      makeTraj("traj:r3", {
        recordedAt: "2026-12-18T11:00:00.000Z",
        productType: "pro_workbench",
        polarity: "dark",
        densityBand: "dense",
        surface: "data_grid",
        ownerWords: "Use stark dark mode obsidian surfaces and ultra dense compact rows.",
        beforeSummary: "Rows were loose on light ground.",
        afterSummary: "Dark obsidian workbench with compact dense rows."
      }),
      "owner"
    );
    store.recordTrajectory(
      makeTraj("traj:r4", {
        recordedAt: "2026-12-18T12:00:00.000Z",
        productType: "pro_workbench",
        polarity: "dark",
        densityBand: "dense",
        surface: "command_bar",
        ownerWords: "Keep dark mode obsidian ground with compact dense spacing.",
        beforeSummary: "Spacing was too airy for workbench.",
        afterSummary: "Compact dense dark workbench spacing."
      }),
      "owner"
    );

    // Light airy regime-scoped preference (2 edits in light airy editorial_gallery)
    store.recordTrajectory(
      makeTraj("traj:r5", {
        recordedAt: "2026-12-18T13:00:00.000Z",
        productType: "editorial_gallery",
        polarity: "light",
        densityBand: "airy",
        surface: "article_body",
        ownerWords: "Keep warm light paper ground with airy spacious breathing room.",
        beforeSummary: "Cramped dark surface.",
        afterSummary: "Light paper surface with generous airy whitespace."
      }),
      "owner"
    );
    store.recordTrajectory(
      makeTraj("traj:r6", {
        recordedAt: "2026-12-18T14:00:00.000Z",
        productType: "editorial_gallery",
        polarity: "light",
        densityBand: "airy",
        surface: "hero_canvas",
        ownerWords: "Prefer matte light mode and airy spacious field rhythm.",
        beforeSummary: "Dense cramped layout.",
        afterSummary: "Airy light editorial canvas."
      }),
      "owner"
    );
    store.close();

    const ws = loadPalateWorkspace({ repoRoot: REPO_ROOT, storeDir });
    const lightRules = compileExportRules(ws, {
      format: "cursor-mdc",
      polarity: "light",
      densityBand: "airy"
    });

    expect(lightRules.content).toContain("---\n");
    expect(lightRules.content).toContain("alwaysApply: true");
    expect(lightRules.content).toContain("[measured]");
    expect(lightRules.content).toContain("[inferred]");
    expect(lightRules.content).toContain("Zero em dashes");
    // Must NOT leak dark/dense pro-workbench axioms into light/airy rules
    expect(lightRules.regimeAxioms.every((a) => !a.regimeKey.includes("|dark|"))).toBe(true);
    expect(lightRules.content.toLowerCase()).not.toContain("pro workbench");
    expect(lightRules.content.includes("\u2014")).toBe(false);

    // Test CLI export-rules --format agents-md --out
    const outPath = join(outDir, "AGENTS.palate.md");
    const cliRes = await runCli(
      [
        "export-rules",
        "--format",
        "agents-md",
        "--polarity",
        "dark",
        "--density-band",
        "dense",
        "--out",
        outPath
      ],
      { repoRoot: REPO_ROOT, storeDir }
    );
    expect(cliRes.exitCode).toBe(0);
    expect(existsSync(outPath)).toBe(true);
    const written = readFileSync(outPath, "utf8");
    expect(written).toContain("[measured]");
    expect(written).toContain("[inferred]");
    expect(written).toContain("Zero em dashes");
    expect(written.includes("\u2014")).toBe(false);

    const claudeRes = await runCli(
      ["export-rules", "--format", "claude-md", "--polarity", "light", "--density-band", "airy"],
      { repoRoot: REPO_ROOT, storeDir }
    );
    expect(claudeRes.exitCode).toBe(0);
    expect(claudeRes.stdout).toContain("CLAUDE.md");
    expect(claudeRes.stdout).toContain("palate_get_brief");
    expect(claudeRes.stdout.includes("\u2014")).toBe(false);

    // Regime-scoped bundle export + --global import into isolated global store
    const globalOutDir = makeTempDir("palate-bundle-global-");
    const regimeBundlePath = join(outDir, "light.bundle.json");
    const regExp = await runCli(
      [
        "bundle",
        "export",
        "--out",
        regimeBundlePath,
        "--regime",
        "web_dom|editorial_gallery|light|inspect|airy",
        "--json"
      ],
      { repoRoot: REPO_ROOT, storeDir }
    );
    expect(regExp.exitCode).toBe(0);
    const regParsed = JSON.parse(readFileSync(regimeBundlePath, "utf8")) as {
      trajectories: PreferenceTrajectory[];
    };
    expect(regParsed.trajectories.some((t) => t.id === "traj:r5")).toBe(true);
    expect(regParsed.trajectories.some((t) => t.id === "traj:r3")).toBe(false);

    const regImp = await runCli(
      [
        "bundle",
        "import",
        regimeBundlePath,
        "--global",
        "--global-store-dir",
        globalOutDir,
        "--json"
      ],
      { repoRoot: REPO_ROOT, storeDir }
    );
    expect(regImp.exitCode).toBe(0);
    const regImpJson = JSON.parse(regImp.stdout) as {
      targetStoreDir: string;
      importedTrajectories: number;
    };
    expect(regImpJson.targetStoreDir).toBe(resolve(globalOutDir));
    expect(regImpJson.importedTrajectories).toBe(regParsed.trajectories.length);

    // Keep reference to exported functions used directly
    expect(typeof exportTasteBundle).toBe("function");
  });
});
