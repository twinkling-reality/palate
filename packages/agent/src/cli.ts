#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { MediumKindSchema, exportToDTCG, type DesignIR } from "@palate/ir";
import { PalateStore, exportDpoPairsJsonl } from "@palate/store";
import { composeIR } from "@palate/solver";
import {
  dissectLiveUrl,
  dissectRepo,
  sanitizeIRForPublicExport,
  scanSessionDirectory,
  watchSessionDirectory
} from "@palate/dissect";
import { loadPalateWorkspace, resolveRepoRoot } from "./workspace.js";
import { compileDesignBrief } from "./brief.js";
import { isModelProviderPresetId, resolveConfiguredModelWorker } from "./critic.js";
import { prepareDistillationBundle } from "./distill.js";
import {
  formatCausalReplayMarkdown,
  loadBenchmarkTrajectories,
  runCausalReplayEval
} from "./eval.js";
import { verifyTarget } from "./verify.js";
import { dissectUrlWithVlm } from "./vlmDissect.js";
import { startPalateMcpStdio } from "./mcp.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  repoRoot?: string;
  storeDir?: string;
}

function getFlag(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function hasFlag(args: readonly string[], flag: string): boolean {
  return args.includes(flag);
}

const HELP_TEXT = [
  "Palate CLI",
  "",
  "Commands:",
  "  palate brief --task <text> [--platform web] [--surface <name>] [--polarity light|dark]",
  "  palate verify --url <http://...> [--platform web] [--surface <name>]",
  "  palate dissect url <https://...> [--name <name>] [--with-vlm] [--preset <preset>] [--save]",
  "  palate dissect repo <dir> [--name <name>] [--save]",
  "  palate compose --name <name> --visual <srcId> --typography <srcId> --layout <srcId> --components <srcId> --motion <srcId> --voice <srcId>",
  "  palate export-dtcg <sourceId>",
  "  palate export-dpo [--out <path>]",
  "  palate watch --dir <sessionDir> [--once] [--interval-ms <ms>] [--git-dir <repoDir>]",
  "  palate eval [--input <file.json|jsonl>] [--top-k <n>] [--out <path>] [--markdown]",
  "  palate distill prepare --out-dir <dir> [--val-ratio 0.15] [--base-model <id>] [--enrich] [--preset <preset>]",
  "  palate mcp"
].join("\n");

export async function runCli(argv: readonly string[], options: CliOptions = {}): Promise<CliResult> {
  const [cmd, sub, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    return { exitCode: 0, stdout: `${HELP_TEXT}\n`, stderr: "" };
  }

  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const storeDir = options.storeDir;

  if (cmd === "mcp") {
    await startPalateMcpStdio({ repoRoot, storeDir });
    return { exitCode: 0, stdout: "", stderr: "" };
  }

  const ws = loadPalateWorkspace({ repoRoot, storeDir });

  if (cmd === "brief") {
    const task = getFlag(argv, "--task") ?? sub ?? "Build interface aligned with active taste";
    const polarityRaw = getFlag(argv, "--polarity");
    const polarity =
      polarityRaw === "light" || polarityRaw === "dark" || polarityRaw === "adaptive"
        ? polarityRaw
        : undefined;
    const mediumRaw = getFlag(argv, "--medium");
    const mediumParsed = mediumRaw ? MediumKindSchema.safeParse(mediumRaw) : null;
    const brief = compileDesignBrief(
      {
        task,
        platform: getFlag(argv, "--platform"),
        surface: getFlag(argv, "--surface"),
        productType: getFlag(argv, "--product-type"),
        medium: mediumParsed?.success ? mediumParsed.data : undefined,
        polarity,
        preferredSourceId: getFlag(argv, "--source")
      },
      ws
    );
    return { exitCode: 0, stdout: `${brief.markdown}\n`, stderr: "" };
  }

  if (cmd === "verify") {
    const url = getFlag(argv, "--url") ?? (sub && !sub.startsWith("--") ? sub : undefined);
    if (!url) {
      return { exitCode: 1, stdout: "", stderr: "Missing --url <http://...> for palate verify.\n" };
    }
    const report = await verifyTarget(
      {
        url,
        platform: getFlag(argv, "--platform"),
        surface: getFlag(argv, "--surface")
      },
      ws
    );
    return {
      exitCode: report.passed ? 0 : 1,
      stdout: `${JSON.stringify(
        {
          passed: report.passed,
          summary: report.summary,
          checkResults: report.checkResults,
          staticIssues: report.staticIssues
        },
        null,
        2
      )}\n`,
      stderr: ""
    };
  }

  if (cmd === "dissect") {
    const target = rest[0];
    if (sub === "url" && target) {
      const withVlm = hasFlag(argv, "--with-vlm");
      const presetRaw = getFlag(argv, "--preset");
      const preset = presetRaw && isModelProviderPresetId(presetRaw) ? presetRaw : undefined;
      const ir = withVlm
        ? (await dissectUrlWithVlm(target, { name: getFlag(argv, "--name"), preset })).ir
        : sanitizeIRForPublicExport(
            await dissectLiveUrl(target, { name: getFlag(argv, "--name") })
          );
      if (hasFlag(argv, "--save")) {
        const store = new PalateStore(ws.storeDir);
        try {
          store.recordSource(ir, "owner");
        } finally {
          store.close();
        }
      }
      return { exitCode: 0, stdout: `${JSON.stringify(ir, null, 2)}\n`, stderr: "" };
    }
    if (sub === "repo" && target) {
      const name = getFlag(argv, "--name") ?? "Dissected Repository";
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const ir = sanitizeIRForPublicExport(dissectRepo(target, { slug, name }));
      if (hasFlag(argv, "--save")) {
        const store = new PalateStore(ws.storeDir);
        try {
          store.recordSource(ir, "owner");
        } finally {
          store.close();
        }
      }
      return { exitCode: 0, stdout: `${JSON.stringify(ir, null, 2)}\n`, stderr: "" };
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: "Usage: palate dissect url <https://...> | palate dissect repo <dir>\n"
    };
  }

  if (cmd === "compose") {
    const name = getFlag(argv, "--name") ?? "Composed System";
    const id = getFlag(argv, "--id") ?? `ir:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    const visual = getFlag(argv, "--visual");
    const typography = getFlag(argv, "--typography") ?? visual;
    const layout = getFlag(argv, "--layout") ?? visual;
    const components = getFlag(argv, "--components") ?? visual;
    const motion = getFlag(argv, "--motion") ?? visual;
    const voice = getFlag(argv, "--voice") ?? visual;

    if (!visual || !typography || !layout || !components || !motion || !voice) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Missing required --visual <srcId> for palate compose.\n"
      };
    }

    const sourceMap = new Map<string, DesignIR>(ws.sources.map((s) => [s.source.id, s]));
    const report = composeIR(
      {
        id,
        name,
        picks: { visual, typography, layout, components, motion, voice }
      },
      sourceMap,
      { mode: "reconcile" }
    );
    return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: "" };
  }

  if (cmd === "export-dtcg") {
    const sourceId = sub;
    const ir = ws.sources.find((s) => s.source.id === sourceId || s.id === sourceId);
    if (!ir) {
      return { exitCode: 1, stdout: "", stderr: `Source '${sourceId ?? ""}' not found.\n` };
    }
    return { exitCode: 0, stdout: `${JSON.stringify(exportToDTCG(ir), null, 2)}\n`, stderr: "" };
  }

  if (cmd === "export-dpo") {
    const jsonl = exportDpoPairsJsonl(ws.trajectories);
    const outPath = getFlag(argv, "--out");
    if (outPath) {
      writeFileSync(outPath, jsonl, "utf8");
      return { exitCode: 0, stdout: `Wrote DPO pairs to ${outPath}\n`, stderr: "" };
    }
    return { exitCode: 0, stdout: jsonl, stderr: "" };
  }

  if (cmd === "watch") {
    const sessionDir = getFlag(argv, "--dir") ?? (sub && !sub.startsWith("--") ? sub : undefined);
    if (!sessionDir) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Missing --dir <sessionDir> for palate watch.\n"
      };
    }
    const gitRepoDir = getFlag(argv, "--git-dir");
    const platform = getFlag(argv, "--platform") ?? "web";
    const intervalRaw = getFlag(argv, "--interval-ms");
    const pollIntervalMs = intervalRaw ? Number(intervalRaw) : 2000;

    if (hasFlag(argv, "--once")) {
      const summary = scanSessionDirectory({
        sessionDir,
        storeDir: ws.storeDir,
        platform,
        attachGitDiff: Boolean(gitRepoDir),
        gitRepoDir
      });
      return { exitCode: 0, stdout: `${JSON.stringify(summary, null, 2)}\n`, stderr: "" };
    }

    await new Promise<void>((resolve) => {
      const handle = watchSessionDirectory({
        sessionDir,
        storeDir: ws.storeDir,
        platform,
        attachGitDiff: Boolean(gitRepoDir),
        gitRepoDir,
        pollIntervalMs: Number.isFinite(pollIntervalMs) ? pollIntervalMs : 2000,
        onScan: (res) => {
          if (res.trajectoriesRecorded > 0) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
          }
        }
      });
      const stop = () => {
        handle.close();
        resolve();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
    return { exitCode: 0, stdout: "", stderr: "" };
  }

  if (cmd === "eval") {
    const inputPath = getFlag(argv, "--input");
    const topKRaw = getFlag(argv, "--top-k");
    const topK = topKRaw ? Math.max(1, Number(topKRaw)) : 5;
    const trajectories = inputPath ? loadBenchmarkTrajectories(inputPath) : ws.trajectories;
    const report = await runCausalReplayEval(trajectories, {
      topK: Number.isFinite(topK) ? topK : 5
    });
    const outPath = getFlag(argv, "--out");
    if (outPath) {
      writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    }
    if (hasFlag(argv, "--markdown")) {
      return { exitCode: 0, stdout: `${formatCausalReplayMarkdown(report)}\n`, stderr: "" };
    }
    return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: "" };
  }

  if (cmd === "distill") {
    if (sub !== "prepare") {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Usage: palate distill prepare --out-dir <dir> [--val-ratio 0.15] [--base-model <id>] [--enrich]\n"
      };
    }
    const outDir = getFlag(argv, "--out-dir");
    if (!outDir) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Missing --out-dir <dir> for palate distill prepare.\n"
      };
    }
    const valRatioRaw = getFlag(argv, "--val-ratio");
    const valRatio = valRatioRaw ? Number(valRatioRaw) : 0.15;
    const baseModel = getFlag(argv, "--base-model");
    const enrich = hasFlag(argv, "--enrich");
    const presetRaw = getFlag(argv, "--preset");
    const preset = presetRaw && isModelProviderPresetId(presetRaw) ? presetRaw : undefined;
    const teacherWorker = enrich ? resolveConfiguredModelWorker({ preset }) : null;

    const bundle = await prepareDistillationBundle(ws.trajectories, {
      outDir,
      valRatio: Number.isFinite(valRatio) ? valRatio : 0.15,
      baseModel,
      teacherWorker
    });
    return {
      exitCode: 0,
      stdout: `${JSON.stringify({ outDir: bundle.outDir, files: bundle.files, health: bundle.health }, null, 2)}\n`,
      stderr: ""
    };
  }

  return { exitCode: 1, stdout: "", stderr: `Unknown command '${cmd}'.\n\n${HELP_TEXT}\n` };
}

const isDirectEntry =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  runCli(process.argv.slice(2))
    .then((res) => {
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
      if (res.exitCode !== 0) process.exit(res.exitCode);
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
