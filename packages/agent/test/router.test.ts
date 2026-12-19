import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseRenderedObservation } from "@palate/ir";
import { PalateStore } from "@palate/store";
import { loadPalateWorkspace } from "../src/workspace.js";
import { compileDesignBrief } from "../src/brief.js";
import { runSmartTasteReview, resolveTier3TeacherWorker } from "../src/router.js";
import type { ModelWorker } from "../src/critic.js";

const tempDirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "palate-router-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeProseObs(text: string) {
  return parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:${text.length}`,
    capturedAt: "2026-12-18T12:00:00.000Z",
    context: {
      productType: "technical_docs",
      platform: "docs_prose",
      surface: "release_notes",
      formFactor: "laptop",
      occasion: "review",
      medium: "prose_doc"
    },
    medium: "prose_doc",
    payload: {
      medium: "prose_doc",
      blocks: [{ id: "b1", kind: "paragraph", text }],
      sentenceLengths: [text.split(/\s+/).filter(Boolean).length],
      punctuationCounts: {
        emDash: text.includes("\u2014") ? 1 : 0,
        exclamation: 0,
        middleDot: 0,
        semicolon: 0
      },
      registerCues: []
    }
  });
}

describe("Track C: Tiered Nebius Nemotron escalation router and axiom brief surfacing", () => {
  it("short-circuits at Tier 0 ($0) on deterministic MediumAdapter failure without invoking any model worker", async () => {
    const storeDir = makeDir();
    const ws = loadPalateWorkspace({ storeDir, includeFixtures: false });
    let tier1Calls = 0;

    const fakeTier1: ModelWorker = {
      name: "remote:nebius-nemotron-nano",
      isLocal: false,
      preset: "nebius-nemotron-nano",
      model: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      async completeJson() {
        tier1Calls++;
        throw new Error("Must not be called when Tier 0 fails.");
      }
    };

    const res = await runSmartTasteReview(
      {
        verify: {
          observation: makeProseObs("Padded copy \u2014 breaks no_em_dash immediately."),
          platform: "docs_prose",
          surface: "release_notes"
        },
        briefSummary: "Keep prose plain without em dashes."
      },
      ws,
      { tier1Worker: fakeTier1, maxSpendUsd: 1.0 }
    );

    expect(res.passed).toBe(false);
    expect(res.tierReached).toBe(0);
    expect(res.shortCircuitedAt).toBe("tier0");
    expect(tier1Calls).toBe(0);
    expect(res.totalUsage.estimatedCostUsd).toBe(0);
  });

  it("stops at Tier 1 on high-confidence triage and escalates to Tier 2 only on low confidence or visual ambiguity, logging usage to SQLite", async () => {
    const storeDir = makeDir();
    const ws = loadPalateWorkspace({ storeDir, includeFixtures: false });

    let t1Calls = 0;
    let t2Calls = 0;

    const highConfNano: ModelWorker = {
      name: "remote:nano",
      isLocal: false,
      preset: "nebius-nemotron-nano",
      model: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      async completeJson() {
        t1Calls++;
        return {
          json: {
            verdict: "keep",
            confidence: 0.92,
            visualAmbiguity: false,
            rationale: "Clean concise copy aligned with brief."
          } as never,
          usage: { promptTokens: 200, completionTokens: 40, estimatedCostUsd: 0.00004, latencyMs: 40 }
        };
      }
    };

    const superWorker: ModelWorker = {
      name: "remote:super",
      isLocal: false,
      preset: "nebius-nemotron-super",
      model: "nvidia/nemotron-3-super-120b-a12b",
      async completeJson(input) {
        t2Calls++;
        const firstIsCandidate = input.user.includes("FIRST (candidate)");
        return {
          json: {
            choice: firstIsCandidate ? "FIRST" : "SECOND",
            rationale: "Candidate preserves flat surface restraint."
          } as never,
          usage: { promptTokens: 500, completionTokens: 80, estimatedCostUsd: 0.00035, latencyMs: 120 }
        };
      }
    };

    // High confidence -> stays at Tier 1
    const r1 = await runSmartTasteReview(
      {
        verify: {
          observation: makeProseObs("Plain outcome statement."),
          platform: "docs_prose",
          surface: "release_notes"
        },
        briefSummary: "Write plain short sentences."
      },
      ws,
      { tier1Worker: highConfNano, tier2Worker: superWorker, maxSpendUsd: 0.5 }
    );
    expect(r1.passed).toBe(true);
    expect(r1.tierReached).toBe(1);
    expect(t1Calls).toBe(1);
    expect(t2Calls).toBe(0);

    // Low confidence -> automatically escalates to Tier 2 both-orders Super critique
    const lowConfNano: ModelWorker = {
      ...highConfNano,
      async completeJson() {
        t1Calls++;
        return {
          json: {
            verdict: "abstain",
            confidence: 0.45,
            visualAmbiguity: true,
            rationale: "Layout balance requires deeper visual review."
          } as never,
          usage: { promptTokens: 200, completionTokens: 40, estimatedCostUsd: 0.00004, latencyMs: 45 }
        };
      }
    };

    const r2 = await runSmartTasteReview(
      {
        verify: {
          observation: makeProseObs("Plain outcome statement."),
          platform: "docs_prose",
          surface: "release_notes"
        },
        briefSummary: "Write plain short sentences."
      },
      ws,
      { tier1Worker: lowConfNano, tier2Worker: superWorker, maxSpendUsd: 0.5 }
    );
    expect(r2.passed).toBe(true);
    expect(r2.tierReached).toBe(2);
    expect(t2Calls).toBe(2); // both A/B orders!
    expect(r2.tier2Verdict?.consistent).toBe(true);

    // Verify persistent SQLite model_usage telemetry recorded both tiers
    const store = new PalateStore(storeDir);
    try {
      const summary = store.getModelUsageSummary();
      expect(summary.totalCalls).toBeGreaterThanOrEqual(3);
      expect(summary.remoteSpendUsd).toBeGreaterThan(0.0007);
      expect(summary.byTier.tier1?.calls).toBe(2);
      expect(summary.byTier.tier2?.calls).toBe(1);
    } finally {
      store.close();
    }
  });

  it("enforces PALATE_MAX_SPEND_USD (default $0) and degrades cleanly to Tier 0 when budget is 0 or exhausted", async () => {
    const storeDir = makeDir();
    const ws = loadPalateWorkspace({ storeDir, includeFixtures: false });
    let remoteInvoked = false;

    const remoteWorker: ModelWorker = {
      name: "remote:nano",
      isLocal: false,
      preset: "nebius-nemotron-nano",
      model: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      async completeJson() {
        remoteInvoked = true;
        throw new Error("Should not call remote worker when budget is 0.");
      }
    };

    // Budget = $0 -> clean degrade to Tier 0
    const resZero = await runSmartTasteReview(
      {
        verify: {
          observation: makeProseObs("Plain outcome statement."),
          platform: "docs_prose",
          surface: "release_notes"
        },
        briefSummary: "Plain copy."
      },
      ws,
      { tier1Worker: remoteWorker, maxSpendUsd: 0, skipLocalProbe: true }
    );
    expect(resZero.passed).toBe(true);
    expect(resZero.tierReached).toBe(0);
    expect(resZero.degradedToTier0).toBe(true);
    expect(remoteInvoked).toBe(false);

    // Pre-seed cumulative spend >= cap in SQLite -> Tier 3 teacher worker refuses cleanly
    const store = new PalateStore(storeDir);
    try {
      store.recordModelUsage({
        tier: "tier3",
        preset: "nebius-nemotron-ultra",
        model: "nvidia/Nemotron-3-Ultra-550b-a55b",
        operation: "distill_enrich",
        promptTokens: 5000,
        completionTokens: 1000,
        estimatedCostUsd: 0.5,
        latencyMs: 800,
        isLocal: false
      });
    } finally {
      store.close();
    }

    const tier3Exhausted = resolveTier3TeacherWorker({
      storeDir,
      maxSpendUsd: 0.25,
      apiKey: "test-key"
    });
    expect(tier3Exhausted).toBeNull();

    const tier3Allowed = resolveTier3TeacherWorker({
      storeDir,
      maxSpendUsd: 1.0,
      apiKey: "test-key"
    });
    expect(tier3Allowed).not.toBeNull();
    expect(tier3Allowed!.preset).toBe("nebius-nemotron-ultra");
  });

  it("surfaces synthesized Owner Taste Axioms automatically inside compileDesignBrief", () => {
    const ws = loadPalateWorkspace({ includeLocalStore: false });
    const brief = compileDesignBrief(
      {
        task: "Build a flat docked sheet with crisp technical copy and zero drop shadows",
        platform: "web",
        surface: "docked_sheet",
        polarity: "light"
      },
      ws
    );

    expect(brief.synthesizedAxioms.length).toBeGreaterThanOrEqual(2);
    expect(brief.markdown).toContain("## Synthesized Owner Taste Axioms (Inferred)");
    expect(brief.markdown.includes("\u2014")).toBe(false);
  });
});
