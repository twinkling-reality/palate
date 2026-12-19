#!/usr/bin/env node
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  MediumKindSchema,
  exportToDTCG,
  parsePreferenceTrajectory,
  type DesignIR
} from "@palate/ir";
import { PalateStore, exportDpoPairsJsonl, resolveGlobalStoreDir } from "@palate/store";
import { DEFAULT_MEDIUM_REGISTRY, composeIR, evaluateRenderCheck } from "@palate/solver";
import {
  dissectLiveUrl,
  dissectLocalFile,
  dissectRepo,
  redactText,
  sanitizeIRForPublicExport,
  scanSessionDirectory,
  watchSessionDirectory
} from "@palate/dissect";
import { loadPalateWorkspace, resolveRepoRoot } from "./workspace.js";
import { compileDesignBrief } from "./brief.js";
import { isModelProviderPresetId, resolveConfiguredModelWorker } from "./critic.js";
import { resolveTier3TeacherWorker, runSmartTasteReview } from "./router.js";
import { prepareDistillationBundle } from "./distill.js";
import { runDistillTrain, type DistillTrainBackend } from "./train.js";
import {
  evaluateTasteBenchGates,
  formatCausalReplayMarkdown,
  formatTasteBenchMarkdown,
  loadBenchmarkTrajectories,
  runCausalReplayEval,
  runTasteBenchAblation
} from "./eval.js";
import { verifyTarget } from "./verify.js";
import { runPalateFix } from "./fix.js";
import { dissectUrlWithVlm } from "./vlmDissect.js";
import { discoverSessionDirectories, runPalateInit } from "./init.js";
import { formatPalateDoctorReport, runPalateDoctor } from "./doctor.js";
import { exportTasteBundle, importTasteBundle } from "./bundle.js";
import { compileExportRules, type ExportRulesFormat } from "./exportRules.js";
import { exportSynthesizedTokens, type ExportTokensFormat } from "./tokens.js";
import { formatPalateDiffMarkdown, runPalateDiff } from "./diff.js";
import {
  handlePostEditHook,
  handlePreEditHook,
  handlePromptHook,
  parseHookPayloadSafe
} from "./hooks.js";
import {
  getDaemonStatus,
  installDaemon,
  readDaemonLogs,
  stopDaemon,
  type DaemonPlatform
} from "./daemon.js";
import { startPalateMcpStdio } from "./mcp.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  repoRoot?: string;
  storeDir?: string;
  stdinText?: string;
}

function getFlag(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function hasFlag(args: readonly string[], flag: string): boolean {
  return args.includes(flag);
}

function getMultiFlag(args: readonly string[], flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== flag) continue;
    for (let j = i + 1; j < args.length; j++) {
      const val = args[j]!;
      if (val.startsWith("--")) break;
      out.push(val);
    }
  }
  return out;
}

const HELP_TEXT = [
  "Palate CLI",
  "",
  "Commands:",
  "  palate init [--global] [--dry-run] [--skip-agents] [--home-dir <dir>]",
  "  palate doctor [--json] [--home-dir <dir>] [--global-store-dir <dir>] [--skip-local-probe]",
  "  palate record --owner-words <text> --before <text> --after <text> [--global] [--platform web] [--surface <name>] [--polarity <p>] [--density-band <d>] [--scope-level surface|platform|product|global]",
  "  palate daemon install|status|logs|stop [--dry-run] [--interval 15] [--lines 50] [--platform darwin|linux]",
  "  palate hook pre-edit|post-edit|prompt [--payload <json>] [--dev-url <url>] [--json]",
  "  palate brief --task <text> [--platform web] [--surface <name>] [--polarity light|dark] [--density-band airy|balanced|dense] [--include-cross-regime]",
  "  palate verify --url <http://...> [--platform web] [--surface <name>]",
  "  palate diff --before <url|file> --after <url|file> [--fail-on-regression] [--record --owner-words <text>] [--global] [--platform web] [--surface <name>] [--json] [--markdown]",
  "  palate fix [--url <http://...>] --files <paths...> [--dry-run] [--apply] [--record] [--max-iterations 2]",
  "  palate review --url <http://...> [--brief <text>] [--platform web] [--surface <name>]",
  "  palate dissect url <https://...> [--name <name>] [--with-vlm] [--preset <preset>] [--save]",
  "  palate dissect repo <dir> [--name <name>] [--save]",
  "  palate dissect file <path> [--medium prose_doc|timeline_cut|audio_mix]",
  "  palate compose --name <name> --visual <srcId> --typography <srcId> --layout <srcId> --components <srcId> --motion <srcId> --voice <srcId>",
  "  palate export-dtcg <sourceId>",
  "  palate export-dpo [--out <path>]",
  "  palate export-rules --format agents-md|cursor-mdc|claude-md|markdown [--regime <key>] [--polarity light|dark] [--density-band airy|dense] [--out <path>]",
  "  palate tokens [--format css|tailwind-v4|dtcg|json] [--polarity light|dark] [--source <srcId>] [--accent <#hex>] [--name <name>] [--out <path>]",
  "  palate bundle export --out <file.json> [--regime <key>] [--include-posterior] [--json]",
  "  palate bundle import <file.json> [--global] [--dry-run] [--json]",
  "  palate watch [--dir <sessionDir>] [--once] [--interval <sec>] [--interval-ms <ms>] [--git-dir <repoDir>]",
  "  palate eval [--bench] [--assert-gates] [--input <file.json|jsonl>] [--top-k <n>] [--out <path>] [--markdown]",
  "  palate distill prepare --out-dir <dir> [--val-ratio 0.15] [--base-model <id>] [--enrich] [--preset <preset>]",
  "  palate distill train --backend local-mlx|nebius-script --bundle-dir <dir> [--out-dir <dir>] [--dry-run] [--run]",
  "  palate bookmarklet [--port 4173] [--host localhost]",
  "  palate mcp"
].join("\n");

export async function runCli(argv: readonly string[], options: CliOptions = {}): Promise<CliResult> {
  const [cmd, sub, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    return { exitCode: 0, stdout: `${HELP_TEXT}\n`, stderr: "" };
  }

  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const storeDir = getFlag(argv, "--store-dir") ?? options.storeDir;
  const globalStoreDir = getFlag(argv, "--global-store-dir");
  const homeDirFlag = getFlag(argv, "--home-dir");

  if (cmd === "init") {
    const result = runPalateInit({
      repoRoot,
      storeDir,
      globalStoreDir,
      homeDir: homeDirFlag,
      global: hasFlag(argv, "--global"),
      dryRun: hasFlag(argv, "--dry-run"),
      skipAgents: hasFlag(argv, "--skip-agents"),
      platform: getFlag(argv, "--platform")
    });
    if (hasFlag(argv, "--json")) {
      return { exitCode: 0, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: "" };
    }
    return { exitCode: 0, stdout: `${result.summary}\n`, stderr: "" };
  }

  if (cmd === "doctor") {
    const report = await runPalateDoctor({
      repoRoot,
      storeDir,
      globalStoreDir,
      homeDir: homeDirFlag,
      skipLocalProbe: hasFlag(argv, "--skip-local-probe")
    });
    const exitCode = report.ok ? 0 : 1;
    if (hasFlag(argv, "--json")) {
      return { exitCode, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: "" };
    }
    return { exitCode, stdout: `${formatPalateDoctorReport(report)}\n`, stderr: "" };
  }

  if (cmd === "record") {
    const ownerWords = getFlag(argv, "--owner-words");
    const beforeSummary = getFlag(argv, "--before");
    const afterSummary = getFlag(argv, "--after");
    if (!ownerWords || !beforeSummary || !afterSummary) {
      return {
        exitCode: 1,
        stdout: "",
        stderr:
          "Usage: palate record --owner-words <text> --before <text> --after <text> [--global] [--platform web] [--surface primary]\n"
      };
    }

    const isGlobal = hasFlag(argv, "--global");
    const targetStoreDir = isGlobal
      ? resolveGlobalStoreDir({
          globalStoreDir: globalStoreDir ?? storeDir,
          homeDir: homeDirFlag
        })
      : storeDir ?? loadPalateWorkspace({ repoRoot, includeFixtures: false, includeLocalStore: false }).storeDir;

    const now = new Date().toISOString();
    const hash = createHash("sha256")
      .update(`${now}|${ownerWords}|${beforeSummary}|${afterSummary}`)
      .digest("hex")
      .slice(0, 12);
    const trajId = `traj:${hash}`;
    const platform = getFlag(argv, "--platform") ?? "web";
    const surface = getFlag(argv, "--surface") ?? "primary";
    const productType = getFlag(argv, "--product-type") ?? "web_app";
    const formFactor = getFlag(argv, "--form-factor") ?? "laptop";
    const occasion = getFlag(argv, "--occasion") ?? "editing";
    const polarity = getFlag(argv, "--polarity");
    const densityBand = getFlag(argv, "--density-band");
    const mediumRaw = getFlag(argv, "--medium");
    const mediumParsed = mediumRaw ? MediumKindSchema.safeParse(mediumRaw) : null;
    const scopeRaw = getFlag(argv, "--scope-level");
    const scopeLevel: "surface" | "platform" | "product" | "global" =
      scopeRaw === "surface" ||
      scopeRaw === "platform" ||
      scopeRaw === "product" ||
      scopeRaw === "global"
        ? scopeRaw
        : isGlobal
          ? "global"
          : "surface";

    const ontologyRaw = getFlag(argv, "--ontology");
    const ontologyTags = ontologyRaw
      ? ontologyRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const craftRaw = getFlag(argv, "--craft");
    const craftConceptIds = craftRaw
      ? craftRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const supersedesId = getFlag(argv, "--supersedes");

    const traj = parsePreferenceTrajectory({
      schemaVersion: "palate.trajectory/v1",
      id: trajId,
      recordedAt: now,
      source: {
        kind: "owner_correction",
        sessionRef: isGlobal ? "cli:global" : "cli:workspace",
        confidence: 1
      },
      context: {
        productType,
        platform,
        surface,
        formFactor,
        occasion,
        medium: mediumParsed?.success ? mediumParsed.data : "web_dom",
        ...(polarity ? { polarity } : {}),
        ...(densityBand ? { densityBand } : {})
      },
      beforeRejected: null,
      afterKept: null,
      beforeSummary: redactText(beforeSummary),
      afterSummary: redactText(afterSummary),
      diff: null,
      ownerWords: redactText(ownerWords),
      scope: {
        level: scopeLevel,
        platform,
        surface,
        productType
      },
      ontologyTags,
      craftConceptIds,
      standing: "active",
      supersededBy: null,
      originLayer: isGlobal ? "global" : "workspace",
      synthesizedChecks: []
    });

    const store = new PalateStore(targetStoreDir);
    try {
      store.recordTrajectory(traj, "owner", supersedesId ? { supersedesId } : undefined);
    } finally {
      store.close();
    }

    const outPayload = {
      trajectoryId: traj.id,
      originLayer: isGlobal ? "global" : "workspace",
      storeDir: targetStoreDir,
      scopeLevel,
      supersededId: supersedesId ?? null
    };
    if (hasFlag(argv, "--json")) {
      return { exitCode: 0, stdout: `${JSON.stringify(outPayload, null, 2)}\n`, stderr: "" };
    }
    return {
      exitCode: 0,
      stdout: `Recorded ${traj.id} in ${outPayload.originLayer} store (${targetStoreDir}).\n`,
      stderr: ""
    };
  }

  if (cmd === "daemon") {
    const platformFlag = getFlag(argv, "--platform");
    const daemonPlatform: DaemonPlatform | undefined =
      platformFlag === "darwin" || platformFlag === "linux" ? platformFlag : undefined;
    const homeDir = getFlag(argv, "--home-dir");
    const dryRun = hasFlag(argv, "--dry-run");
    const skipServiceControl = hasFlag(argv, "--skip-service-control");

    if (sub === "install") {
      const intervalRaw = getFlag(argv, "--interval");
      const intervalSeconds = intervalRaw ? Number(intervalRaw) : 15;
      const res = installDaemon({
        repoRoot,
        storeDir,
        homeDir,
        platform: daemonPlatform,
        intervalSeconds: Number.isFinite(intervalSeconds) ? intervalSeconds : 15,
        dryRun,
        skipServiceControl
      });
      return { exitCode: 0, stdout: `${JSON.stringify(res, null, 2)}\n`, stderr: "" };
    }
    if (sub === "status") {
      const res = getDaemonStatus({
        repoRoot,
        storeDir,
        homeDir,
        platform: daemonPlatform,
        skipServiceControl
      });
      return { exitCode: 0, stdout: `${JSON.stringify(res, null, 2)}\n`, stderr: "" };
    }
    if (sub === "logs") {
      const linesRaw = getFlag(argv, "--lines");
      const lines = linesRaw ? Number(linesRaw) : 50;
      const resolvedStoreDir = storeDir ?? loadPalateWorkspace({ repoRoot }).storeDir;
      return {
        exitCode: 0,
        stdout: readDaemonLogs(resolvedStoreDir, Number.isFinite(lines) ? lines : 50),
        stderr: ""
      };
    }
    if (sub === "stop") {
      const res = stopDaemon({
        repoRoot,
        storeDir,
        homeDir,
        platform: daemonPlatform,
        dryRun,
        skipServiceControl
      });
      return { exitCode: 0, stdout: `${JSON.stringify(res, null, 2)}\n`, stderr: "" };
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: "Usage: palate daemon install|status|logs|stop [--dry-run] [--interval 15]\n"
    };
  }

  if (cmd === "hook") {
    const rawPayload = getFlag(argv, "--payload") ?? options.stdinText ?? rest[0];
    const payload = parseHookPayloadSafe(rawPayload);
    const devUrl = getFlag(argv, "--dev-url");
    const hookOpts = { repoRoot, storeDir, devUrl };

    if (sub === "pre-edit") {
      const res = await handlePreEditHook(payload, hookOpts);
      return { exitCode: 0, stdout: `${JSON.stringify(res)}\n`, stderr: "" };
    }
    if (sub === "post-edit") {
      const res = await handlePostEditHook(payload, hookOpts);
      return { exitCode: 0, stdout: `${JSON.stringify(res)}\n`, stderr: "" };
    }
    if (sub === "prompt") {
      const res = await handlePromptHook(payload, hookOpts);
      const out = hasFlag(argv, "--json") ? `${JSON.stringify(res, null, 2)}\n` : `${res.briefText}\n`;
      return { exitCode: 0, stdout: out, stderr: "" };
    }
    return {
      exitCode: 0,
      stdout: "",
      stderr: ""
    };
  }

  if (cmd === "bookmarklet") {
    const portRaw = getFlag(argv, "--port");
    const port = portRaw && /^\d+$/.test(portRaw) ? Number(portRaw) : 4173;
    const host = getFlag(argv, "--host") ?? "localhost";
    const baseUrl = `http://${host}:${port}/?dissect=`;
    const bookmarklet = `javascript:(function(){window.open('${baseUrl}'+encodeURIComponent(location.href),'_blank','noopener');})();`;
    if (hasFlag(argv, "--json")) {
      return {
        exitCode: 0,
        stdout: `${JSON.stringify({ host, port, baseUrl, bookmarklet }, null, 2)}\n`,
        stderr: ""
      };
    }
    return {
      exitCode: 0,
      stdout: `${bookmarklet}\n`,
      stderr: ""
    };
  }

  if (cmd === "mcp") {
    await startPalateMcpStdio({ repoRoot, storeDir });
    return { exitCode: 0, stdout: "", stderr: "" };
  }

  const ws = loadPalateWorkspace({
    repoRoot,
    storeDir,
    globalStoreDir,
    homeDir: homeDirFlag
  });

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
        occasion: getFlag(argv, "--occasion"),
        densityBand: getFlag(argv, "--density-band"),
        includeCrossRegime: hasFlag(argv, "--include-cross-regime"),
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

  if (cmd === "fix") {
    const url = getFlag(argv, "--url");
    const files = getMultiFlag(argv, "--files");
    if (files.length === 0) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Usage: palate fix [--url <http://...>] --files <paths...> [--dry-run] [--apply] [--record]\n"
      };
    }
    const apply = hasFlag(argv, "--apply") && !hasFlag(argv, "--dry-run");
    const record = hasFlag(argv, "--record");
    const maxIterRaw = getFlag(argv, "--max-iterations");
    const maxIterations = maxIterRaw ? Number(maxIterRaw) : 2;
    const report = await runPalateFix(
      {
        url,
        files,
        apply,
        record,
        maxIterations: Number.isFinite(maxIterations) ? maxIterations : 2,
        platform: getFlag(argv, "--platform"),
        surface: getFlag(argv, "--surface")
      },
      ws
    );
    if (hasFlag(argv, "--json")) {
      return {
        exitCode: report.dryRun || report.afterPassed ? 0 : 1,
        stdout: `${JSON.stringify(report, null, 2)}\n`,
        stderr: ""
      };
    }
    const diffText = report.patches.map((p) => p.unifiedDiff).filter(Boolean).join("\n");
    return {
      exitCode: report.dryRun || report.afterPassed ? 0 : 1,
      stdout: `${report.summary}\n${diffText ? `\n${diffText}` : ""}`,
      stderr: ""
    };
  }

  if (cmd === "review") {
    const url = getFlag(argv, "--url") ?? (sub && !sub.startsWith("--") ? sub : undefined);
    if (!url) {
      return { exitCode: 1, stdout: "", stderr: "Missing --url <http://...> for palate review.\n" };
    }
    const briefSummary =
      getFlag(argv, "--brief") ??
      compileDesignBrief(
        {
          task: getFlag(argv, "--task") ?? "Review live render against personal taste",
          platform: getFlag(argv, "--platform"),
          surface: getFlag(argv, "--surface")
        },
        ws
      ).markdown;
    const report = await runSmartTasteReview(
      {
        verify: {
          url,
          platform: getFlag(argv, "--platform"),
          surface: getFlag(argv, "--surface")
        },
        briefSummary
      },
      ws
    );
    return {
      exitCode: report.passed ? 0 : 1,
      stdout: `${JSON.stringify(
        {
          passed: report.passed,
          tierReached: report.tierReached,
          degradedToTier0: report.degradedToTier0,
          summary: report.summary,
          totalUsage: report.totalUsage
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
    if (sub === "file" && target) {
      const mediumFlag = getFlag(argv, "--medium");
      const explicitMedium =
        mediumFlag === "prose_doc" || mediumFlag === "timeline_cut" || mediumFlag === "audio_mix"
          ? mediumFlag
          : undefined;
      const res = await dissectLocalFile(target, {
        medium: explicitMedium,
        surface: getFlag(argv, "--surface")
      });
      const checkResults = DEFAULT_MEDIUM_REGISTRY.listCheckKinds(res.medium).map((kind) =>
        evaluateRenderCheck({ kind, params: {} }, res.observation)
      );
      return {
        exitCode: 0,
        stdout: `${JSON.stringify(
          {
            medium: res.medium,
            observation: res.observation,
            payload: res.payload,
            checkResults,
            passed: checkResults.every((c) => c.pass)
          },
          null,
          2
        )}\n`,
        stderr: ""
      };
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: "Usage: palate dissect url <https://...> | palate dissect repo <dir> | palate dissect file <path>\n"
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

  if (cmd === "export-rules") {
    const formatRaw = getFlag(argv, "--format") ?? "markdown";
    const format: ExportRulesFormat | null =
      formatRaw === "agents-md" ||
      formatRaw === "cursor-mdc" ||
      formatRaw === "claude-md" ||
      formatRaw === "markdown"
        ? formatRaw
        : null;
    if (!format) {
      return {
        exitCode: 1,
        stdout: "",
        stderr:
          "Usage: palate export-rules --format agents-md|cursor-mdc|claude-md|markdown [--regime <key>] [--polarity light|dark] [--density-band airy|dense] [--out <path>]\n"
      };
    }
    const polarityRaw = getFlag(argv, "--polarity");
    const polarity =
      polarityRaw === "light" || polarityRaw === "dark" || polarityRaw === "adaptive"
        ? polarityRaw
        : undefined;
    const mediumRaw = getFlag(argv, "--medium");
    const mediumParsed = mediumRaw ? MediumKindSchema.safeParse(mediumRaw) : null;
    const compiled = compileExportRules(ws, {
      format,
      regime: getFlag(argv, "--regime"),
      polarity,
      densityBand: getFlag(argv, "--density-band"),
      productType: getFlag(argv, "--product-type"),
      medium: mediumParsed?.success ? mediumParsed.data : undefined,
      outPath: getFlag(argv, "--out")
    });
    if (hasFlag(argv, "--json")) {
      return { exitCode: 0, stdout: `${JSON.stringify(compiled, null, 2)}\n`, stderr: "" };
    }
    if (compiled.outPath) {
      return {
        exitCode: 0,
        stdout: `Wrote ${compiled.format} rules to ${compiled.outPath}\n`,
        stderr: ""
      };
    }
    return { exitCode: 0, stdout: `${compiled.content}\n`, stderr: "" };
  }

  if (cmd === "tokens") {
    const formatRaw = getFlag(argv, "--format") ?? "css";
    const format: ExportTokensFormat | null =
      formatRaw === "css" ||
      formatRaw === "tailwind-v4" ||
      formatRaw === "dtcg" ||
      formatRaw === "json"
        ? formatRaw
        : null;
    if (!format) {
      return {
        exitCode: 1,
        stdout: "",
        stderr:
          "Usage: palate tokens [--format css|tailwind-v4|dtcg|json] [--polarity light|dark] [--source <srcId>] [--accent <#hex>] [--name <name>] [--out <path>]\n"
      };
    }
    const polarityRaw = getFlag(argv, "--polarity");
    const polarity =
      polarityRaw === "light" || polarityRaw === "dark" ? polarityRaw : undefined;
    const exported = exportSynthesizedTokens(ws, {
      format,
      polarity,
      sourceId: getFlag(argv, "--source"),
      accentHex: getFlag(argv, "--accent"),
      name: getFlag(argv, "--name"),
      outPath: getFlag(argv, "--out")
    });
    if (exported.outPath) {
      return {
        exitCode: 0,
        stdout: `Wrote ${exported.format} tokens (${exported.polarity}, ${exported.comparisons} comparisons) to ${exported.outPath}\n`,
        stderr: ""
      };
    }
    return { exitCode: 0, stdout: exported.content, stderr: "" };
  }

  if (cmd === "diff") {
    const before = getFlag(argv, "--before");
    const after = getFlag(argv, "--after");
    if (!before || !after) {
      return {
        exitCode: 1,
        stdout: "",
        stderr:
          "Usage: palate diff --before <url|file> --after <url|file> [--fail-on-regression] [--record --owner-words <text>] [--global] [--platform web] [--surface <name>] [--json] [--markdown]\n"
      };
    }
    try {
      const report = await runPalateDiff(
        {
          before,
          after,
          platform: getFlag(argv, "--platform"),
          surface: getFlag(argv, "--surface"),
          productType: getFlag(argv, "--product-type"),
          record: hasFlag(argv, "--record"),
          global: hasFlag(argv, "--global"),
          ownerWords: getFlag(argv, "--owner-words"),
          homeDir: getFlag(argv, "--home-dir"),
          globalStoreDir: getFlag(argv, "--global-store-dir")
        },
        ws
      );
      const failOnRegression = hasFlag(argv, "--fail-on-regression");
      const exitCode = failOnRegression && !report.passed ? 1 : 0;
      const out = hasFlag(argv, "--json")
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatPalateDiffMarkdown(report);
      return { exitCode, stdout: out, stderr: "" };
    } catch (err) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `${err instanceof Error ? err.message : String(err)}\n`
      };
    }
  }

  if (cmd === "bundle") {
    if (sub === "export") {
      const outPath = getFlag(argv, "--out");
      if (!outPath) {
        return {
          exitCode: 1,
          stdout: "",
          stderr:
            "Usage: palate bundle export --out <file.json> [--regime <key>] [--include-posterior] [--json]\n"
        };
      }
      const res = exportTasteBundle(ws, {
        outPath,
        regime: getFlag(argv, "--regime"),
        includePosterior: hasFlag(argv, "--include-posterior"),
        includeSeed: hasFlag(argv, "--include-seed")
      });
      if (hasFlag(argv, "--json")) {
        return {
          exitCode: 0,
          stdout: `${JSON.stringify(
            {
              outPath: res.outPath,
              sourceCount: res.sourceCount,
              trajectoryCount: res.trajectoryCount,
              axiomCount: res.axiomCount,
              includedPosterior: res.includedPosterior,
              sha256Digest: res.sha256Digest
            },
            null,
            2
          )}\n`,
          stderr: ""
        };
      }
      return {
        exitCode: 0,
        stdout: `Exported sanitized taste bundle (${res.sourceCount} sources, ${res.trajectoryCount} trajectories, ${res.axiomCount} axioms, sha256=${res.sha256Digest.slice(0, 12)}) to ${res.outPath}.\n`,
        stderr: ""
      };
    }

    if (sub === "import") {
      const bundleFile =
        rest[0] && !rest[0].startsWith("--") ? rest[0] : getFlag(argv, "--file");
      if (!bundleFile) {
        return {
          exitCode: 1,
          stdout: "",
          stderr:
            "Usage: palate bundle import <file.json> [--global] [--dry-run] [--json]\n"
        };
      }
      try {
        const res = importTasteBundle(bundleFile, {
          targetStoreDir: ws.storeDir,
          global: hasFlag(argv, "--global"),
          globalStoreDir,
          homeDir: homeDirFlag,
          dryRun: hasFlag(argv, "--dry-run")
        });
        if (hasFlag(argv, "--json")) {
          return { exitCode: 0, stdout: `${JSON.stringify(res, null, 2)}\n`, stderr: "" };
        }
        return { exitCode: 0, stdout: `${res.summary}\n`, stderr: "" };
      } catch (err) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: `${err instanceof Error ? err.message : String(err)}\n`
        };
      }
    }

    return {
      exitCode: 1,
      stdout: "",
      stderr:
        "Usage: palate bundle export --out <file.json> [--regime <key>] [--include-posterior] | palate bundle import <file.json> [--global] [--dry-run]\n"
    };
  }

  if (cmd === "watch") {
    const explicitDir = getFlag(argv, "--dir") ?? (sub && !sub.startsWith("--") ? sub : undefined);
    const sessionDirs = explicitDir
      ? [explicitDir]
      : discoverSessionDirectories(getFlag(argv, "--home-dir") ?? homedir());

    if (sessionDirs.length === 0) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "No session directories found. Pass --dir <sessionDir> for palate watch.\n"
      };
    }
    const gitRepoDir = getFlag(argv, "--git-dir");
    const platform = getFlag(argv, "--platform") ?? "web";
    const intervalSecRaw = getFlag(argv, "--interval");
    const intervalMsRaw = getFlag(argv, "--interval-ms");
    const pollIntervalMs = intervalMsRaw
      ? Number(intervalMsRaw)
      : intervalSecRaw
        ? Number(intervalSecRaw) * 1000
        : 2000;

    if (hasFlag(argv, "--once")) {
      const summaries = sessionDirs.map((sessionDir) =>
        scanSessionDirectory({
          sessionDir,
          storeDir: ws.storeDir,
          platform,
          attachGitDiff: Boolean(gitRepoDir),
          gitRepoDir
        })
      );
      const output = summaries.length === 1 ? summaries[0] : summaries;
      return { exitCode: 0, stdout: `${JSON.stringify(output, null, 2)}\n`, stderr: "" };
    }

    await new Promise<void>((resolvePromise) => {
      const handles = sessionDirs.map((sessionDir) =>
        watchSessionDirectory({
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
        })
      );
      const stop = () => {
        for (const h of handles) h.close();
        resolvePromise();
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
    const outPath = getFlag(argv, "--out");
    const isBench = hasFlag(argv, "--bench");

    if (isBench) {
      const benchPath = inputPath ?? path.join(repoRoot, "fixtures/bench/tastebench.json");
      const trajectories = loadBenchmarkTrajectories(benchPath);
      const report = await runTasteBenchAblation(trajectories, {
        topK: Number.isFinite(topK) ? topK : 5
      });
      if (outPath) {
        writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      }
      const stdout = hasFlag(argv, "--markdown")
        ? `${formatTasteBenchMarkdown(report)}\n`
        : `${JSON.stringify(report, null, 2)}\n`;

      if (hasFlag(argv, "--assert-gates")) {
        const gates = evaluateTasteBenchGates(report);
        if (!gates.passed) {
          return {
            exitCode: 1,
            stdout,
            stderr: `TasteBench regression gate failure:\n${gates.failures.map((f) => `- ${f}`).join("\n")}\n`
          };
        }
      }
      return { exitCode: 0, stdout, stderr: "" };
    }

    const trajectories = inputPath ? loadBenchmarkTrajectories(inputPath) : ws.trajectories;
    const report = await runCausalReplayEval(trajectories, {
      topK: Number.isFinite(topK) ? topK : 5
    });
    if (outPath) {
      writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    }
    if (hasFlag(argv, "--markdown")) {
      return { exitCode: 0, stdout: `${formatCausalReplayMarkdown(report)}\n`, stderr: "" };
    }
    return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: "" };
  }

  if (cmd === "distill") {
    if (sub === "train") {
      const backendRaw = getFlag(argv, "--backend");
      const bundleDir = getFlag(argv, "--bundle-dir");
      if (
        (backendRaw !== "local-mlx" && backendRaw !== "nebius-script") ||
        !bundleDir
      ) {
        return {
          exitCode: 1,
          stdout: "",
          stderr:
            "Usage: palate distill train --backend local-mlx|nebius-script --bundle-dir <dir> [--out-dir <dir>] [--dry-run] [--run]\n"
        };
      }
      const backend: DistillTrainBackend = backendRaw;
      const dryRun = hasFlag(argv, "--dry-run") || !hasFlag(argv, "--run");
      const itersRaw = getFlag(argv, "--iters");
      const batchSizeRaw = getFlag(argv, "--batch-size");
      const lrRaw = getFlag(argv, "--learning-rate");
      const layersRaw = getFlag(argv, "--lora-layers");
      try {
        const trainResult = await runDistillTrain({
          backend,
          bundleDir,
          outputDir: getFlag(argv, "--out-dir"),
          baseModel: getFlag(argv, "--base-model"),
          dryRun,
          iters: itersRaw && Number.isFinite(Number(itersRaw)) ? Number(itersRaw) : undefined,
          batchSize:
            batchSizeRaw && Number.isFinite(Number(batchSizeRaw)) ? Number(batchSizeRaw) : undefined,
          learningRate: lrRaw && Number.isFinite(Number(lrRaw)) ? Number(lrRaw) : undefined,
          loraLayers: layersRaw && Number.isFinite(Number(layersRaw)) ? Number(layersRaw) : undefined,
          pythonBin: getFlag(argv, "--python-bin")
        });
        return {
          exitCode: 0,
          stdout: `${JSON.stringify(trainResult, null, 2)}\n`,
          stderr: ""
        };
      } catch (err) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: `${err instanceof Error ? err.message : String(err)}\n`
        };
      }
    }

    if (sub !== "prepare") {
      return {
        exitCode: 1,
        stdout: "",
        stderr:
          "Usage: palate distill prepare --out-dir <dir> [--val-ratio 0.15] [--base-model <id>] [--enrich] | palate distill train --backend local-mlx|nebius-script --bundle-dir <dir> [--dry-run] [--run]\n"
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
    const teacherWorker = enrich
      ? resolveTier3TeacherWorker({ storeDir: ws.storeDir, preset }) ??
        resolveConfiguredModelWorker({ preset })
      : null;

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

const isDirectEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
})();

async function readPipedStdinBounded(timeoutMs = 120): Promise<string | undefined> {
  if (process.stdin.isTTY) return undefined;
  return new Promise((resolvePromise) => {
    let data = "";
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.removeListener("data", onData);
      process.stdin.removeListener("end", onEnd);
      resolvePromise(data.trim() ? data : undefined);
    };
    const onData = (chunk: Buffer | string) => {
      data += String(chunk);
      if (data.length > 512_000) finish();
    };
    const onEnd = () => finish();
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.resume();
  });
}

if (isDirectEntry) {
  const args = process.argv.slice(2);
  const stdinPromise = args[0] === "hook" ? readPipedStdinBounded() : Promise.resolve(undefined);
  stdinPromise
    .then((stdinText) => runCli(args, { stdinText }))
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
