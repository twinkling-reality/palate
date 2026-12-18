# MCP Server and Agent Loop

Palate ships a single-command stdio Model Context Protocol (MCP) server and CLI in `@palate/agent`. Coding agents pull a task brief before writing UI code, verify the live rendered page in headless Chrome before asking for review, and log user corrections as before/after trajectories without interrupting autonomous work.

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
| `palate_get_brief` | Compile a hybrid design brief with the nearest whole reference module, top-K concrete `(before -> after)` trajectories, active acceptance-gated checks, and skill claims overridden by live code. | `task`, `platform`, `surface`, `productType`, `polarity`, `limitTrajectories` |
| `palate_verify_render` | Run 3-tier verification: static IR/copy/source checks plus live headless Chromium CDP render checks (`min_hit_target`, `row_same_size`, `apca_contrast`, `no_em_dash`, `no_middle_dots`, `no_eyebrow_count`, `no_overlapping_text`, plus active trajectory checks). | `url` or `html`, `sourceCode`, `platform`, `surface`, `isKeptRender` |
| `palate_record_trajectory` | Append a lossless `(beforeRejected -> afterKept)` trajectory to `.palate/store/palate.db`, synthesize and acceptance-gate candidate checks, optionally supersede an older trajectory, and return an optional quiet one-line craft principle note. | `ownerWords`, `beforeSummary`, `afterSummary`, `beforeUrl`/`beforeHtml`, `afterUrl`/`afterHtml`, `craftConceptIds`, `supersedesId` |
| `palate_dissect_url` | Measure a live public URL with headless Chromium CDP into a sanitized `DesignIR` (tokens, geometry, motion timing, aggregate copy stats; zero downloaded media). | `url`, `name`, `standing`, `saveToLocalStore` |
| `palate_compose` | Compose whole dimension modules across real active references and reconcile cross-module seams deterministically via `@palate/solver`. | `id`, `name`, `visual`, `typography`, `layout`, `components`, `motion`, `voice`, `reconcile` |
| `palate_list_graph` | Inspect active references, standards specs, recorded trajectories, active acceptance-gated checks, skill-vs-code contradiction counts, and craft vocabulary state. | none |

## CLI Commands

Run any operation directly from the terminal:

```bash
# Compile a hybrid brief
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build docked inspector" --platform web --surface docked_sheet --polarity light

# Verify a live local dev server render in headless Chromium
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://127.0.0.1:4173 --platform web

# Dissect a live public URL
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save

# Export W3C DTCG 2025.10 tokens or local DPO JSONL pairs
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
```

## Optional Pluggable Open-Model Worker

All deterministic core operations (brief compilation, trajectory retrieval, OKLCH/APCA solving, live CDP render verification, and local ledger writes) run offline with zero external model calls.

To enable optional subjective pairwise critique (`evaluateSubjectivePairwise`), configure any OpenAI-compatible local server (Ollama, vLLM, MLX) or opt-in remote endpoint with an explicit spend cap:

- `PALATE_MODEL_BASE_URL`: OpenAI-compatible base URL (for example `http://127.0.0.1:11434/v1` for local Ollama).
- `PALATE_MODEL_NAME`: Model identifier served by that endpoint.
- `PALATE_MODEL_API_KEY`: Optional bearer token for remote endpoints.
- `PALATE_MAX_SPEND_USD`: Hard USD spend ceiling for non-loopback endpoints (defaults to `0`, blocking unapproved remote spend).

Before sending any prompt to a worker, Palate strips local filesystem paths and email addresses via `redactText`, evaluates pairwise candidates in both A/B presentation orders, and abstains cleanly when the reversed order disagrees.

## Zero-Friction Craft Vocabulary

Palate never interrupts autonomous coding runs with forced quizzes or approval popups. When a human explicitly intervenes and records a trajectory with linked craft concepts via `palate_record_trajectory`, the response includes a single quiet `quietCraftNote` naming the craft principle and its aliases while advancing local craft progress monotonically (`unseen -> met -> guided -> unaided -> explained`).
