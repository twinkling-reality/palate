import { describe, it, expect } from "vitest";
import http from "node:http";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MODEL_PROVIDER_PRESETS,
  OpenAICompatModelWorker,
  SpendCapExceededError,
  createPresetModelWorker,
  evaluateSubjectivePairwise,
  runPreReviewGate,
  type ModelWorker
} from "../src/critic.js";
import { dissectUrlWithVlm } from "../src/vlmDissect.js";
import { loadPalateWorkspace } from "../src/workspace.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

describe("@palate/agent pluggable open-model worker and both-orders subjective critic", () => {
  it("calls an OpenAI-compatible endpoint and enforces explicit spend caps on remote URLs", async () => {
    let seenRequests = 0;
    const server = http.createServer((req, res) => {
      seenRequests++;
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { messages: Array<{ content: string }> };
        const text = parsed.messages.map((m) => m.content).join(" ");
        // Make deterministic preference for whichever option mentions "aligned single bottom row"
        const prefersFirst = text.indexOf("aligned single bottom row") < text.indexOf("scattered corner buttons");
        const reply = JSON.stringify({
          choice: prefersFirst ? "FIRST" : "SECOND",
          rationale: "Single bottom axis matches retrieved trajectory."
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: reply } }],
            usage: { prompt_tokens: 400, completion_tokens: 60 }
          })
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const localWorker = new OpenAICompatModelWorker({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: "nemotron-local-test"
      });

      const verdict = await evaluateSubjectivePairwise(localWorker, {
        briefSummary: "Align Clear and Done on one shared bottom row.",
        candidateA: { id: "cand-a", description: "Controls on aligned single bottom row with 30px height." },
        candidateB: { id: "cand-b", description: "Header with scattered corner buttons and drop shadows." }
      });

      expect(seenRequests).toBe(2); // Both orders evaluated
      expect(verdict.consistent).toBe(true);
      expect(verdict.winner).toBe("A");
      expect(verdict.winnerId).toBe("cand-a");

      // Remote endpoint with $0 spend cap must refuse before sending any network call
      const cappedCloudWorker = new OpenAICompatModelWorker({
        baseUrl: "https://api.tokenfactory.nebius.com/v1",
        model: "nvidia/Llama-3.3-Nemotron-Super-49B",
        apiKey: "test-key",
        maxSpendUsd: 0.00001,
        estimatedCostPer1kTokensUsd: 0.05
      });

      await expect(
        cappedCloudWorker.completeJson({
          system: "Judge two layouts.",
          user: "A very long prompt payload to ensure spend estimate exceeds cap.".repeat(10)
        })
      ).rejects.toThrow(SpendCapExceededError);
    } finally {
      server.close();
    }
  });

  it("abstains cleanly when a model exhibits position bias across reversed A/B orders", async () => {
    const positionBiasedWorker: ModelWorker = {
      name: "biased-mock",
      isLocal: true,
      async completeJson() {
        // Always picks FIRST regardless of order
        return {
          json: { choice: "FIRST", rationale: "Always favors first option." },
          usage: { promptTokens: 100, completionTokens: 20, estimatedCostUsd: 0 }
        };
      }
    };

    const verdict = await evaluateSubjectivePairwise(positionBiasedWorker, {
      briefSummary: "Evaluate visual restraint.",
      candidateA: { id: "a", description: "Option A" },
      candidateB: { id: "b", description: "Option B" }
    });

    expect(verdict.consistent).toBe(false);
    expect(verdict.winner).toBe("abstain");
    expect(verdict.winnerId).toBeNull();
  });

  it("provides Nebius Token Factory + Nemotron and local presets with strict $0 remote default and structured telemetry", async () => {
    expect(Object.keys(MODEL_PROVIDER_PRESETS).sort()).toEqual([
      "local-mlx",
      "local-ollama",
      "nebius-nemotron-nano",
      "nebius-nemotron-super",
      "nebius-nemotron-ultra"
    ]);
    expect(MODEL_PROVIDER_PRESETS["nebius-nemotron-super"].baseUrl).toBe(
      "https://api.tokenfactory.nebius.com/v1"
    );

    const prevCap = process.env.PALATE_MAX_SPEND_USD;
    delete process.env.PALATE_MAX_SPEND_USD;
    try {
      // Unbudgeted Nebius worker must fail BEFORE any network request
      const unbudgeted = createPresetModelWorker("nebius-nemotron-nano", { apiKey: "test-key" });
      expect(unbudgeted.isLocal).toBe(false);
      await expect(
        unbudgeted.completeJson({ system: "Test", user: "Hello world" })
      ).rejects.toThrow(SpendCapExceededError);
    } finally {
      if (prevCap !== undefined) process.env.PALATE_MAX_SPEND_USD = prevCap;
    }

    const ollama = createPresetModelWorker("local-ollama");
    expect(ollama.isLocal).toBe(true);
    const mlx = createPresetModelWorker("local-mlx");
    expect(mlx.isLocal).toBe(true);
  });

  it("runs multimodal VLM dissection merging semantic fields as epistemic inferred without overwriting measured tokens or leaking temp screenshots", async () => {
    let vlmSawImage = false;
    const vlmServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const parsed = JSON.parse(body) as {
          messages: Array<{ content: unknown }>;
        };
        const userContent = parsed.messages[1]?.content;
        if (Array.isArray(userContent)) {
          vlmSawImage = userContent.some(
            (part) =>
              typeof part === "object" &&
              part !== null &&
              (part as { type?: string }).type === "image_url"
          );
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    brandCharacter: "Quiet architectural studio instrument",
                    energyBand: "restrained",
                    delightMode: "tactile_precision",
                    signatures: ["flat matte stone ground", "hairline-only separation"],
                    negativeSpaceRhythm: "Generous 32px margins framing a single central column",
                    antiExemplars: ["drop shadows", "colored side stripes"],
                    proportion: {
                      maxPrimariesPerGroup: 1,
                      maxAccentSharePct: 8,
                      maxGlassSharePct: 0,
                      minContentSharePct: 68,
                      maxDistinctRadii: 3
                    }
                  })
                }
              }
            ],
            usage: { prompt_tokens: 620, completion_tokens: 140 }
          })
        );
      });
    });

    const pageHtml = `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>VLM Specimen</title>
        <style>
          body { margin: 0; background: #eaeaea; color: #050505; font-family: system-ui, sans-serif; }
          main { padding: 32px; }
          h1 { font-size: 30px; margin: 0 0 12px; }
          button { height: 34px; padding: 0 14px; background: #386a34; color: #ffffff; border: 0; border-radius: 999px; }
          @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
        </style>
      </head>
      <body>
        <main>
          <h1>Measured Studio</h1>
          <button type="button">Inspect</button>
        </main>
      </body>
    </html>`;

    const siteServer = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(pageHtml);
    });

    await Promise.all([
      new Promise<void>((resolve) => vlmServer.listen(0, "127.0.0.1", resolve)),
      new Promise<void>((resolve) => siteServer.listen(0, "127.0.0.1", resolve))
    ]);

    const vlmPort = (vlmServer.address() as { port: number }).port;
    const sitePort = (siteServer.address() as { port: number }).port;
    const beforeTmp = new Set(readdirSync(tmpdir()).filter((f) => f.startsWith("palate-vlm-")));

    try {
      const worker = new OpenAICompatModelWorker({
        baseUrl: `http://127.0.0.1:${vlmPort}/v1`,
        model: "nvidia/Nemotron-3.5-Super-VL"
      });

      const result = await dissectUrlWithVlm(`http://127.0.0.1:${sitePort}/`, {
        name: "VLM Specimen",
        settleMs: 120,
        worker
      });

      expect(vlmSawImage).toBe(true);
      // Measured tokens are strictly preserved
      expect(result.ir.visual.palette.ground.hex).toBe("#eaeaea");
      expect(result.ir.visual.palette.ground.epistemic).toBe("measured");
      expect(result.ir.visual.palette.ink.hex).toBe("#050505");
      expect(result.ir.typography.roles.h1.sizePx).toBe(30);

      // Inferred semantic fields merged cleanly
      expect(result.ir.combinations?.personality.brandCharacter).toBe(
        "Quiet architectural studio instrument"
      );
      expect(result.ir.combinations?.proportion.maxAccentSharePct).toBe(8);
      const vlmExemplar = result.ir.exemplars.find((e) => e.id.includes("vlm-semantic"));
      expect(vlmExemplar?.epistemic).toBe("inferred");
      expect(vlmExemplar?.antiExemplars).toContain("drop shadows");
      expect(result.telemetry.fallbackUsed).toBe(false);
      expect(result.telemetry.latencyMs).toBeGreaterThanOrEqual(0);
      expect(result.telemetry.promptTokens).toBe(620);

      // Spend-cap failure must also clean up temp screenshot
      const cappedWorker = createPresetModelWorker("nebius-nemotron-super", {
        apiKey: "test-key",
        maxSpendUsd: 0
      });
      await expect(
        dissectUrlWithVlm(`http://127.0.0.1:${sitePort}/`, {
          name: "Capped Specimen",
          settleMs: 100,
          worker: cappedWorker
        })
      ).rejects.toThrow(SpendCapExceededError);

      const afterTmp = readdirSync(tmpdir()).filter(
        (f) => f.startsWith("palate-vlm-") && !beforeTmp.has(f)
      );
      expect(afterTmp).toHaveLength(0);
    } finally {
      vlmServer.close();
      siteServer.close();
    }
  }, 25000);

  it("short-circuits two-stage pre-review gate on Stage 1 failure at $0 and invokes both-orders Stage 2 only when Stage 1 passes", async () => {
    const ws = loadPalateWorkspace({ repoRoot: REPO_ROOT, includeLocalStore: false });
    let workerCalls = 0;

    const mockWorker: ModelWorker = {
      name: "mock:nemotron-super",
      isLocal: true,
      async completeJson(input) {
        workerCalls++;
        const firstIsClean =
          input.user.indexOf("FIRST (candidate)") !== -1 &&
          input.user.indexOf("FIRST (candidate)") < input.user.indexOf("SECOND (baseline)");
        return {
          json: {
            choice: firstIsClean ? "FIRST" : "SECOND",
            rationale: "Candidate aligns cleanly with the compiled brief."
          } as never,
          usage: {
            promptTokens: 320,
            completionTokens: 45,
            estimatedCostUsd: 0,
            latencyMs: 12,
            fallbackUsed: false,
            model: "mock:nemotron-super"
          }
        };
      }
    };

    const badHtml = `<!doctype html><html><body style="margin:0;background:#eaeaea;color:#050505">
      <button style="height:16px;width:24px;">Tiny</button>
      <p>Bad copy \u2014 em dash</p>
    </body></html>`;

    const failGate = await runPreReviewGate(
      {
        verify: { html: badHtml, platform: "web", surface: "docked_sheet" },
        briefSummary: "Keep controls >= 24px and avoid em dashes."
      },
      ws,
      mockWorker
    );
    expect(failGate.passed).toBe(false);
    expect(failGate.shortCircuitedAt).toBe("stage1");
    expect(failGate.stage2Skipped).toBe(true);
    expect(workerCalls).toBe(0);

    const goodHtml = `<!doctype html><html><body style="margin:0;background:#eaeaea;color:#050505;font-family:system-ui,sans-serif">
      <div style="padding:16px;display:flex;gap:8px;">
        <button style="height:34px;min-width:72px;background:#ffffff;color:#050505;border:1px solid #d4d4d4;border-radius:999px;">Clear</button>
        <button style="height:34px;min-width:72px;background:#050505;color:#ffffff;border:0;border-radius:999px;">Done</button>
      </div>
      <p style="margin:0 16px;color:#050505;">Clean single-surface layout.</p>
    </body></html>`;

    const passGate = await runPreReviewGate(
      {
        verify: { html: goodHtml, platform: "web", surface: "docked_sheet" },
        briefSummary: "Align Clear and Done at uniform height on a flat #EAEAEA surface."
      },
      ws,
      mockWorker
    );
    expect(passGate.passed).toBe(true);
    expect(passGate.shortCircuitedAt).toBeNull();
    expect(passGate.stage2Skipped).toBe(false);
    expect(workerCalls).toBe(2); // Both presentation orders evaluated
    expect(passGate.stage2Verdict?.consistent).toBe(true);
  }, 25000);
});
