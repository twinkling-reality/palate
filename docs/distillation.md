# Personal Taste Distillation (Subjective-Only DPO & Gated LoRA)

Palate runs all core deterministic operations offline at `$0`. When you have accumulated enough verified `(beforeRejected -> afterKept)` trajectories in your local ledger (`.palate/store/palate.db`), Palate filters out defects already caught by deterministic Tier 0 math so future fine-tuning spends 100% of LoRA capacity strictly on **subjective taste boundaries** without cross-regime bleed.

## 1. Living-Instrument Visualizer Readiness & Adaptive Active Calibration

Open `pnpm dev:visualizer` (`http://localhost:4173`) and switch to `History -> Trajectories`. The docked sheet tracks your passive progress toward the 500-pair distillation threshold, shows live SQLite ledger hash-chain verification, trajectory layer provenance (`workspace`, `global`, `seed`), and expandable inline before/after perceptual **Diff** metrics (`Cosine similarity`, `Whitespace`, `Focal delta`, `$0` posterior alignment), groups synthesized Owner Taste Axioms (`epistemic: "inferred"`) into **Global invariants** vs **Regime-scoped** with a regime filter, provides one-click **`Copy rules`**, and exposes a one-click **`Export DPO`** button (`POST /api/palate/distill`) writing chronological splits and health telemetry directly to `.palate/store/distill/`.

Switch to the **`Calibrate`** tab to run uncertainty-driven Bradley-Terry **Active Calibration** across 8 continuous taste axes (`surfaceSeparation`, `spatialDensity`, `chromaticRestraint`, `typographicContrast`, `cornerGeometry`, `hierarchySharpness`, `motionPhysics`, `voiceTerseness`). Each axis displays its learned directional leaning alongside its 2px hairline certainty bar, supports keyboard shortcuts (`A`, `B`, `S` to skip) plus one-click **`Copy CSS`** token synthesis, updates the Gaussian posterior persisted in SQLite `taste_posterior` (`GET /api/palate/calibration/next`, `POST /api/palate/calibrate`), and records a lossless trajectory carrying a computed 16-float `PerceptualVector`. Switch to the **`Theme`** tab to preview Light and Dark themes synthesized live from the calibrated posterior with workspace-derived accents, measured APCA contrast (`bodyLc`, `secondaryLc`), and one-click `Copy CSS`, `Copy Tailwind`, and `Copy DTCG` export. From the CLI, run `palate tokens --format css|tailwind-v4|dtcg`; to move your calibrated posterior and sanitized trajectories across machines, run `palate bundle export --out taste.bundle.json --include-posterior` and `palate bundle import taste.bundle.json --global`.

## 2. Subjective-Only Hard-Pair Partitioning (`palate distill prepare`)

`prepareDistillationBundle` (`packages/agent/src/distill.ts`) evaluates Tier 0 deterministic checks (`DEFAULT_MEDIUM_REGISTRY`) across candidate trajectories and partitions every active unique pair into:

- **`deterministic_fixed`**: Pairs where at least one Tier 0 deterministic check already fails on `beforeRejected` and passes on `afterKept`. These remain enforced deterministically at `$0` by `palate verify` and `palate fix` rather than consuming LoRA capacity.
- **`subjective_boundary`**: Pairs where deterministic Tier 0 checks do not separate the choice (true subjective visual, compositional, typographic, or tonal boundaries). Written chronologically into `subjective_dpo_train.jsonl` and `subjective_dpo_val.jsonl`.

```bash
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare \
  --out-dir .palate/store/distill \
  --val-ratio 0.15 \
  --base-model nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B
```

Passing `--enrich` routes through Tier 3 (`resolveTier3TeacherWorker`, defaulting to `nebius-nemotron-ultra` on Nebius Token Factory) while strictly enforcing cumulative `PALATE_MAX_SPEND_USD` against SQLite `model_usage`:

```bash
PALATE_NEBIUS_API_KEY=... \
PALATE_MAX_SPEND_USD=1.00 \
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare \
  --out-dir .palate/store/distill \
  --enrich
```

Generated files inside `.palate/store/distill/` (gitignored on your machine):

| File | Purpose |
| --- | --- |
| `subjective_dpo_train.jsonl` | Chronologically earlier subjective-boundary DPO pairs (`pairBucket: "subjective_boundary"`), excluding Tier 0 deterministic defects. |
| `subjective_dpo_val.jsonl` | Latest chronological held-out subjective-boundary validation pairs (`max(train.recordedAt) <= min(val.recordedAt)`). |
| `dpo_train.jsonl` / `dpo_val.jsonl` | Full chronological active unique DPO splits (annotated with `regimeKey`, `pairBucket`, and `separatingTier0Checks`). |
| `sft_train.jsonl` / `sft_val.jsonl` | Structured critique chat examples (`system`, `user`, `assistant`) for optional SFT warmup. |
| `dataset_health.json` | Pair counts, `deterministicFixedCount`, `subjectiveBoundaryCount`, `subjectivePairRatio`, `byRegime` / `subjectiveByRegime` balance distribution, and anti-bleed coverage warnings. |
| `trl_dpo_config.yaml` | Ready-to-run TRL `DPOTrainer` LoRA config targeting `subjective_dpo_train.jsonl` / `subjective_dpo_val.jsonl`. |
| `axolotl_lora_config.yaml` | Ready-to-run Axolotl DPO LoRA config targeting Nebius GPU nodes. |

## 3. Dataset Health Gates Before Training

Inspect `dataset_health.json` before spending GPU hours:

- **Minimum pair threshold**: Palate warns whenever `totalActiveUniquePairs < 500`. Below 500 verified trajectories, 5-signal hybrid retrieval plus acceptance-gated checks and `palate fix` run locally at `$0`.
- **Subjective ratio**: Warns when 100% of pairs are `deterministic_fixed` or when `subjectivePairRatio < 0.25`.
- **Regime anti-bleed coverage**: Warns when a dataset covers only a single taste regime or when one regime exceeds `80%` of total pairs, risking cross-regime preference bleed.
- **Chronological split & redaction**: `chronologicalSplitVerified` and `subjectiveChronologicalSplitVerified` enforce zero future leakage, and `redactText` strips local filesystem paths, emails, API tokens, and em dashes.

## 4. Gated Local MLX & Nebius GPU Trainer (`palate distill train`)

`palate distill train` (`packages/agent/src/train.ts`) probes the local Python runtime via bounded `execFile` calls (`probeMlxEnvironment`) to adapt automatically across modern (`python3 -m mlx_lm lora --num-layers ... --fine-tune-type lora` on `mlx-lm >= 0.22`) and legacy (`python3 -m mlx_lm.lora --lora-layers ...`) CLI conventions, defaults to `--dry-run` (zero file writes and zero subprocess launches unless `--run` is explicitly passed), and validates non-empty splits and `mlx_lm` availability before touching disk on `--run`:

```bash
# Preview exact probed mlx_lm arguments (invoked via execFile, never shell strings)
pnpm --filter @palate/agent exec tsx src/cli.ts distill train \
  --backend local-mlx \
  --bundle-dir .palate/store/distill

# Execute local Apple Silicon MLX LoRA training over subjective_dpo_train.jsonl
pnpm --filter @palate/agent exec tsx src/cli.ts distill train \
  --backend local-mlx \
  --bundle-dir .palate/store/distill \
  --run

# Generate executable Nebius GPU TRL DPO launch script (nebius_train_dpo.sh + manifest)
pnpm --filter @palate/agent exec tsx src/cli.ts distill train \
  --backend nebius-script \
  --bundle-dir .palate/store/distill \
  --run
```

## 5. Mandatory Both-Orders Adapter Promotion Gate (`evaluateAndGateAdapterPromotion`)

Before adopting any fine-tuned adapter, `evaluateAndGateAdapterPromotion` (`packages/agent/src/train.ts`) evaluates **Base vs Candidate Adapter** through `runCausalReplayEval` (`palate eval`) on the chronological validation split in both A/B presentation orders (`evaluateSubjectivePairwise`) AND runs cross-regime anti-bleed probes across incompatible taste regimes:

- **Promotion requirement 1**: Candidate held-out accuracy strictly improves over the base model (`accuracyDelta > 0`).
- **Promotion requirement 2**: Cross-regime bleed regression is strictly `0` (`candidateBleedCount <= baseBleedCount`).

If either check fails, promotion is rejected automatically with explicit diagnostic reasons. Only passing adapters write a `promoted_adapter.json` manifest and can be served locally on `127.0.0.1` via MLX (`PALATE_MODEL_PRESET=local-mlx`) or Ollama (`PALATE_MODEL_PRESET=local-ollama`) at `$0` external API spend.
