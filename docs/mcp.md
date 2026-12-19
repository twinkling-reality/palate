# MCP Server, Hooks, and CLI

Palate ships one-command setup (`palate init`), a background watcher daemon (`palate daemon`), invisible agent hooks (`palate hook`), a 7-tool stdio Model Context Protocol (MCP) server (`palate mcp`), and a full CLI in `@palate/agent`.

## One-Command Onboarding (`palate init`)

Run `palate init` once inside a workspace to initialize `.palate/store/palate.db`, wire detected coding agents (Claude Code, Cursor, Codex, Antigravity) idempotently with timestamped backups, ingest workspace skill/rule files (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*`, `SKILL.md`), backfill local session transcripts read-only, and dissect workspace design tokens:

```bash
pnpm --filter @palate/agent exec tsx src/cli.ts init --dry-run
pnpm --filter @palate/agent exec tsx src/cli.ts init
```

Optional background daemon (`launchd` user agent on macOS, `systemd --user` unit on Linux) writing logs strictly inside gitignored `.palate/store/daemon.log`:

```bash
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install --interval 15
pnpm --filter @palate/agent exec tsx src/cli.ts daemon status
pnpm --filter @palate/agent exec tsx src/cli.ts daemon logs --lines 50
pnpm --filter @palate/agent exec tsx src/cli.ts daemon stop
```

## Manual MCP Client Configuration

If you pass `--skip-agents` or configure an MCP client manually:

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

## Registered MCP Tools (7 Tools)

| Tool | Purpose | Key inputs |
| --- | --- | --- |
| `palate_get_brief` | Compile a hybrid design brief with the nearest whole reference module, multi-signal ranked `(before -> after)` trajectories across any medium, synthesized Owner Taste Axioms (`epistemic: "inferred"`), active acceptance-gated checks, and skill claims overridden by live code or axioms. | `task`, `medium`, `platform`, `surface`, `productType`, `polarity`, `limitTrajectories` |
| `palate_verify_render` | Run deterministic verification: static IR/copy/source checks plus live headless Chromium CDP render checks (`min_hit_target`, `row_same_size`, `apca_contrast`, `no_em_dash`, `no_middle_dots`, `no_eyebrow_count`, `no_overlapping_text`, `hover_wash_only`, `reduced_motion_declared`, plus active trajectory checks). | `url` or `html`, `sourceCode`, `platform`, `surface`, `isKeptRender` |
| `palate_record_trajectory` | Append a lossless `(beforeRejected -> afterKept)` web or cross-medium trajectory to `.palate/store/palate.db`, synthesize and acceptance-gate candidate checks via `MediumAdapterRegistry`, optionally supersede an older trajectory, and return an optional quiet one-line craft principle note. | `ownerWords`, `beforeSummary`, `afterSummary`, `medium`, `beforeUrl`/`beforeHtml`/`beforePayload`, `afterUrl`/`afterHtml`/`afterPayload`, `craftConceptIds`, `supersedesId` |
| `palate_dissect_url` | Measure a live public URL with headless Chromium CDP (desktop + mobile + `:hover`/`:focus-visible` + CSS vars + reduced motion) into a sanitized `DesignIR`. Set `useVlm: true` to merge inferred semantic hierarchy via a configured VLM (temp screenshot deleted in `finally`). | `url`, `name`, `standing`, `saveToLocalStore`, `useVlm` |
| `palate_dissect_file` | Extract a cross-medium `RenderedObservation` from a local prose (`.md`, `.txt`, `.diff`), timeline (`.fcpxml`, `.edl`), or audio (`.wav`, `.mp3`, `.flac`) file and run deterministic medium checks offline. | `filePath`, `medium`, `surface` |
| `palate_compose` | Compose whole dimension modules across real active references and reconcile cross-module seams deterministically via `@palate/solver`. | `id`, `name`, `visual`, `typography`, `layout`, `components`, `motion`, `voice`, `reconcile` |
| `palate_list_graph` | Inspect active references, standards specs, recorded cross-medium trajectories, synthesized Owner Taste Axioms, axiom contradictions, active acceptance-gated checks, skill-vs-code contradiction counts, and craft vocabulary state. | none |

## Invisible Agent Hooks (`palate hook`)

Agent hooks read hook JSON from stdin or `--payload`, fail open with exit code `0`, and maintain a `<500ms` fast path whenever no local dev server is reachable:

- **`palate hook pre-edit`**: On edits to UI files (`.tsx`, `.jsx`, `.css`, `.scss`, `.html`, `.vue`, `.svelte`), probes `PALATE_DEV_URL` or standard localhost ports (`4173`, `5173`, `3000`, `3001`, `8080`) and records a `pre_edit` DOM snapshot in the bounded `.palate/store/pending-snapshots/` ring buffer.
- **`palate hook post-edit`**: Captures a `post_edit` DOM snapshot; if a human rejection marker is pending from `prompt`, automatically pairs `(before_rejected, after_kept)`, persists the trajectory in `.palate/store/palate.db`, and activates checks via `synthesizeAndGateCheck`.
- **`palate hook prompt`**: Checks for human visual/copy rejection phrasing (marking the latest pre-edit snapshot for pairing), dissects and caches any unseen public `https://...` URL mentioned in the prompt, and prints a compact `<400`-token brief containing top trajectories, Owner Taste Axioms, active checks, and contradiction warnings.

## CLI Reference

```bash
# Onboarding and background daemon
pnpm --filter @palate/agent exec tsx src/cli.ts init [--dry-run] [--skip-agents] [--home-dir <dir>]
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install|status|logs|stop [--dry-run] [--interval 15] [--lines 50]

# Fail-open agent hooks
pnpm --filter @palate/agent exec tsx src/cli.ts hook pre-edit|post-edit|prompt [--payload <json>] [--dev-url <url>] [--json]

# Compile a hybrid brief (web or cross-medium)
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build docked inspector" --platform web --surface docked_sheet --polarity light
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Tighten rough cut pacing" --medium timeline_cut --platform video_timeline

# Deterministic live verification or automatic 4-tier smart review
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://127.0.0.1:4173 --platform web
pnpm --filter @palate/agent exec tsx src/cli.ts review --url http://127.0.0.1:4173 --platform web --surface docked_sheet

# Dissect a live URL, local repo, or local prose / timeline / audio file
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --with-vlm --preset nebius-nemotron-super
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./docs/architecture.md
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./edit/sequence.fcpxml
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./audio/narration.wav

# Watch local coding-agent JSONL transcripts read-only (auto-discovers dirs when --dir omitted)
pnpm --filter @palate/agent exec tsx src/cli.ts watch --once
pnpm --filter @palate/agent exec tsx src/cli.ts watch --interval 15 --git-dir .

# Zero-leakage chronological causal replay evaluation
pnpm --filter @palate/agent exec tsx src/cli.ts eval --markdown
pnpm --filter @palate/agent exec tsx src/cli.ts eval --input ./benchmark.jsonl --out ./report.json

# Prepare DPO + SFT distillation splits, health report, and TRL/Axolotl LoRA configs
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare --out-dir .palate/store/distill

# Export W3C DTCG 2025.10 tokens or flat DPO JSONL pairs
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
```

## Automatic Tiered Nebius Token Factory + NVIDIA Nemotron & Local Workers

All deterministic core operations run offline at `$0`. When a local loopback runtime or a remote spend ceiling is configured, `runSmartTasteReview` escalates automatically across tiers without manual preset switching and persists cumulative spend in SQLite `model_usage`:

| Tier / Preset ID | Provider & Base URL | Default Model | Routing Role & Spend Mode |
| --- | --- | --- | --- |
| Tier 0 (built-in) | Offline local engine | Deterministic `MediumAdapter` + CDP | Always `$0`; short-circuits on failure |
| `local-ollama` / `local-mlx` | Loopback (`127.0.0.1:11434` / `:8080`) | `nemotron-mini` / 4-bit Nemotron Nano | Tier 1 local `$0` triage when running |
| `nebius-nemotron-nano` | Nebius Token Factory (`https://api.tokenfactory.nebius.com/v1`) | `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B` | Tier 1 remote triage (`PALATE_MAX_SPEND_USD` defaults to `0`) |
| `nebius-nemotron-super` | Nebius Token Factory (`https://api.tokenfactory.nebius.com/v1`) | `nvidia/nemotron-3-super-120b-a12b` (VLM: `nvidia/Nemotron-3.5-Super-VL`) | Tier 2 escalation on Tier 1 low confidence/abstain or visual ambiguity |
| `nebius-nemotron-ultra` | Nebius Token Factory (`https://api.tokenfactory.nebius.com/v1`) | `nvidia/Nemotron-3-Ultra-550b-a55b` | Tier 3 offline distillation teacher (`--enrich`) and multi-model eval |

Environment variables:

- `PALATE_MODEL_PRESET`: Override preset selection explicitly when desired.
- `PALATE_NEBIUS_API_KEY` or `PALATE_MODEL_API_KEY`: Bearer token for remote endpoints.
- `PALATE_MODEL_BASE_URL` and `PALATE_MODEL_NAME`: Override preset endpoint or model ID for any OpenAI-compatible server.
- `PALATE_MAX_SPEND_USD`: Hard cumulative USD spend ceiling for non-loopback endpoints (defaults to `0`, cleanly degrading to Tier 0 offline whenever unbudgeted or exhausted).

Before sending any prompt to a worker, Palate strips local filesystem paths, secrets/API tokens, email addresses, and em dashes via `redactText`. Pairwise critiques run both A/B presentation orders and abstain cleanly on disagreement.

See [docs/distillation.md](docs/distillation.md) for DPO/LoRA fine-tuning on Nebius GPU instances and local MLX/Ollama export.
