# Personal Taste Distillation (DPO & LoRA)

Palate runs all core deterministic operations offline at `$0`. When you have accumulated enough verified `(beforeRejected -> afterKept)` trajectories in your local ledger (`.palate/store/palate.db`), you can distill your personal taste into a compact LoRA adapter targeting NVIDIA Nemotron models on Nebius GPU instances and run the resulting adapter locally via MLX or Ollama.

## 1. Zero-CLI Visualizer Readiness & One-Click Export

Open `pnpm dev:visualizer` (`http://localhost:4173`) and switch to `History -> Trajectories`. The docked sheet tracks your passive progress toward the 500-pair distillation threshold, lists your synthesized Owner Taste Axioms (`epistemic: "inferred"`), and exposes a one-click **`Export DPO`** button (`POST /api/palate/distill`) that writes the complete chronological DPO/SFT dataset, health report, and TRL/Axolotl configs directly to `.palate/store/distill/`.

Before you reach 500 verified pairs, Palate keeps hybrid retrieval, synthesized axioms, and acceptance-gated checks active at `$0` (and you can seed your first 8 pairs in 60 seconds using the `Calibrate` tab inside the same sheet).

## 2. CLI Bundle Preparation and Tier 3 Teacher Enrichment

Run `palate distill prepare` from the terminal to export chronological train/validation splits for both DPO preference optimization and SFT structured critique, run dataset health checks, and emit ready-to-run TRL and Axolotl configs:

```bash
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare \
  --out-dir .palate/store/distill \
  --val-ratio 0.15 \
  --base-model nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B
```

Passing `--enrich` automatically routes through Tier 3 (`resolveTier3TeacherWorker`, defaulting to `nebius-nemotron-ultra` on Nebius Token Factory) while strictly enforcing cumulative `PALATE_MAX_SPEND_USD` against SQLite `model_usage`:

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
| `dpo_train.jsonl` | Chronologically earlier active unique DPO preference pairs (`prompt`, `chosen`, `rejected`, `metadata`). |
| `dpo_val.jsonl` | Latest chronological held-out validation pairs (zero future leakage: `max(train.recordedAt) <= min(val.recordedAt)`). |
| `sft_train.jsonl` / `sft_val.jsonl` | Structured critique chat examples (`system`, `user`, `assistant`) for optional SFT warmup. |
| `dataset_health.json` | Pair counts, duplicate/superseded/record_only filter stats, medium/platform/surface breakdown, and dataset health warnings. |
| `trl_dpo_config.yaml` | Ready-to-run TRL `DPOTrainer` LoRA config (`bf16`, `lora_r=16`, `lora_alpha=32`, `beta=0.1`). |
| `axolotl_lora_config.yaml` | Ready-to-run Axolotl DPO LoRA config targeting Nebius GPU nodes. |

## 3. Dataset Health Gates Before Training

Inspect `dataset_health.json` before spending GPU hours:

- **Minimum pair threshold**: Palate warns whenever `totalActiveUniquePairs < 500`. Below 500 verified trajectories, hybrid retrieval plus acceptance-gated checks outperform fine-tuning and cost `$0`.
- **Chronological split**: `chronologicalSplitVerified` must be `true`. Palate never shuffles future taste into the training split.
- **Deduplication and standing**: `superseded` and `record_only` trajectories and duplicate `(prompt, chosen, rejected)` fingerprints are excluded automatically.
- **Redaction**: All exported prompts and summaries pass through `redactText`, stripping local filesystem paths, emails, API tokens, and em dashes.

## 4. Fine-Tune LoRA on Nebius GPU Instances

Copy the generated `.palate/store/distill/` directory to your Nebius GPU instance (for example 1x H100/H200 or B200 node), install TRL or Axolotl, and launch training:

### Option A: TRL `DPOTrainer`

```bash
pip install -U torch transformers peft trl datasets accelerate bitsandbytes
accelerate launch -m trl.scripts.dpo --config trl_dpo_config.yaml
```

### Option B: Axolotl

```bash
pip install -U axolotl
accelerate launch -m axolotl.cli.train axolotl_lora_config.yaml
```

After training completes, evaluate the tuned checkpoint against the held-out `dpo_val.jsonl` split using Palate's zero-leakage causal replay harness (`palate eval`) in both A/B presentation orders before adopting it.

## 5. Export to Local MLX or Ollama ($0 Local Inference)

Once the adapter passes causal replay validation, merge the LoRA weights and run your personal taste critic completely offline. `runSmartTasteReview` detects local loopback Ollama or MLX servers automatically as Tier 1 (`$0`).

### Apple Silicon MLX (`mlx-lm`)

```bash
pip install -U mlx-lm

# Convert and quantize merged checkpoint to 4-bit MLX format
mlx_lm.convert \
  --hf-path ./outputs/palate-taste-dpo-merged \
  --mlx-path ./outputs/palate-taste-mlx-4bit \
  -q --q-bits 4

# Serve locally on loopback (http://127.0.0.1:8080/v1)
mlx_lm.server --model ./outputs/palate-taste-mlx-4bit --port 8080
```

Point Palate at the local MLX server:

```bash
export PALATE_MODEL_PRESET=local-mlx
export PALATE_MODEL_NAME=palate-taste-mlx-4bit
```

### Ollama (`GGUF`)

Convert the merged Hugging Face weights to GGUF (`llama.cpp/convert_hf_to_gguf.py` + `llama-quantize` to `Q4_K_M`), create a `Modelfile`:

```dockerfile
FROM ./palate-taste-q4_k_m.gguf
PARAMETER temperature 0
PARAMETER num_ctx 8192
```

Register and wire into Palate:

```bash
ollama create palate-taste -f Modelfile
export PALATE_MODEL_PRESET=local-ollama
export PALATE_MODEL_NAME=palate-taste
```

Both `local-mlx` and `local-ollama` bind to `127.0.0.1` loopback hosts and run at `$0` external API spend.
