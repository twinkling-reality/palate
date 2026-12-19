# MCP Server, Hooks, and CLI

Palate ships one-command setup (`palate init [--global]`), read-only diagnostics (`palate doctor`), posterior-driven token synthesis (`palate tokens`), live perceptual diff and `$0` alignment scoring (`palate diff`), portable sanitized taste bundles (`palate bundle`), a context-conditioned rule compiler (`palate export-rules`), a background watcher daemon (`palate daemon`), invisible agent hooks (`palate hook`), closed-loop Tier 0 self-repair (`palate fix`), an 11-tool stdio Model Context Protocol (MCP) server (`palate mcp`), and a standalone buildable CLI binary (`"bin": { "palate": "./dist/cli.js" }`) verified outside the monorepo in `@palate/agent`.

## One-Command Onboarding (`palate init`)

Run `palate init` once inside a workspace (or pass `--global` to initialize `~/.palate/store` / `PALATE_GLOBAL_STORE_DIR`) to initialize `.palate/store/palate.db`, wire detected coding agents (Claude Code, Cursor, Codex, Antigravity) idempotently with timestamped backups, ingest workspace skill/rule files (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*`, `SKILL.md`), backfill local session transcripts read-only, and dissect workspace design tokens:

```bash
pnpm --filter @palate/agent exec tsx src/cli.ts init --dry-run
pnpm --filter @palate/agent exec tsx src/cli.ts init
pnpm --filter @palate/agent exec tsx src/cli.ts init --global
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

## Registered MCP Tools (11 Tools)

| Tool | Purpose | Key inputs |
| --- | --- | --- |
| `palate_get_brief` | Compile a context-conditioned hybrid design brief across layered stores (`workspace surface > workspace project > global invariant > public seed`) with 5-signal ranked cross-medium trajectories (`PerceptualVector` cosine + regime anti-bleed), certainty-weighted posterior reference ranking (`scoreDesignIRAgainstPosterior`), Global vs Regime-scoped Owner Taste Axioms (`epistemic: "inferred"`), learned 8-axis posterior signature (`[inferred]` when calibrated), active checks, and overridden skill claims. | `task`, `medium`, `platform`, `surface`, `productType`, `polarity`, `occasion`, `densityBand`, `includeCrossRegime`, `limitTrajectories` |
| `palate_verify_render` | Run deterministic verification: static IR/copy/source checks plus live headless Chromium CDP render checks (including `perceptualField`, `motionTelemetry`, `visual_hierarchy_separation`, `alignment_rail_discipline`, `whitespace_breathing_room`, `typographic_measure_bounds`, `motion_zero_layout_shift`, and active trajectory checks). | `url` or `html`, `sourceCode`, `platform`, `surface`, `isKeptRender` |
| `palate_diff_renders` | Compare before and after live URLs, HTML snippets, observation JSONs, or cross-medium files deterministically at `$0`: returns `PerceptualVector` cosine similarity, `PerceptualField` and hover-shift deltas, check regressions vs improvements, and Bradley-Terry posterior alignment probability (`record: true` persists verified improvements). | `before`/`beforeHtml`, `after`/`afterHtml`, `platform`, `surface`, `record`, `ownerWords` |
| `palate_fix_render` | Run closed-loop AST Tier 0 deterministic self-repair against a live URL and local CSS/JSX/TSX/Tailwind/HTML/Markdown files, dynamically merging scoped workspace checks (`resolveFixWebChecks`) alongside baseline physical invariants across all 22 Tailwind color families, transitive `var(--*)` chains, and CSS Nesting. Defaults to `dryRun: true` unified diffs; `apply: true` creates atomic backups and re-verifies in live Chromium. | `url`, `files`, `apply`, `record`, `maxIterations`, `platform`, `surface` |
| `palate_export_tokens` | Synthesize APCA-reconciled design tokens from the calibrated 8-axis `TastePosteriorState` (falling back to the neutral prior when uncalibrated) as CSS custom properties, Tailwind v4 `@theme`, W3C DTCG `2025.10`, or full JSON. | `format`, `polarity`, `sourceId`, `accentHex`, `name` |
| `palate_record_trajectory` | Append a lossless `(beforeRejected -> afterKept)` web or cross-medium trajectory to the workspace or global SQLite ledger, synthesize and acceptance-gate candidate checks via `MediumAdapterRegistry`, optionally supersede an older trajectory, and return an optional quiet one-line craft principle note. | `ownerWords`, `beforeSummary`, `afterSummary`, `medium`, `polarity`, `densityBand`, `global`, `beforeUrl`/`beforeHtml`/`beforePayload`, `afterUrl`/`afterHtml`/`afterPayload`, `craftConceptIds`, `supersedesId` |
| `palate_dissect_url` | Measure a live public URL with headless Chromium CDP (desktop + mobile + `:hover`/`:focus-visible` + CSS vars + reduced motion + `perceptualField` + 16-float `perceptualVector` + `motionTelemetry`) into a sanitized `DesignIR`. Set `useVlm: true` to merge inferred semantic fields via a configured VLM (temp screenshot deleted in `finally`). | `url`, `name`, `standing`, `saveToLocalStore`, `useVlm` |
| `palate_dissect_file` | Extract a cross-medium `RenderedObservation` from a local prose (`.md`, `.txt`, `.diff`), timeline (`.fcpxml`, `.edl`), or audio (`.wav`, `.mp3`, `.flac`) file and run deterministic medium checks offline. | `filePath`, `medium`, `surface` |
| `palate_compose` | Compose whole dimension modules across real active references and reconcile cross-module seams deterministically via `@palate/solver`. | `id`, `name`, `visual`, `typography`, `layout`, `components`, `motion`, `voice`, `reconcile` |
| `palate_list_graph` | Inspect active references, standards specs, recorded cross-medium trajectories, synthesized Owner Taste Axioms (`quarantined`/`regime_scoped`/`global_invariant`), axiom contradictions, active acceptance-gated checks, skill-vs-code contradiction counts, and craft vocabulary state. | none |
| `palate_doctor` | Inspect read-only local Palate health: workspace and global SQLite SHA-256 hash-chain validity, active regimes, 8-axis posterior certainty, Chromium/`ffmpeg`/Ollama/MLX reachability, detected coding agent wiring, cumulative remote spend vs `PALATE_MAX_SPEND_USD`, and remediation notes. | `homeDir`, `globalStoreDir`, `skipLocalProbe` |

## Invisible Agent Hooks (`palate hook`)

Agent hooks read hook JSON from stdin or `--payload`, fail open with exit code `0`, and maintain a `<500ms` fast path whenever no local dev server is reachable:

- **`palate hook pre-edit`**: On edits to UI files (`.tsx`, `.jsx`, `.css`, `.scss`, `.html`, `.vue`, `.svelte`), probes `PALATE_DEV_URL` or standard localhost ports (`4173`, `5173`, `3000`, `3001`, `8080`) and records a `pre_edit` DOM snapshot in the bounded `.palate/store/pending-snapshots/` ring buffer.
- **`palate hook post-edit`**: Captures a `post_edit` DOM snapshot; if a human rejection marker is pending from `prompt`, automatically pairs `(before_rejected, after_kept)`, persists the trajectory in `.palate/store/palate.db`, and activates checks via `synthesizeAndGateCheck`.
- **`palate hook prompt`**: Checks for human visual/copy rejection phrasing (marking the latest pre-edit snapshot for pairing), dissects and caches any unseen public `https://...` URL mentioned in the prompt, and prints a compact `<400`-token brief containing top trajectories, Owner Taste Axioms, active checks, and contradiction warnings.

## CLI Reference

```bash
# Onboarding (workspace or --global), read-only diagnostics, direct recording, and background daemon
pnpm --filter @palate/agent exec tsx src/cli.ts init [--global] [--dry-run] [--skip-agents] [--home-dir <dir>]
pnpm --filter @palate/agent exec tsx src/cli.ts doctor [--json] [--home-dir <dir>] [--global-store-dir <dir>] [--skip-local-probe]
pnpm --filter @palate/agent exec tsx src/cli.ts record --owner-words "..." --before "..." --after "..." [--global] [--polarity light|dark] [--density-band airy|dense]
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install|status|logs|stop [--dry-run] [--interval 15] [--lines 50]

# Fail-open agent hooks
pnpm --filter @palate/agent exec tsx src/cli.ts hook pre-edit|post-edit|prompt [--payload <json>] [--dev-url <url>] [--json]

# Compile a context-conditioned hybrid brief (web or cross-medium)
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build docked inspector" --platform web --surface docked_sheet --polarity light --density-band airy
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Tighten rough cut pacing" --medium timeline_cut --platform video_timeline

# Deterministic live verification, perceptual diff, Tier 0 closed-loop self-repair, or automatic 4-tier smart review
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://127.0.0.1:4173 --platform web
pnpm --filter @palate/agent exec tsx src/cli.ts diff --before ./before.html --after ./after.html [--fail-on-regression] [--record --owner-words "..."] [--json] [--markdown]
pnpm --filter @palate/agent exec tsx src/cli.ts fix --url http://127.0.0.1:4173 --files ./styles.css ./index.html [--dry-run] [--apply] [--record]
pnpm --filter @palate/agent exec tsx src/cli.ts review --url http://127.0.0.1:4173 --platform web --surface docked_sheet

# Dissect a live URL, local repo, local prose / timeline / audio file, or generate local bookmarklet
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --with-vlm --preset nebius-nemotron-super
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./docs/architecture.md
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./edit/sequence.fcpxml
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./audio/narration.wav
pnpm --filter @palate/agent exec tsx src/cli.ts bookmarklet [--port 4173]

# Watch local coding-agent JSONL transcripts read-only (auto-discovers dirs when --dir omitted)
pnpm --filter @palate/agent exec tsx src/cli.ts watch --once
pnpm --filter @palate/agent exec tsx src/cli.ts watch --interval 15 --git-dir .

# Zero-leakage chronological causal replay or 64-trajectory TasteBench ablation with CI regression gates
pnpm --filter @palate/agent exec tsx src/cli.ts eval --markdown
pnpm --filter @palate/agent exec tsx src/cli.ts eval --bench --markdown --assert-gates

# Prepare subjective-only DPO + SFT splits and plan/run gated local MLX or Nebius training
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare --out-dir .palate/store/distill
pnpm --filter @palate/agent exec tsx src/cli.ts distill train --backend local-mlx --bundle-dir .palate/store/distill [--dry-run] [--run]
pnpm --filter @palate/agent exec tsx src/cli.ts distill train --backend nebius-script --bundle-dir .palate/store/distill [--dry-run] [--run]

# Export posterior-synthesized tokens, W3C DTCG 2025.10 tokens, flat DPO pairs, context-conditioned rules, or portable sanitized bundles
pnpm --filter @palate/agent exec tsx src/cli.ts tokens --format css|tailwind-v4|dtcg|json [--polarity light|dark] [--source <srcId>] [--accent <#hex>] [--out <path>]
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
pnpm --filter @palate/agent exec tsx src/cli.ts export-rules --format agents-md|cursor-mdc|claude-md|markdown [--regime <key>] [--polarity light|dark] [--density-band airy|dense] [--out <path>]
pnpm --filter @palate/agent exec tsx src/cli.ts bundle export --out taste.bundle.json [--regime <key>] [--include-posterior] [--json]
pnpm --filter @palate/agent exec tsx src/cli.ts bundle import taste.bundle.json [--global] [--dry-run] [--json]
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

- `PALATE_GLOBAL_STORE_DIR`: Override default global owner store path (`~/.palate/store`).
- `PALATE_MODEL_PRESET`: Override preset selection explicitly when desired.
- `PALATE_NEBIUS_API_KEY` or `PALATE_MODEL_API_KEY`: Bearer token for remote endpoints.
- `PALATE_MODEL_BASE_URL` and `PALATE_MODEL_NAME`: Override preset endpoint or model ID for any OpenAI-compatible server.
- `PALATE_MAX_SPEND_USD`: Hard cumulative USD spend ceiling for non-loopback endpoints (defaults to `0`, cleanly degrading to Tier 0 offline whenever unbudgeted or exhausted).

Before sending any prompt to a worker, Palate strips local filesystem paths, secrets/API tokens, email addresses, and em dashes via `redactText`. Pairwise critiques run both A/B presentation orders and abstain cleanly on disagreement.

See [docs/distillation.md](docs/distillation.md) for subjective-only DPO/LoRA fine-tuning, gated local MLX / Nebius training, and adapter promotion checks.
