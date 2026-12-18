import { describe, it, expect } from "vitest";
import http from "node:http";
import {
  OpenAICompatModelWorker,
  SpendCapExceededError,
  evaluateSubjectivePairwise,
  type ModelWorker
} from "../src/critic.js";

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
});
