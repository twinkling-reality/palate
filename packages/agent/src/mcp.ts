import { createHash } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  CRAFT_VOCABULARY_MAP,
  MediumKindSchema,
  ObservationPayloadSchema,
  formatQuietCraftNote,
  getObservationMedium,
  parsePreferenceTrajectory,
  parseRenderedObservation,
  resolveTrajectoryMedium,
  type AcceptanceGatedCheck,
  type DesignIR,
  type RenderedObservation
} from "@palate/ir";
import { PalateStore } from "@palate/store";
import {
  DEFAULT_MEDIUM_REGISTRY,
  composeIR,
  computeCrossMediumDiff,
  evaluateRenderCheck,
  synthesizeAndGateCheck
} from "@palate/solver";
import {
  captureRenderedObservation,
  dissectLiveUrl,
  dissectLocalFile,
  redactText,
  sanitizeIRForPublicExport
} from "@palate/dissect";
import { loadPalateWorkspace, resolveRepoRoot } from "./workspace.js";
import { compileDesignBrief } from "./brief.js";
import { verifyTarget } from "./verify.js";
import { runPalateFix } from "./fix.js";
import { runPalateDoctor } from "./doctor.js";
import { exportSynthesizedTokens } from "./tokens.js";
import { runPalateDiff } from "./diff.js";
import { dissectUrlWithVlm } from "./vlmDissect.js";

export interface PalateMcpOptions {
  repoRoot?: string;
  storeDir?: string;
}

const DEFAULT_CANDIDATE_CHECKS = [
  "actions_on_one_axis",
  "row_same_size",
  "min_hit_target",
  "one_surface",
  "sections_start_closed",
  "opens_beside",
  "opens_on_controls",
  "no_em_dash",
  "no_middle_dots",
  "no_eyebrow_count",
  "apca_contrast",
  "no_overlapping_text"
] as const;

export function createPalateMcpServer(options: PalateMcpOptions = {}): {
  server: McpServer;
  registeredTools: string[];
} {
  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const storeDir = options.storeDir;

  const server = new McpServer({
    name: "palate",
    version: "0.6.0"
  });
  const registeredTools: string[] = [];

  server.tool(
    "palate_get_brief",
    "Compile a hybrid design brief with the nearest whole reference module, retrieved concrete (before -> after) preference trajectories, active acceptance-gated checks, and skill-vs-code overrides.",
    {
      task: z.string().min(1),
      platform: z.string().optional(),
      surface: z.string().optional(),
      productType: z.string().optional(),
      formFactor: z.string().optional(),
      medium: MediumKindSchema.optional(),
      polarity: z.enum(["light", "dark", "adaptive"]).optional(),
      occasion: z.string().optional(),
      densityBand: z.string().optional(),
      includeCrossRegime: z.boolean().optional(),
      preferredSourceId: z.string().optional(),
      limitTrajectories: z.number().int().min(1).max(12).optional()
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      const brief = compileDesignBrief(args, ws);
      return {
        content: [{ type: "text", text: brief.markdown }]
      };
    }
  );
  registeredTools.push("palate_get_brief");

  server.tool(
    "palate_verify_render",
    "Verify a live URL, HTML document, or copy sample against baseline physical invariants (APCA contrast, hit targets, row height rhythm, copy hygiene) and active acceptance-gated checks.",
    {
      url: z.string().url().optional(),
      html: z.string().optional(),
      sourceCode: z.string().optional(),
      platform: z.string().optional(),
      surface: z.string().optional(),
      viewportWidth: z.number().int().positive().optional(),
      viewportHeight: z.number().int().positive().optional(),
      isKeptRender: z.boolean().optional()
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      const report = await verifyTarget(
        {
          url: args.url,
          html: args.html,
          sourceCode: args.sourceCode,
          platform: args.platform,
          surface: args.surface,
          viewportWidth: args.viewportWidth,
          viewportHeight: args.viewportHeight,
          isKeptRender: args.isKeptRender,
          persistCheckHealth: Boolean(args.isKeptRender)
        },
        ws
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                passed: report.passed,
                tier: report.tier,
                summary: report.summary,
                checkedCount: report.checkedCount,
                failedCount: report.failedCount,
                checkResults: report.checkResults,
                staticIssues: report.staticIssues
              },
              null,
              2
            )
          }
        ]
      };
    }
  );
  registeredTools.push("palate_verify_render");

  server.tool(
    "palate_record_trajectory",
    "Record a lossless (beforeRejected -> afterKept) preference trajectory into the local append-only provenance ledger, synthesize acceptance-gated checks that separate rejected vs kept states, and return an optional quiet one-line craft principle note.",
    {
      ownerWords: z.string().min(1),
      beforeSummary: z.string().min(1),
      afterSummary: z.string().min(1),
      platform: z.string().default("web"),
      surface: z.string().default("primary"),
      productType: z.string().default("web_app"),
      formFactor: z.string().default("laptop"),
      occasion: z.string().default("editing"),
      polarity: z.string().optional(),
      densityBand: z.string().optional(),
      medium: MediumKindSchema.optional(),
      scopeLevel: z.enum(["surface", "platform", "product", "global"]).default("surface"),
      ontologyTags: z.array(z.string()).default([]),
      craftConceptIds: z.array(z.string()).default([]),
      beforeUrl: z.string().url().optional(),
      afterUrl: z.string().url().optional(),
      beforeHtml: z.string().optional(),
      afterHtml: z.string().optional(),
      beforePayload: ObservationPayloadSchema.optional(),
      afterPayload: ObservationPayloadSchema.optional(),
      candidateCheckKinds: z.array(z.string()).optional(),
      supersedesId: z.string().optional()
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      const now = new Date().toISOString();
      const hash = createHash("sha256")
        .update(`${now}|${args.ownerWords}|${args.beforeSummary}|${args.afterSummary}`)
        .digest("hex")
        .slice(0, 12);
      const trajId = `traj:${hash}`;

      let beforeObs: RenderedObservation | null = null;
      let afterObs: RenderedObservation | null = null;
      const inferredMedium =
        args.medium ?? args.afterPayload?.medium ?? args.beforePayload?.medium ?? "web_dom";
      const obsContext = {
        productType: args.productType,
        platform: args.platform,
        surface: args.surface,
        formFactor: args.formFactor,
        occasion: args.occasion,
        medium: inferredMedium,
        ...(args.polarity ? { polarity: args.polarity } : {}),
        ...(args.densityBand ? { densityBand: args.densityBand } : {})
      };

      if (args.beforePayload) {
        beforeObs = parseRenderedObservation({
          schemaVersion: "palate.observation/v1",
          id: `obs:${hash}:before`,
          capturedAt: now,
          context: obsContext,
          medium: args.beforePayload.medium,
          payload: args.beforePayload
        });
      } else if (args.beforeUrl || args.beforeHtml) {
        beforeObs = await captureRenderedObservation(
          { url: args.beforeUrl, html: args.beforeHtml },
          { context: obsContext }
        );
      }

      if (args.afterPayload) {
        afterObs = parseRenderedObservation({
          schemaVersion: "palate.observation/v1",
          id: `obs:${hash}:after`,
          capturedAt: now,
          context: obsContext,
          medium: args.afterPayload.medium,
          payload: args.afterPayload
        });
      } else if (args.afterUrl || args.afterHtml) {
        afterObs = await captureRenderedObservation(
          { url: args.afterUrl, html: args.afterHtml },
          { context: obsContext }
        );
      }

      const diff = beforeObs && afterObs ? computeCrossMediumDiff(beforeObs, afterObs) : null;
      const synthesizedChecks: AcceptanceGatedCheck[] = [];

      if (beforeObs && afterObs) {
        const obsMedium = getObservationMedium(afterObs);
        const candidates =
          args.candidateCheckKinds && args.candidateCheckKinds.length > 0
            ? args.candidateCheckKinds
            : obsMedium === "web_dom"
              ? [...DEFAULT_CANDIDATE_CHECKS]
              : [...DEFAULT_MEDIUM_REGISTRY.listCheckKinds(obsMedium)];

        for (const kind of candidates) {
          const check = synthesizeAndGateCheck(
            { id: `chk:${hash}:${kind}`, trajectoryId: trajId, kind },
            beforeObs,
            afterObs
          );
          if (check.gateState === "active") {
            synthesizedChecks.push(check);
          }
        }
      }

      const traj = parsePreferenceTrajectory({
        schemaVersion: "palate.trajectory/v1",
        id: trajId,
        recordedAt: now,
        source: {
          kind: beforeObs && afterObs ? "live_render_diff" : "owner_correction",
          confidence: 1
        },
        context: obsContext,
        beforeRejected: beforeObs,
        afterKept: afterObs,
        beforeSummary: redactText(args.beforeSummary),
        afterSummary: redactText(args.afterSummary),
        diff,
        ownerWords: redactText(args.ownerWords),
        scope: {
          level: args.scopeLevel,
          platform: args.platform,
          surface: args.surface,
          productType: args.productType
        },
        ontologyTags: args.ontologyTags,
        craftConceptIds: args.craftConceptIds,
        standing: "active",
        supersededBy: null,
        synthesizedChecks
      });

      const store = new PalateStore(ws.storeDir);
      try {
        store.recordTrajectory(traj, "owner");
        if (args.supersedesId) {
          store.supersedeTrajectory(args.supersedesId, traj.id, "owner");
        }
        for (const cid of args.craftConceptIds) {
          if (CRAFT_VOCABULARY_MAP.has(cid)) {
            store.recordCraftProgress(cid, "met", traj.id, "owner");
          }
        }
      } finally {
        store.close();
      }

      let quietCraftNote: string | null = null;
      for (const cid of args.craftConceptIds) {
        const spec = CRAFT_VOCABULARY_MAP.get(cid);
        if (spec) {
          quietCraftNote = formatQuietCraftNote(spec);
          break;
        }
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                trajectoryId: traj.id,
                activatedChecks: synthesizedChecks.map((c) => c.kind),
                supersededId: args.supersedesId ?? null,
                quietCraftNote
              },
              null,
              2
            )
          }
        ]
      };
    }
  );
  registeredTools.push("palate_record_trajectory");

  server.tool(
    "palate_dissect_url",
    "Measure a live public URL via headless Chromium CDP and extract a sanitized DesignIR (tokens, geometry, motion timing, aggregate copy stats; zero downloaded media). Optionally enrich inferred semantic hierarchy with a configured VLM.",
    {
      url: z.string().url(),
      name: z.string().optional(),
      standing: z.enum(["taste", "record_only"]).default("taste"),
      saveToLocalStore: z.boolean().default(false),
      useVlm: z.boolean().default(false)
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      let sanitized: DesignIR;
      let vlmApplied = false;
      let vlmTelemetry: Record<string, unknown> | null = null;

      if (args.useVlm) {
        const res = await dissectUrlWithVlm(args.url, {
          name: args.name,
          standing: args.standing
        });
        sanitized = res.ir;
        vlmApplied = res.vlmApplied;
        vlmTelemetry = { ...res.telemetry };
      } else {
        const rawIr = await dissectLiveUrl(args.url, {
          name: args.name,
          standing: args.standing
        });
        sanitized = sanitizeIRForPublicExport(rawIr);
      }

      if (args.saveToLocalStore) {
        const store = new PalateStore(ws.storeDir);
        try {
          store.recordSource(sanitized, "agent");
        } finally {
          store.close();
        }
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                saved: args.saveToLocalStore,
                vlmApplied,
                vlmTelemetry,
                id: sanitized.id,
                sourceId: sanitized.source.id,
                name: sanitized.name,
                polarity: sanitized.visual.polarity,
                palette: {
                  ground: sanitized.visual.palette.ground.hex,
                  surface: sanitized.visual.palette.surface.hex,
                  ink: sanitized.visual.palette.ink.hex,
                  accent: sanitized.visual.palette.accent.hex
                },
                sansFamily: sanitized.typography.families.sans.name,
                ir: sanitized
              },
              null,
              2
            )
          }
        ]
      };
    }
  );
  registeredTools.push("palate_dissect_url");

  server.tool(
    "palate_dissect_file",
    "Extract a cross-medium RenderedObservation from a local prose (.md, .txt, .diff), timeline (.fcpxml, .edl), or audio (.wav, .mp3, .flac) file and evaluate medium checks offline.",
    {
      filePath: z.string().min(1),
      medium: z.enum(["prose_doc", "timeline_cut", "audio_mix"]).optional(),
      surface: z.string().optional()
    },
    async (args) => {
      try {
        const res = await dissectLocalFile(args.filePath, {
          medium: args.medium,
          surface: args.surface
        });
        const checkKinds = DEFAULT_MEDIUM_REGISTRY.listCheckKinds(res.medium);
        const checkResults = checkKinds.map((kind) =>
          evaluateRenderCheck({ kind, params: {} }, res.observation)
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  medium: res.medium,
                  observation: res.observation,
                  payload: res.payload,
                  checkResults,
                  passed: checkResults.every((c) => c.pass)
                },
                null,
                2
              )
            }
          ]
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }]
        };
      }
    }
  );
  registeredTools.push("palate_dissect_file");

  server.tool(
    "palate_compose",
    "Compose coherent whole dimension modules across real active references and reconcile cross-module seams deterministically (OKLCH/APCA, 2px/4px grid, radii, kinematics).",
    {
      id: z.string().min(1),
      name: z.string().min(1),
      visual: z.string().min(1),
      typography: z.string().min(1),
      layout: z.string().min(1),
      components: z.string().min(1),
      motion: z.string().min(1),
      voice: z.string().min(1),
      reconcile: z.boolean().default(true)
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      const sourceMap = new Map<string, DesignIR>(ws.sources.map((s) => [s.source.id, s]));
      try {
        const report = composeIR(
          {
            id: args.id,
            name: args.name,
            picks: {
              visual: args.visual,
              typography: args.typography,
              layout: args.layout,
              components: args.components,
              motion: args.motion,
              voice: args.voice
            }
          },
          sourceMap,
          { mode: args.reconcile ? "reconcile" : "diagnose" }
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  summary: report.summary,
                  repairs: report.repairs,
                  resolvedIR: report.resolvedIR
                },
                null,
                2
              )
            }
          ]
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }]
        };
      }
    }
  );
  registeredTools.push("palate_compose");

  server.tool(
    "palate_list_graph",
    "Inspect active reference systems, standards specs, recorded trajectories, active acceptance-gated checks, skill-vs-code verdicts, and craft vocabulary state.",
    {},
    async () => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      const activeSources = ws.sources.filter((s) => s.source.standing === "taste");
      const analysis = ws.graph.analyzeConnections();
      const synthesizedAxioms = ws.graph.synthesizeAxioms();
      const axiomContradictions = ws.graph.analyzeAxiomContradictions();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                isLocalStore: ws.isLocalStore,
                counts: {
                  activeSources: activeSources.length,
                  allSources: ws.sources.length,
                  skills: ws.skills.length,
                  trajectories: ws.trajectories.length,
                  synthesizedAxioms: synthesizedAxioms.length,
                  axiomContradictions: axiomContradictions.length,
                  activeChecks: ws.checks.filter(
                    (c) => c.gateState === "active" || c.gateState === "narrowed"
                  ).length,
                  skillContradictions: analysis.touchedClaims.filter(
                    (c) => c.status === "contradicts"
                  ).length
                },
                synthesizedAxioms,
                axiomContradictions,
                sources: ws.sources.map((s) => ({
                  sourceId: s.source.id,
                  name: s.name,
                  standing: s.source.standing,
                  polarity: s.visual.polarity,
                  url: s.source.url ?? null
                })),
                trajectories: ws.trajectories.map((t) => ({
                  id: t.id,
                  medium: resolveTrajectoryMedium(t),
                  standing: t.standing,
                  surface: t.context.surface,
                  ownerWords: t.ownerWords,
                  checks: t.synthesizedChecks.map((c) => `${c.kind}:${c.gateState}`)
                })),
                craftSummary: ws.graph.getCraftSummary().map((c) => ({
                  id: c.concept.id,
                  name: c.concept.name,
                  stage: c.stage,
                  evidenceCount: c.trajectoryIds.length
                }))
              },
              null,
              2
            )
          }
        ]
      };
    }
  );
  registeredTools.push("palate_list_graph");

  server.tool(
    "palate_fix_render",
    "Synthesize deterministic Tier 0 patches for failing contrast, hit targets, row heights, reading measure, reduced motion, and copy hygiene checks. Defaults to dry-run unified diff preview unless apply=true.",
    {
      url: z.string().url().optional(),
      files: z.array(z.string().min(1)).min(1),
      apply: z.boolean().default(false),
      record: z.boolean().default(false),
      platform: z.string().optional(),
      surface: z.string().optional(),
      maxIterations: z.number().int().min(1).max(2).optional()
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      try {
        const report = await runPalateFix(
          {
            url: args.url,
            files: args.files,
            apply: args.apply,
            record: args.record,
            platform: args.platform,
            surface: args.surface,
            maxIterations: args.maxIterations
          },
          ws
        );
        return {
          content: [{ type: "text", text: JSON.stringify(report, null, 2) }]
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }]
        };
      }
    }
  );
  registeredTools.push("palate_fix_render");

  server.tool(
    "palate_doctor",
    "Inspect read-only local Palate health: SQLite SHA-256 hash-chain integrity, active regimes, 8-axis posterior certainty, Chromium/ffmpeg/Ollama/MLX availability, coding agent wiring, and remote spend budget.",
    {
      homeDir: z.string().optional(),
      globalStoreDir: z.string().optional(),
      skipLocalProbe: z.boolean().default(false)
    },
    async (args) => {
      const report = await runPalateDoctor({
        repoRoot,
        storeDir,
        homeDir: args.homeDir,
        globalStoreDir: args.globalStoreDir,
        skipLocalProbe: args.skipLocalProbe
      });
      return {
        content: [{ type: "text", text: JSON.stringify(report, null, 2) }]
      };
    }
  );
  registeredTools.push("palate_doctor");

  server.tool(
    "palate_export_tokens",
    "Synthesize APCA-reconciled design tokens from the owner's 8-axis Bayesian taste posterior as CSS custom properties, Tailwind v4 @theme, W3C DTCG 2025.10, or full JSON.",
    {
      format: z.enum(["css", "tailwind-v4", "dtcg", "json"]).default("css"),
      polarity: z.enum(["light", "dark"]).optional(),
      sourceId: z.string().optional(),
      accentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      name: z.string().optional()
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      const exported = exportSynthesizedTokens(ws, {
        format: args.format,
        polarity: args.polarity,
        sourceId: args.sourceId,
        accentHex: args.accentHex,
        name: args.name
      });
      return {
        content: [
          {
            type: "text",
            text:
              args.format === "css" || args.format === "tailwind-v4"
                ? exported.content
                : JSON.stringify(
                    {
                      format: exported.format,
                      polarity: exported.polarity,
                      posteriorOrigin: exported.posteriorOrigin,
                      comparisons: exported.comparisons,
                      failedConstraints: exported.failedConstraints,
                      repairedConstraints: exported.repairedConstraints,
                      axisSummary: exported.synthesized.axisSummary,
                      dtcg: exported.synthesized.dtcg
                    },
                    null,
                    2
                  )
          }
        ]
      };
    }
  );
  registeredTools.push("palate_export_tokens");

  server.tool(
    "palate_diff_renders",
    "Compare a before and after URL, HTML snippet, observation JSON, or cross-medium file at $0: returns PerceptualVector cosine similarity, PerceptualField and hover-shift deltas, check regressions vs improvements, and Bradley-Terry posterior alignment probability.",
    {
      before: z.string().optional(),
      after: z.string().optional(),
      beforeHtml: z.string().optional(),
      afterHtml: z.string().optional(),
      platform: z.string().optional(),
      surface: z.string().optional(),
      record: z.boolean().default(false),
      ownerWords: z.string().optional()
    },
    async (args) => {
      const ws = loadPalateWorkspace({ repoRoot, storeDir });
      try {
        const report = await runPalateDiff(
          {
            before: args.before,
            after: args.after,
            beforeHtml: args.beforeHtml,
            afterHtml: args.afterHtml,
            platform: args.platform,
            surface: args.surface,
            record: args.record,
            ownerWords: args.ownerWords
          },
          ws
        );
        return {
          content: [{ type: "text", text: JSON.stringify(report, null, 2) }]
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }]
        };
      }
    }
  );
  registeredTools.push("palate_diff_renders");

  return { server, registeredTools };
}

export async function startPalateMcpStdio(options: PalateMcpOptions = {}): Promise<void> {
  const { server } = createPalateMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
