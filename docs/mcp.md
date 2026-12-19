# MCP Server and Agent Loop

Palate ships a single-command stdio Model Context Protocol (MCP) server and CLI in `@palate/agent`. Coding agents pull a task brief before writing UI or creative outputs, verify live renders or cross-medium observations before asking for review, and log user corrections as before/after trajectories without interrupting autonomous work.

## Connect an MCP Client

Add Palate to your MCP client configuration (Claude Code, Cursor, Codex, or Antigravity):

```json
{
  "mcpServers": {
    "palate": {
      "command": "pnpm",
      "args": ["--filter", "@palate/agent", "exec", "tsx", "src/cli.ts", "mcp"]
    }
  }
}
```

## Registered MCP Tools

| Tool | Purpose | Key inputs |
| --- | --- | --- |
| `palate_get_brief` | Compile a hybrid design brief with the nearest whole reference module, top-K concrete `(before -> after)` trajectories across any medium, active acceptance-gated checks, and skill claims overridden by live code. | `task`, `medium`, `platform`, `surface`, `productType`, `polarity`, `limitTrajectories` |
| `palate_verify_render` | Run deterministic verification: static IR/copy/source checks plus live headless Chromium CDP render checks (`min_hit_target`, `row_same_size`, `apca_contrast`, `no_em_dash`, `no_middle_dots`, `no_eyebrow_count`, `no_overlapping_text`, `hover_wash_only`, `reduced_motion_declared`, plus active trajectory checks). | `url` or `html`, `sourceCode`, `platform`, `surface`, `isKeptRender` |
| `palate_record_trajectory` | Append a lossless `(beforeRejected -> afterKept)` web or cross-medium trajectory to `.palate/store/palate.db`, synthesize and acceptance-gate candidate checks via `MediumAdapterRegistry`, optionally supersede an older trajectory, and return an optional quiet one-line craft principle note. | `ownerWords`, `beforeSummary`, `afterSummary`, `medium`, `beforeUrl`/`beforeHtml`/`beforePayload`, `afterUrl`/`afterHtml`/`afterPayload`, `craftConceptIds`, `supersedesId` |
| `palate_dissect_url` | Measure a live public URL with headless Chromium CDP (desktop + mobile + `:hover`/`:focus-visible` + CSS vars + reduced motion) into a sanitized `DesignIR`. Set `useVlm: true` to merge inferred semantic hierarchy via a configured VLM (temp screenshot deleted in `finally`). | `url`, `name`, `standing`, `saveToLocalStore`, `useVlm` |
| `palate_compose` | Compose whole dimension modules across real active references and reconcile cross-module seams deterministically via `@palate/solver`. | `id`, `name`, `visual`, `typography`, `layout`, `components`, `motion`, `voice`, `reconcile` |
| `palate_list_graph` | Inspect active references, standards specs, recorded cross-medium trajectories, active acceptance-gated checks, skill-vs-code contradiction counts, and craft vocabulary state. | none |

## CLI Commands

Run any operation directly from the terminal:

```bash
# Compile a hybrid brief (web or cross-medium)
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build docked inspector" --platform web --surface docked_sheet --polarity light
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Tighten rough cut pacing" --medium timeline_cut --platform video_timeline

# Verify a live local dev server render in headless Chromium
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://127.0.0.1:4173 --platform web

# Dissect a live public URL (optionally with VLM semantic enrichment)
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --with-vlm --preset nebius-nemotron-super

# Dissect a local repository into your private store
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save

# Watch local coding-agent JSONL session directories read-only (SQLite byte offsets, skips symlinks)
pnpm --filter @palate/agent exec tsx src/cli.ts watch --dir ./sessions --once
pnpm --filter @palate/agent exec tsx src/cli.ts watch --dir ./sessions --interval-ms 2000 --git-dir .

# Run zero-leakage chronological causal replay evaluation
pnpm --filter @palate/agent exec tsx src/cli.ts eval --markdown
pnpm --filter @palate/agent exec tsx src/cli.ts eval --input ./benchmark.jsonl --out ./report.json

# Prepare DPO + SFT distillation splits, health report, and TRL/Axolotl LoRA configs
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare --out-dir .palate/store/distill

# Export W3C DTCG 2025.10 tokens or flat DPO JSONL pairs
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
```

## Opt-In Nebius Token Factory + NVIDIA Nemotron & Local Workers

All deterministic core operations (brief compilation, cross-medium trajectory retrieval, OKLCH/APCA solving, live CDP render verification, causal replay, and local ledger writes) run offline with zero external model calls.

To enable optional multimodal VLM dissection (`dissectUrlWithVlm`), Stage 2 subjective critique (`runPreReviewGate` / `evaluateSubjectivePairwise`), multi-arm ablations, or teacher rationale enrichment, pick a typed preset or set explicit OpenAI-compatible environment variables:

| Preset ID | Provider & Base URL | Default Model | Default Cost Mode |
| --- | --- | --- | --- |
| `nebius-nemotron-nano` | Nebius Token Factory (`https://api.tokenfactory.nebius.com/v1`) | `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B` | Remote (`PALATE_MAX_SPEND_USD` defaults to `0`) |
| `nebius-nemotron-super` | Nebius Token Factory (`https://api.tokenfactory.nebius.com/v1`) | `nvidia/nemotron-3-super-120b-a12b` (VLM: `nvidia/Nemotron-3.5-Super-VL`) | Remote (`PALATE_MAX_SPEND_USD` defaults to `0`) |
| `nebius-nemotron-ultra` | Nebius Token Factory (`https://api.tokenfactory.nebius.com/v1`) | `nvidia/Nemotron-3-Ultra-550b-a55b` | Remote (`PALATE_MAX_SPEND_USD` defaults to `0`) |
| `local-ollama` | Local loopback (`http://127.0.0.1:11434/v1`) | `nemotron-mini` | Local `$0` |
| `local-mlx` | Local loopback (`http://127.0.0.1:8080/v1`) | `mlx-community/NVIDIA-Nemotron-3-Nano-30B-A3B-4bit` | Local `$0` |

Environment variables:

- `PALATE_MODEL_PRESET`: One of the preset IDs above.
- `PALATE_NEBIUS_API_KEY` or `PALATE_MODEL_API_KEY`: Bearer token for remote endpoints.
- `PALATE_MODEL_BASE_URL` and `PALATE_MODEL_NAME`: Override preset endpoint or model ID for any OpenAI-compatible server (vLLM, Ollama, MLX, Nebius Token Factory).
- `PALATE_MAX_SPEND_USD`: Hard USD spend ceiling for non-loopback endpoints (defaults to `0`, blocking unbudgeted remote calls before hitting the network).

Before sending any prompt to a worker, Palate strips local filesystem paths, secrets/API tokens, email addresses, and em dashes via `redactText`. Every worker call returns structured `latencyMs`, `promptTokens`, `completionTokens`, `estimatedCostUsd`, and `fallbackUsed` telemetry. Pairwise critiques run both A/B presentation orders and abstain cleanly on disagreement.

See [docs/distillation.md](docs/distillation.md) for DPO/LoRA fine-tuning on Nebius GPU instances and local MLX/Ollama export.

## Zero-Friction Craft Vocabulary

Palate never interrupts autonomous coding runs with forced quizzes or approval popups. When a human explicitly intervenes and records a trajectory with linked craft concepts via `palate_record_trajectory`, the response includes a single quiet `quietCraftNote` naming the craft principle and its aliases while advancing local craft progress monotonically (`unseen -> met -> guided -> unaided -> explained`).
