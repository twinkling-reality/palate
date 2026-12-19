import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface StandaloneStepResult {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface StandaloneSmokeReport {
  ok: boolean;
  cliPath: string;
  steps: StandaloneStepResult[];
  failedStep?: string;
}

export async function runStandaloneCliVerification(
  repoRoot: string
): Promise<StandaloneSmokeReport> {
  const cliPath = resolve(repoRoot, "packages/agent/dist/cli.js");
  if (!existsSync(cliPath)) {
    throw new Error(`Built CLI binary not found at ${cliPath}. Run \`pnpm build\` first.`);
  }

  const sandbox = mkdtempSync(join(tmpdir(), "palate-standalone-"));
  const outsideWorkspace = join(sandbox, "outside-app");
  const fakeHome = join(sandbox, "fake-home");
  const globalStoreDir = join(sandbox, "global-store");
  const bundleOut = join(sandbox, "exported-taste.bundle.json");

  mkdirSync(outsideWorkspace, { recursive: true });
  mkdirSync(fakeHome, { recursive: true });
  writeFileSync(join(outsideWorkspace, ".gitignore"), "node_modules/\n", "utf8");
  writeFileSync(
    join(outsideWorkspace, "styles.css"),
    ":root { --bg: #ffffff; --ink: #050505; }\nbody { background: var(--bg); color: var(--ink); }\n",
    "utf8"
  );
  const beforeProse = join(outsideWorkspace, "before.md");
  const afterProse = join(outsideWorkspace, "after.md");
  writeFileSync(
    beforeProse,
    "# Notes\n\nWe are delighted to seamlessly ship \u2014 fast.\n",
    "utf8"
  );
  writeFileSync(
    afterProse,
    "# Notes\n\nChecks run offline and verify contrast.\n",
    "utf8"
  );

  // Strip VITEST so the child behaves identically to a real standalone user CLI process
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  delete cleanEnv.VITEST;
  delete cleanEnv.VITEST_WORKER_ID;
  delete cleanEnv.VITEST_POOL_ID;
  cleanEnv.HOME = fakeHome;
  cleanEnv.PALATE_GLOBAL_STORE_DIR = globalStoreDir;
  cleanEnv.PALATE_MAX_SPEND_USD = "0";

  const steps: StandaloneStepResult[] = [];

  const runStep = async (label: string, args: string[]): Promise<StandaloneStepResult> => {
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [cliPath, ...args], {
        cwd: outsideWorkspace,
        env: cleanEnv,
        timeout: 20_000
      });
      const rec: StandaloneStepResult = {
        command: label,
        exitCode: 0,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? "")
      };
      steps.push(rec);
      return rec;
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
      const rec: StandaloneStepResult = {
        command: label,
        exitCode: typeof e.code === "number" ? e.code : 1,
        stdout: String(e.stdout ?? ""),
        stderr: String(e.stderr ?? e.message ?? "")
      };
      steps.push(rec);
      return rec;
    }
  };

  try {
    const checks: Array<{
      label: string;
      args: string[];
      validate: (r: StandaloneStepResult) => boolean;
    }> = [
      {
        label: "palate --help",
        args: ["--help"],
        validate: (r) =>
          r.exitCode === 0 &&
          r.stdout.includes("Palate CLI") &&
          r.stdout.includes("palate doctor") &&
          r.stdout.includes("palate tokens") &&
          r.stdout.includes("palate diff") &&
          r.stdout.includes("palate export-rules") &&
          !r.stdout.includes("\u2014")
      },
      {
        label: "palate init --global",
        args: ["init", "--global", "--skip-agents", "--home-dir", fakeHome, "--json"],
        validate: (r) =>
          r.exitCode === 0 && existsSync(join(globalStoreDir, "palate.db"))
      },
      {
        label: "palate init --skip-agents",
        args: ["init", "--skip-agents", "--home-dir", fakeHome, "--json"],
        validate: (r) =>
          r.exitCode === 0 && existsSync(join(outsideWorkspace, ".palate", "store", "palate.db"))
      },
      {
        label: "palate record --global",
        args: [
          "record",
          "--global",
          "--owner-words",
          "Keep docked sheets flat with 1px hairlines and zero em dashes.",
          "--before",
          "Sheet used drop shadow and em dashes.",
          "--after",
          "Sheet used matte paper fill, 1px hairline, and clean commas.",
          "--polarity",
          "light",
          "--density-band",
          "airy",
          "--json"
        ],
        validate: (r) => {
          if (r.exitCode !== 0) return false;
          const json = JSON.parse(r.stdout) as { originLayer?: string; trajectoryId?: string };
          return json.originLayer === "global" && Boolean(json.trajectoryId?.startsWith("traj:"));
        }
      },
      {
        label: "palate doctor --json",
        args: ["doctor", "--json", "--home-dir", fakeHome, "--skip-local-probe"],
        validate: (r) => {
          if (r.exitCode !== 0) return false;
          const json = JSON.parse(r.stdout) as {
            ok: boolean;
            workspaceStore: { exists: boolean; integrity: { ok: boolean } };
            globalStore: { exists: boolean; integrity: { ok: boolean } };
          };
          return (
            json.ok &&
            json.workspaceStore.exists &&
            json.workspaceStore.integrity.ok &&
            json.globalStore.exists &&
            json.globalStore.integrity.ok
          );
        }
      },
      {
        label: "palate export-rules --format agents-md",
        args: [
          "export-rules",
          "--format",
          "agents-md",
          "--polarity",
          "light",
          "--density-band",
          "airy"
        ],
        validate: (r) =>
          r.exitCode === 0 &&
          r.stdout.includes("[measured]") &&
          r.stdout.includes("[inferred]") &&
          !r.stdout.includes("\u2014")
      },
      {
        label: "palate bundle export",
        args: ["bundle", "export", "--out", bundleOut, "--json"],
        validate: (r) => {
          if (r.exitCode !== 0 || !existsSync(bundleOut)) return false;
          const json = JSON.parse(readFileSync(bundleOut, "utf8")) as {
            schemaVersion?: string;
            sha256Digest?: string;
            trajectories?: unknown[];
          };
          return (
            json.schemaVersion === "palate.bundle/v1" &&
            typeof json.sha256Digest === "string" &&
            json.sha256Digest.length === 64 &&
            Array.isArray(json.trajectories) &&
            json.trajectories.length >= 1
          );
        }
      },
      {
        label: "palate tokens --format css",
        args: ["tokens", "--format", "css", "--polarity", "light", "--accent", "#386a34"],
        validate: (r) =>
          r.exitCode === 0 &&
          r.stdout.includes("--palate-ground:") &&
          r.stdout.includes("@media (prefers-reduced-motion: reduce)") &&
          !r.stdout.includes("\u2014")
      },
      {
        label: "palate diff",
        args: ["diff", "--before", beforeProse, "--after", afterProse, "--fail-on-regression", "--markdown"],
        validate: (r) =>
          r.exitCode === 0 &&
          r.stdout.includes("# Palate Perceptual Diff") &&
          r.stdout.includes("no_em_dash") &&
          !r.stdout.includes("\u2014")
      },
      {
        label: "palate bookmarklet",
        args: ["bookmarklet"],
        validate: (r) =>
          r.exitCode === 0 &&
          r.stdout.startsWith("javascript:") &&
          r.stdout.includes("?dissect=") &&
          !r.stdout.includes("\u2014")
      }
    ];

    for (const check of checks) {
      const res = await runStep(check.label, check.args);
      if (!check.validate(res)) {
        return {
          ok: false,
          cliPath,
          steps,
          failedStep: check.label
        };
      }
    }

    return {
      ok: true,
      cliPath,
      steps
    };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const repoRoot = resolve(fileURLToPath(import.meta.url), "../..");
  runStandaloneCliVerification(repoRoot)
    .then((report) => {
      if (!report.ok) {
        const failed = report.steps.find((s) => s.command === report.failedStep);
        console.error(`STANDALONE CLI FAIL at '${report.failedStep}': ${failed?.stderr || failed?.stdout}`);
        process.exit(1);
      }
      console.log(
        `STANDALONE CLI PASS: ${report.steps.length}/${report.steps.length} commands verified outside repo (${report.steps.map((s) => s.command).join(", ")}).`
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
