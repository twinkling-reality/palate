import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parsePreferenceTrajectory, type PreferenceTrajectory } from "@palate/ir";
import { prepareDistillationBundle, type ModelWorker } from "../src/index.js";
import { runCli } from "../src/cli.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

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
  recordedAt: string,
  standing: PreferenceTrajectory["standing"],
  medium: "web_dom" | "audio_mix" | "prose_doc",
  beforeSummary: string,
  afterSummary: string,
  ownerWords: string
): PreferenceTrajectory {
  return parsePreferenceTrajectory({
    schemaVersion: "palate.trajectory/v1",
    id,
    recordedAt,
    source: { kind: "owner_correction", confidence: 0.95 },
    context: {
      productType: "studio_tool",
      platform: medium === "web_dom" ? "web" : medium === "audio_mix" ? "audio_daw" : "docs_prose",
      surface: "primary",
      formFactor: "laptop",
      occasion: "review",
      medium
    },
    beforeRejected: null,
    afterKept: null,
    beforeSummary,
    afterSummary,
    diff: null,
    ownerWords,
    scope: { level: "platform", platform: medium === "web_dom" ? "web" : medium },
    ontologyTags: ["layout.grouping"],
    craftConceptIds: [],
    standing,
    supersededBy: standing === "superseded" ? "traj:newer" : null,
    synthesizedChecks: []
  });
}

describe("@palate/agent DPO and LoRA distillation preparation pipeline", () => {
  it("filters superseded/duplicate entries, splits chronologically with zero leakage, flags <500 pairs, enriches rationales, and writes TRL + Axolotl configs", async () => {
    const outDir = makeTempDir("palate-distill-test-");

    const trajectories: PreferenceTrajectory[] = [
      makeTraj("traj:d1", "2026-12-01T10:00:00.000Z", "active", "web_dom", "Modal dimmed page.", "Flat white side sheet.", "Open details beside canvas."),
      makeTraj("traj:d2", "2026-12-02T10:00:00.000Z", "active", "audio_mix", "Hot -10 LUFS mix.", "Calibrated -16 LUFS mix.", "Target -16 LUFS loudness."),
      // Duplicate content of d2 under a different id -> must be deduplicated
      makeTraj("traj:d2-dup", "2026-12-02T11:00:00.000Z", "active", "audio_mix", "Hot -10 LUFS mix.", "Calibrated -16 LUFS mix.", "Target -16 LUFS loudness."),
      // Superseded -> must be filtered out
      makeTraj("traj:d3-old", "2026-12-03T10:00:00.000Z", "superseded", "web_dom", "Old border.", "New border.", "Superseded rule."),
      // record_only -> must be filtered out
      makeTraj("traj:d4-rec", "2026-12-04T10:00:00.000Z", "record_only", "web_dom", "Archive before.", "Archive after.", "Historical archive."),
      makeTraj("traj:d5", "2026-12-05T10:00:00.000Z", "active", "prose_doc", "Verbose marketing copy.", "Plain direct sentences.", "Cut filler words."),
      makeTraj("traj:d6", "2026-12-06T10:00:00.000Z", "active", "web_dom", "Mixed toolbar heights.", "Uniform 34px toolbar.", "Keep row buttons equal height.")
    ];

    let enrichCalls = 0;
    const mockTeacher: ModelWorker = {
      name: "mock:nemotron-ultra",
      isLocal: true,
      async completeJson() {
        enrichCalls++;
        return {
          json: {
            critiqueRationale: "The kept state obeys spatial and perceptual restraint from the owner note."
          } as never,
          usage: { promptTokens: 180, completionTokens: 32, estimatedCostUsd: 0, latencyMs: 6 }
        };
      }
    };

    const result = await prepareDistillationBundle(trajectories, {
      outDir,
      valRatio: 0.25,
      baseModel: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
      teacherWorker: mockTeacher
    });

    expect(result.health.totalActiveUniquePairs).toBe(4);
    expect(result.health.filteredOut.superseded).toBe(1);
    expect(result.health.filteredOut.recordOnly).toBe(1);
    expect(result.health.filteredOut.duplicates).toBe(1);
    expect(result.health.trainCount).toBe(3);
    expect(result.health.valCount).toBe(1);
    expect(result.health.chronologicalSplitVerified).toBe(true);
    expect(result.health.warnings.some((w) => w.includes("500"))).toBe(true);
    expect(result.health.byMedium).toEqual({ web_dom: 2, audio_mix: 1, prose_doc: 1 });
    expect(enrichCalls).toBe(4);

    // Check chronological order (val must strictly be the latest item: traj:d6)
    const trainDpoLines = readFileSync(join(outDir, "dpo_train.jsonl"), "utf8").trim().split("\n");
    const valDpoLines = readFileSync(join(outDir, "dpo_val.jsonl"), "utf8").trim().split("\n");
    expect(trainDpoLines).toHaveLength(3);
    expect(valDpoLines).toHaveLength(1);
    const valItem = JSON.parse(valDpoLines[0]!) as { metadata: { trajectoryId: string; recordedAt: string } };
    expect(valItem.metadata.trajectoryId).toBe("traj:d6");

    const sftTrainLines = readFileSync(join(outDir, "sft_train.jsonl"), "utf8").trim().split("\n");
    expect(sftTrainLines).toHaveLength(3);
    const sftSample = JSON.parse(sftTrainLines[0]!) as { messages: Array<{ role: string; content: string }> };
    expect(sftSample.messages.map((m) => m.role)).toEqual(["system", "user", "assistant"]);
    expect(sftSample.messages[2]!.content).toContain("spatial and perceptual restraint");

    // Check TRL and Axolotl YAML configs exist and reference Nemotron base model with zero em dashes
    const trlYaml = readFileSync(join(outDir, "trl_dpo_config.yaml"), "utf8");
    const axolotlYaml = readFileSync(join(outDir, "axolotl_lora_config.yaml"), "utf8");
    expect(trlYaml).toContain("nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B");
    expect(trlYaml).toContain("dpo_train.jsonl");
    expect(trlYaml.includes("\u2014")).toBe(false);
    expect(axolotlYaml).toContain("nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B");
    expect(axolotlYaml).toContain("lora_r: 16");
    expect(axolotlYaml.includes("\u2014")).toBe(false);
    expect(existsSync(join(outDir, "dataset_health.json"))).toBe(true);
  });

  it("executes palate distill prepare CLI cleanly", async () => {
    const outDir = makeTempDir("palate-distill-cli-");
    const cliRes = await runCli(["distill", "prepare", "--out-dir", outDir], {
      repoRoot: REPO_ROOT
    });
    expect(cliRes.exitCode).toBe(0);
    const parsed = JSON.parse(cliRes.stdout) as { health: { totalActiveUniquePairs: number } };
    expect(parsed.health.totalActiveUniquePairs).toBeGreaterThanOrEqual(8);
    expect(existsSync(join(outDir, "dpo_train.jsonl"))).toBe(true);
    expect(existsSync(join(outDir, "sft_train.jsonl"))).toBe(true);
    expect(existsSync(join(outDir, "trl_dpo_config.yaml"))).toBe(true);
    expect(existsSync(join(outDir, "axolotl_lora_config.yaml"))).toBe(true);
  });
});
