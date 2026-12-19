import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const PUBLISHABLE_PACKAGES = [
  { name: "@palate/ir", dir: "packages/ir" },
  { name: "@palate/store", dir: "packages/store" },
  { name: "@palate/graph", dir: "packages/graph" },
  { name: "@palate/solver", dir: "packages/solver" },
  { name: "@palate/dissect", dir: "packages/dissect" },
  { name: "@palate/agent", dir: "packages/agent" }
] as const;

export interface TarballAudit {
  packageName: string;
  tarballPath: string;
  version: string;
  fileCount: number;
  ok: boolean;
  errors: string[];
}

export interface PackVerificationReport {
  ok: boolean;
  tarballs: TarballAudit[];
  symlinksIsolated: boolean;
  esmImportsOk: boolean;
  typecheckOk: boolean;
  cliSteps: Array<{ command: string; exitCode: number }>;
  errors: string[];
}

function normalizeTarPath(rel: string): string {
  return `package/${rel.replace(/^\.\//, "")}`;
}

export async function auditTarballManifestAndFiles(
  packageName: string,
  tarballPath: string
): Promise<TarballAudit> {
  const errors: string[] = [];
  const { stdout: listOut } = await execFileAsync("tar", ["-tzf", tarballPath], {
    maxBuffer: 10 * 1024 * 1024
  });
  const entries = listOut
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const entrySet = new Set(entries);

  for (const entry of entries) {
    if (
      /^package\/src\//.test(entry) ||
      /^package\/test\//.test(entry) ||
      /^package\/\.palate\//.test(entry) ||
      /\.test\.[cm]?[jt]sx?$/.test(entry)
    ) {
      errors.push(`Forbidden source/test file included in tarball: ${entry}`);
    }
  }

  const { stdout: pkgRaw } = await execFileAsync("tar", ["-xOf", tarballPath, "package/package.json"], {
    maxBuffer: 2 * 1024 * 1024
  });
  const pkg = JSON.parse(pkgRaw) as {
    name?: string;
    version?: string;
    main?: string;
    types?: string;
    bin?: Record<string, string> | string;
    exports?: Record<string, Record<string, string> | string>;
    dependencies?: Record<string, string>;
  };

  if (pkg.name !== packageName) {
    errors.push(`Expected package name '${packageName}', got '${pkg.name ?? ""}'.`);
  }

  for (const [depName, depRange] of Object.entries(pkg.dependencies ?? {})) {
    if (depRange.startsWith("workspace:")) {
      errors.push(`Unresolved workspace protocol in dependency ${depName}: ${depRange}`);
    }
  }

  const referencedFiles: string[] = [];
  if (pkg.main) referencedFiles.push(pkg.main);
  if (pkg.types) referencedFiles.push(pkg.types);
  if (typeof pkg.bin === "string") {
    referencedFiles.push(pkg.bin);
  } else if (pkg.bin && typeof pkg.bin === "object") {
    referencedFiles.push(...Object.values(pkg.bin));
  }

  if (!pkg.exports || Object.keys(pkg.exports).length === 0) {
    errors.push("Missing exports field in packed package.json.");
  } else {
    for (const [subpath, target] of Object.entries(pkg.exports)) {
      if (typeof target === "string") {
        if (target.includes("./src/")) {
          errors.push(`Export '${subpath}' still references ./src/: ${target}`);
        }
        referencedFiles.push(target);
      } else if (target && typeof target === "object") {
        for (const [cond, val] of Object.entries(target)) {
          if (typeof val !== "string") continue;
          if (val.includes("./src/")) {
            errors.push(`Export '${subpath}.${cond}' still references ./src/: ${val}`);
          }
          referencedFiles.push(val);
        }
      }
    }
  }

  for (const rel of referencedFiles) {
    const tarEntry = normalizeTarPath(rel);
    if (!entrySet.has(tarEntry)) {
      errors.push(`Referenced manifest file missing from tarball: ${tarEntry}`);
    }
  }

  return {
    packageName,
    tarballPath,
    version: pkg.version ?? "unknown",
    fileCount: entries.length,
    ok: errors.length === 0,
    errors
  };
}

export async function runPackVerification(repoRoot: string): Promise<PackVerificationReport> {
  const realRepoRoot = realpathSync(repoRoot);
  const sandbox = mkdtempSync(join(tmpdir(), "palate-pack-verify-"));
  const packDir = join(sandbox, "tarballs");
  const consumerDir = join(sandbox, "consumer-app");
  const fakeHome = join(sandbox, "fake-home");
  const globalStoreDir = join(sandbox, "global-store");
  mkdirSync(packDir, { recursive: true });
  mkdirSync(consumerDir, { recursive: true });
  mkdirSync(fakeHome, { recursive: true });

  const errors: string[] = [];
  const tarballs: TarballAudit[] = [];
  const tarballByPkg = new Map<string, string>();
  const cliSteps: Array<{ command: string; exitCode: number }> = [];
  let symlinksIsolated = false;
  let esmImportsOk = false;
  let typecheckOk = false;

  try {
    // 1. Pack all 6 publishable packages and audit every tarball manifest and file list
    for (const pkg of PUBLISHABLE_PACKAGES) {
      const pkgDir = resolve(repoRoot, pkg.dir);
      const { stdout } = await execFileAsync(
        "pnpm",
        ["pack", "--pack-destination", packDir],
        { cwd: pkgDir, maxBuffer: 10 * 1024 * 1024 }
      );
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const tgzPath = lines.find((l) => l.endsWith(".tgz"));
      if (!tgzPath || !existsSync(tgzPath)) {
        errors.push(`pnpm pack failed to produce a tarball for ${pkg.name}.`);
        continue;
      }
      tarballByPkg.set(pkg.name, tgzPath);
      const audit = await auditTarballManifestAndFiles(pkg.name, tgzPath);
      tarballs.push(audit);
      if (!audit.ok) {
        errors.push(...audit.errors.map((e) => `[${pkg.name}] ${e}`));
      }
    }

    if (tarballByPkg.size !== PUBLISHABLE_PACKAGES.length) {
      return {
        ok: false,
        tarballs,
        symlinksIsolated,
        esmImportsOk,
        typecheckOk,
        cliSteps,
        errors
      };
    }

    // 2. Install packed tarballs into an isolated standalone project with overrides
    const depMap: Record<string, string> = {};
    for (const [name, tgzPath] of tarballByPkg.entries()) {
      depMap[name] = `file:${tgzPath}`;
    }

    writeFileSync(
      join(consumerDir, "package.json"),
      `${JSON.stringify(
        {
          name: "palate-pack-consumer",
          private: true,
          type: "module",
          dependencies: depMap,
          pnpm: {
            overrides: depMap
          }
        },
        null,
        2
      )}\n`,
      "utf8"
    );

    const installEnv: NodeJS.ProcessEnv = { ...process.env };
    delete installEnv.VITEST;
    delete installEnv.VITEST_WORKER_ID;
    delete installEnv.VITEST_POOL_ID;

    await execFileAsync(
      "pnpm",
      ["install", "--prefer-offline", "--ignore-workspace", "--no-frozen-lockfile"],
      { cwd: consumerDir, env: installEnv, timeout: 120_000, maxBuffer: 10 * 1024 * 1024 }
    );

    // 3. Assert zero symlinks back into the monorepo
    symlinksIsolated = true;
    for (const pkg of PUBLISHABLE_PACKAGES) {
      const installedDir = join(consumerDir, "node_modules", ...pkg.name.split("/"));
      if (!existsSync(installedDir)) {
        symlinksIsolated = false;
        errors.push(`Installed package directory missing: ${installedDir}`);
        continue;
      }
      const realInstalled = realpathSync(installedDir);
      if (realInstalled.startsWith(`${realRepoRoot}/`) || realInstalled === realRepoRoot) {
        symlinksIsolated = false;
        errors.push(`Package ${pkg.name} symlinked back into monorepo: ${realInstalled}`);
      }
    }

    // 4. Verify ESM runtime imports across all 7 exported entrypoints
    const consumerEsmPath = join(consumerDir, "verify-esm.mjs");
    writeFileSync(
      consumerEsmPath,
      [
        'import { inferTargetRegimeFromQuery } from "@palate/ir";',
        'import { PalateStore } from "@palate/store";',
        'import { DesignGraph, synthesizeOwnerTasteAxioms } from "@palate/graph";',
        'import { computeApcaLc, createInitialTastePosterior, formatTailwindV4Theme, synthesizeThemeFromPosterior } from "@palate/solver";',
        'import { sanitizeIRForPublicExport } from "@palate/dissect";',
        'import { runPalateDoctor } from "@palate/agent";',
        'import { createPalateMcpServer } from "@palate/agent/mcp";',
        "const regime = inferTargetRegimeFromQuery({ polarity: 'light', densityBand: 'airy', productType: 'editorial_gallery' });",
        "if (regime.polarity !== 'light') throw new Error('Invalid regime classification');",
        "const lc = computeApcaLc('#050505', '#ffffff');",
        "if (!Number.isFinite(lc) || Math.abs(lc) < 90) throw new Error('Invalid APCA Lc');",
        "const theme = synthesizeThemeFromPosterior(createInitialTastePosterior(), { polarity: 'light' });",
        "const tw = formatTailwindV4Theme(theme);",
        "if (!tw.includes('--color-ground:')) throw new Error('Invalid theme synthesis');",
        "if (typeof PalateStore !== 'function') throw new Error('PalateStore missing');",
        "if (typeof DesignGraph !== 'function') throw new Error('DesignGraph missing');",
        "if (typeof synthesizeOwnerTasteAxioms !== 'function') throw new Error('synthesizeOwnerTasteAxioms missing');",
        "if (typeof sanitizeIRForPublicExport !== 'function') throw new Error('sanitizeIRForPublicExport missing');",
        "if (typeof runPalateDoctor !== 'function') throw new Error('runPalateDoctor missing');",
        "if (typeof createPalateMcpServer !== 'function') throw new Error('createPalateMcpServer missing');",
        "console.log('ESM_OK');"
      ].join("\n"),
      "utf8"
    );

    const esmRes = await execFileAsync(process.execPath, [consumerEsmPath], {
      cwd: consumerDir,
      env: installEnv,
      timeout: 20_000
    });
    if (esmRes.stdout.includes("ESM_OK")) {
      esmImportsOk = true;
    } else {
      errors.push(`ESM import smoke check failed: ${esmRes.stderr || esmRes.stdout}`);
    }

    // 5. Verify TypeScript NodeNext declaration resolution against packed .d.ts files
    const consumerTsPath = join(consumerDir, "verify-types.ts");
    const consumerTsConfigPath = join(consumerDir, "tsconfig.json");
    writeFileSync(
      consumerTsPath,
      [
        'import { inferTargetRegimeFromQuery, type DesignIR } from "@palate/ir";',
        'import { PalateStore } from "@palate/store";',
        'import { DesignGraph, synthesizeOwnerTasteAxioms } from "@palate/graph";',
        'import { computeApcaLc, createInitialTastePosterior, synthesizeThemeFromPosterior } from "@palate/solver";',
        'import { sanitizeIRForPublicExport } from "@palate/dissect";',
        'import { runPalateDoctor, compileExportRules, runPalateDiff } from "@palate/agent";',
        'import { createPalateMcpServer } from "@palate/agent/mcp";',
        "export type Check = [typeof inferTargetRegimeFromQuery, typeof computeApcaLc, typeof PalateStore, typeof DesignGraph, typeof synthesizeOwnerTasteAxioms, typeof createInitialTastePosterior, typeof synthesizeThemeFromPosterior, typeof sanitizeIRForPublicExport, typeof runPalateDoctor, typeof compileExportRules, typeof runPalateDiff, typeof createPalateMcpServer, DesignIR];"
      ].join("\n"),
      "utf8"
    );
    writeFileSync(
      consumerTsConfigPath,
      `${JSON.stringify(
        {
          compilerOptions: {
            target: "ES2023",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
            noEmit: true,
            skipLibCheck: true
          },
          include: ["verify-types.ts"]
        },
        null,
        2
      )}\n`,
      "utf8"
    );

    const tscBin = resolve(repoRoot, "node_modules/.bin/tsc");
    await execFileAsync(tscBin, ["-p", consumerTsConfigPath], {
      cwd: consumerDir,
      env: installEnv,
      timeout: 30_000
    });
    typecheckOk = true;

    // 6. Execute the installed `./node_modules/.bin/palate` CLI outside the monorepo
    const palateBin = join(consumerDir, "node_modules/.bin/palate");
    const beforeProse = join(consumerDir, "before.md");
    const afterProse = join(consumerDir, "after.md");
    writeFileSync(beforeProse, "# Release\n\nSeamless magic \u2014 effortlessly shipped.\n", "utf8");
    writeFileSync(afterProse, "# Release\n\nDeterministic checks verify contrast and spacing.\n", "utf8");

    const cliEnv: NodeJS.ProcessEnv = {
      ...installEnv,
      HOME: fakeHome,
      PALATE_GLOBAL_STORE_DIR: globalStoreDir,
      PALATE_MAX_SPEND_USD: "0"
    };

    const commands: Array<{
      label: string;
      args: string[];
      validate: (stdout: string) => boolean;
    }> = [
      {
        label: "palate --help",
        args: ["--help"],
        validate: (out) => out.includes("Palate CLI") && !out.includes("\u2014")
      },
      {
        label: "palate init --skip-agents",
        args: ["init", "--skip-agents", "--home-dir", fakeHome, "--json"],
        validate: () => existsSync(join(consumerDir, ".palate", "store", "palate.db"))
      },
      {
        label: "palate doctor --json",
        args: ["doctor", "--json", "--home-dir", fakeHome, "--skip-local-probe"],
        validate: (out) => {
          const parsed = JSON.parse(out) as { ok?: boolean; workspaceStore?: { integrity?: { ok?: boolean } } };
          return parsed.ok === true && parsed.workspaceStore?.integrity?.ok === true;
        }
      },
      {
        label: "palate tokens --format css",
        args: ["tokens", "--format", "css", "--polarity", "dark"],
        validate: (out) => out.includes("--palate-ground:") && !out.includes("\u2014")
      },
      {
        label: "palate export-rules --format agents-md",
        args: ["export-rules", "--format", "agents-md", "--polarity", "light", "--density-band", "airy"],
        validate: (out) => out.includes("[measured]") && !out.includes("\u2014")
      },
      {
        label: "palate diff",
        args: ["diff", "--before", beforeProse, "--after", afterProse, "--fail-on-regression", "--markdown"],
        validate: (out) => out.includes("no_em_dash") && !out.includes("\u2014")
      }
    ];

    for (const cmd of commands) {
      try {
        const res = await execFileAsync(palateBin, cmd.args, {
          cwd: consumerDir,
          env: cliEnv,
          timeout: 20_000
        });
        cliSteps.push({ command: cmd.label, exitCode: 0 });
        if (!cmd.validate(res.stdout)) {
          errors.push(`CLI output validation failed for '${cmd.label}'.`);
        }
      } catch (err) {
        const e = err as { code?: number; stderr?: string; message?: string };
        cliSteps.push({ command: cmd.label, exitCode: typeof e.code === "number" ? e.code : 1 });
        errors.push(`CLI command '${cmd.label}' failed: ${e.stderr || e.message || String(err)}`);
      }
    }

    return {
      ok: errors.length === 0 && symlinksIsolated && esmImportsOk && typecheckOk,
      tarballs,
      symlinksIsolated,
      esmImportsOk,
      typecheckOk,
      cliSteps,
      errors
    };
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      tarballs,
      symlinksIsolated,
      esmImportsOk,
      typecheckOk,
      cliSteps,
      errors
    };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const repoRoot = resolve(fileURLToPath(import.meta.url), "../..");
  runPackVerification(repoRoot)
    .then((report) => {
      if (!report.ok) {
        console.error("PACK VERIFICATION FAIL:");
        for (const err of report.errors) {
          console.error(`  - ${err}`);
        }
        process.exit(1);
      }
      console.log(
        `PACK VERIFICATION PASS: ${report.tarballs.length} tarballs audited (0 src leaks, 0 workspace:* leaks, 0 monorepo symlinks), 7 ESM entrypoints + NodeNext .d.ts verified, ${report.cliSteps.length}/${report.cliSteps.length} installed CLI commands passed.`
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
