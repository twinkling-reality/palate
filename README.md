# Palate

**Personal Taste Engine for AI Agents & Apps.**

AI memory engines store facts and context. Palate stores, connects, and applies *your* taste silently in the background across your projects, references, installed skills, and real edits, spanning web interfaces, video timelines, audio mixes, technical prose, and extensible custom mediums.

## One-Command Setup

Run `palate init` once inside a workspace (or pass `--global` to initialize your global owner store at `~/.palate/store` / `PALATE_GLOBAL_STORE_DIR`). Palate initializes `.palate/store/palate.db` (gitignored), wires detected coding agents (Claude Code, Cursor, Codex, Antigravity) with timestamped backups, ingests local skills and rules (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*`, `SKILL.md`), backfills local session transcripts read-only, and dissects workspace design tokens automatically:

```bash
pnpm install
pnpm --filter @palate/agent exec tsx src/cli.ts init
```

Preview every action without modifying any files using `--dry-run`, or install the opt-in background watcher daemon (`launchd` on macOS, `systemd --user` on Linux) so Palate keeps learning silently:

```bash
pnpm --filter @palate/agent exec tsx src/cli.ts init --dry-run
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install
```

Open the zero-CLI 3D visual explorer at `http://localhost:4173`:

```bash
pnpm dev:visualizer
```

Requires Node.js `>= 22.15`, `pnpm >= 10`, and Chrome or Chromium for live site dissection, render checks, and deterministic self-repair. Optional `ffmpeg`/`ffprobe` enables real audio LUFS and silence extraction.

## Overview

Static design skills hand every user the same opinions, and raw models converge on generic defaults. Palate sits underneath your agents and creative tools as an autonomous, cross-medium personal taste engine:

- **Layered Global/Project Sovereignty & Context-Conditioned Taste Regimes**: Merges `Global Owner Store` (`PALATE_GLOBAL_STORE_DIR` or `~/.palate/store`) + `Workspace Overlay` (`.palate/store`) + `Public Seed Fixtures` with deterministic precedence (`workspace surface > workspace project > global invariant > public seed`). Classifies observations into open-descriptor Taste Regimes `(medium, productType, polarity, occasion, densityBand)` and promotes Owner Taste Axioms across Bayesian tiers (`quarantined` -> `regime_scoped` -> `global_invariant`) so dark pro-workbench edits never bleed into warm light consumer queries while universal invariants apply everywhere.
- **Deterministic Perceptual Field, Runtime Motion Physics & 5-Signal Hybrid Retrieval**: Computes Gestalt and information-theoretic DOM metrics (`whitespaceRatio`, `quadtreeDensityEntropy`, `xRailCount`/`yRailCount`, `railSnapRatio`, `focalDominanceRatio`, `rmsSalienceContrast`, `typeScaleSpread`, `chromaticAreaRatio`, `bodyMeasureCh`, `lineHeightRatio`), a 16-float `PerceptualVector`, and runtime Chromium CDP motion telemetry (`document.getAnimations()` plus forced `:hover`/`:focus-visible` layout shift). `retrieveBrief` ranks prior trajectories using BM25/IDF, ontology/facet proximity, recency decay, check health, `PerceptualVector` cosine similarity, and cross-regime anti-bleed.
- **Closed-Loop Deterministic Self-Repair (`palate fix`)**: Synthesizes exact minimal patches at `$0` for failing Tier 0 checks (`apca_contrast` hue-preserving OKLCH binary search via `solveIR`, `min_hit_target`, `row_same_size`, `no_em_dash`, `no_middle_dots`, `no_banned_filler`, `typographic_measure_bounds`, `reduced_motion_declared`), defaulting to `--dry-run` unified diffs and re-verifying in live Chromium with atomic backups when `--apply` is passed.
- **Uncertainty-Driven Active Calibration & Subjective-Only Distillation**: Replaces static onboarding with Bradley-Terry Bayesian active learning across 8 continuous taste axes, persisting `taste_posterior` in SQLite alongside 16-float `PerceptualVector` trajectories. `palate distill prepare` partitions Tier 0 `deterministic_fixed` pairs from `subjective_boundary` hard pairs (`subjective_dpo_train.jsonl` / `subjective_dpo_val.jsonl`), and `palate distill train` plans/runs local MLX LoRA or Nebius GPU DPO training gated by both-orders `palate eval` accuracy improvement and `0` cross-regime bleed regression.
- **Invisible Background Flywheel & Automatic 4-Tier Nebius Nemotron Routing**: `palate init`, `palate daemon`, and fail-open agent hooks (`palate hook pre-edit|post-edit|prompt`) capture bounded rolling DOM snapshots, auto-pair rejected vs kept renders, and inject compact `<400`-token briefs. Core deterministic operations run 100% offline at `$0`; when a remote budget (`PALATE_MAX_SPEND_USD > 0`) or local Ollama/MLX runtime is configured, `runSmartTasteReview` (`palate review`) routes Tier 0 (`$0`) -> Tier 1 local or `nebius-nemotron-nano` -> Tier 2 `nebius-nemotron-super` / `Super-VL` -> Tier 3 `nebius-nemotron-ultra`, tracking cumulative spend in SQLite `model_usage`.
- **Living-Instrument 3D Visualizer**: Paste any public `https://...` URL into the dock or invoke `palate bookmarklet` (`?dissect=<url>`) to dissect and inspect live, view quiet **Perceptual field** readouts (separating measured vs inferred metrics), browse **Global invariants** vs **Regime-scoped** Owner Taste Axioms with regime filters, calibrate adaptively across 8 hairline certainty axes, and click `Export DPO` without touching the terminal.

## MCP Integration

`palate init` registers Palate automatically for detected agents, or connect manually to Claude Code, Cursor, Codex, or Antigravity (standalone `"palate"` binary or workspace `tsx` invocation):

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

| Tool | Role |
| --- | --- |
| `palate_get_brief` | Compiles a context-conditioned hybrid task brief with layered store precedence, 5-signal ranked cross-medium trajectories (with `PerceptualVector` similarity and regime anti-bleed), Global vs Regime-scoped Owner Taste Axioms, active checks, and overridden skill claims. |
| `palate_compose` | Composes full visual, typography, layout, component, motion, and voice modules across references and reconciles contrast, grid, and radius seams. |
| `palate_dissect_url` | Measures computed colors, typography, spacing, radii, interactive states, mobile layout, `perceptualField`, 16-float `perceptualVector`, and runtime `motionTelemetry` from a live public URL (optional `useVlm: true` merges inferred semantic fields without saving screenshots). |
| `palate_dissect_file` | Extracts a cross-medium `RenderedObservation` from a local prose (`.md`, `.txt`, `.diff`), timeline (`.fcpxml`, `.edl`), or audio (`.wav`, `.mp3`, `.flac`) file and evaluates medium checks offline. |
| `palate_verify_render` | Verifies a live rendered page in headless Chrome against physical contrast, geometry, perceptual layout, runtime motion, and copy checks. |
| `palate_fix_render` | Runs closed-loop deterministic Tier 0 self-repair against a live URL and local CSS/HTML/Markdown files, defaulting to `dryRun: true` unified diffs and re-verifying in live Chromium when `apply: true` is passed. |
| `palate_record_trajectory` | Appends a web or cross-medium (`timeline_cut`, `audio_mix`, `prose_doc`, `custom`) before/after edit to the workspace or global SQLite ledger, acceptance-gates candidate checks, and links craft principles. |
| `palate_list_graph` | Lists active references, standards, recorded cross-medium trajectories, synthesized Owner Taste Axioms (`quarantined`/`regime_scoped`/`global_invariant`), axiom contradictions, active checks, skill-vs-code conflicts, and craft progression. |

See [docs/mcp.md](docs/mcp.md) for full tool schemas, hook contracts, CLI flags, and automatic tiered Nebius Token Factory + NVIDIA Nemotron / local Ollama / MLX routing.

## CLI

```bash
# One-command onboarding (workspace or --global) and background daemon
pnpm --filter @palate/agent exec tsx src/cli.ts init [--global] [--dry-run] [--skip-agents]
pnpm --filter @palate/agent exec tsx src/cli.ts record --owner-words "..." --before "..." --after "..." [--global]
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install|status|logs|stop [--dry-run] [--interval 15]

# Invisible agent hooks (fail-open, bounded latency)
pnpm --filter @palate/agent exec tsx src/cli.ts hook pre-edit|post-edit|prompt [--dev-url http://localhost:4173]

# Dissect a live site, local repo, local prose / timeline / audio file, or print local browser bookmarklet
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./docs/guide.md
pnpm --filter @palate/agent exec tsx src/cli.ts bookmarklet [--port 4173]

# Compile a regime-aware brief, verify live renders, self-repair Tier 0 defects, or run tiered smart review
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build a docked inspector sheet" --platform web --surface docked_sheet --polarity light --density-band airy
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://localhost:4173 --platform web
pnpm --filter @palate/agent exec tsx src/cli.ts fix --url http://localhost:4173 --files ./styles.css ./index.html [--dry-run] [--apply] [--record]
pnpm --filter @palate/agent exec tsx src/cli.ts review --url http://localhost:4173 --platform web

# Compose modules across references and reconcile seams
pnpm --filter @palate/agent exec tsx src/cli.ts compose --name "Studio" --visual src:linear --typography src:vercel --layout src:linear --components src:cursor --motion src:linear --voice src:granola

# Watch local coding-agent JSONL transcripts read-only (auto-discovers dirs if --dir omitted)
pnpm --filter @palate/agent exec tsx src/cli.ts watch --once

# Run zero-leakage chronological replay or 64-trajectory longitudinal TasteBench ablation
pnpm --filter @palate/agent exec tsx src/cli.ts eval --markdown
pnpm --filter @palate/agent exec tsx src/cli.ts eval --bench --markdown

# Prepare subjective-only DPO/SFT splits and plan/run gated local MLX or Nebius training
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare --out-dir .palate/store/distill
pnpm --filter @palate/agent exec tsx src/cli.ts distill train --backend local-mlx --bundle-dir .palate/store/distill [--dry-run] [--run]

# Export W3C DTCG 2025.10 tokens or flat DPO preference pairs
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
```

## Current Scope

- **Shipped today**: Global/workspace/seed layered store sovereignty with standalone `palate` CLI bin and `--global` commands; context-conditioned Taste Regimes with Bayesian anti-bleed axiom promotion (`quarantined`, `regime_scoped`, `global_invariant`); deterministic Perceptual Field math, 16-float `PerceptualVector` visual retrieval, runtime Chromium CDP motion telemetry, and 5 perceptual/motion acceptance-gated checks; closed-loop Tier 0 deterministic self-repair (`palate fix` and `palate_fix_render`); Bradley-Terry uncertainty-driven active calibration across 8 taste axes with SQLite `taste_posterior` persistence and parametric inline specimens; subjective-only hard-pair distillation partitioning (`subjective_dpo_train.jsonl`/`subjective_dpo_val.jsonl`) and gated local MLX / Nebius trainer (`palate distill train`, `evaluateAndGateAdapterPromotion`); 64-trajectory longitudinal multi-regime `TasteBench` (`palate eval --bench --markdown`); 8-tool MCP server, fail-open hooks, `palate daemon`, automatic 4-tier Nebius Nemotron escalation router with SQLite `model_usage`; real local extractors for `prose_doc`, `timeline_cut`, and `audio_mix`; and the code-split WebGL2 3D visualizer with `?dissect=` bookmarklet support, Perceptual Field readout, Global vs Regime-scoped axioms, adaptive Active Calibration, and one-click `Export DPO`.
- **Open by design**: Additional native DAW, NLE, CAD, 3D, or hardware extractors plug into `MediumAdapterRegistry` without rewriting the core store, retrieval engine, or solver; remote GPU fine-tuning execution remains opt-in and user-triggered via generated scripts and configs.

## Packages

| Package | Responsibility |
| --- | --- |
| `@palate/ir` | Open-descriptor Design IR, backward-compatible `palate.observation/v1` with discriminated cross-medium `ObservationPayload` union, `TasteRegime` classification, `PerceptualFieldMetrics`/`PerceptualVector`/`MotionTelemetry`, `TastePosteriorState`, W3C DTCG `2025.10` export, 4-layer + Facets navigation ontology, and craft vocabulary. |
| `@palate/store` | SQLite WAL append-only ledger with SHA-256 hash chain, global/workspace/seed layered store resolver, 5-signal hybrid `retrieveBrief` ranker with `PerceptualVector` cosine similarity and regime anti-bleed, `taste_posterior` and `model_usage` tables, check auto-narrowing, watcher byte-offset tracking, and DPO JSONL export. |
| `@palate/graph` | Connected design graph, context-conditioned regime fork detection, Bayesian `quarantined`/`regime_scoped`/`global_invariant` Owner Taste Axiom synthesis (`epistemic: "inferred"`), skill-vs-code and axiom-vs-skill contradiction precedence, latest-wins supersession, perceptual distance, and craft progression. |
| `@palate/solver` | OKLCH and APCA contrast math, deterministic Perceptual Field and 16-float `PerceptualVector` math, deterministic Tier 0 patch synthesizer (`repair.ts`), Bradley-Terry active calibration (`activeCalibration.ts`), cubic-bezier/spring kinematics, voice slot grammar, whole-module composition, and pluggable `MediumAdapter` checks. |
| `@palate/dissect` | Multi-viewport + `forcePseudoState` + runtime motion physics headless Chrome URL dissector, real local `prose_doc`/`.fcpxml`/`.edl`/`ffmpeg` audio extractors, repository and skill extractors, read-only SQLite-offset JSONL session watcher with pending snapshot pairing, secret/path redactor, public export sanitizer, and public reference fixtures. |
| `@palate/agent` | Standalone `palate` CLI bin, `palate init` (`--global`), `palate record`, `palate daemon`, invisible hooks, `palate fix`, automatic 4-tier Nebius Nemotron router, hybrid brief compiler, live Chrome verifier, VLM semantic dissector, 64-trajectory `TasteBench` ablation eval, subjective-only DPO distillation and gated MLX/Nebius trainer, `palate bookmarklet`, and 8-tool stdio MCP server. |
| `@palate/visualizer` | Code-split WebGL2 3D chromatic continuum (`Cloud`, `Mosaic`, `Ontology`), paste-a-URL and `?dissect=` bookmarklet live dissection, unboxed system inspection with Perceptual Field readout, isometric layer view, Global vs Regime-scoped axioms, adaptive Bradley-Terry Active Calibration with 8 hairline certainty axes, live composer, and local store controls. |

## Development

```bash
pnpm typecheck
pnpm build
pnpm test
pnpm hygiene
```

## Documentation

- [Architecture](docs/architecture.md)
- [Data Model](docs/data-model.md)
- [Verification and Acceptance-Gated Checks](docs/verification.md)
- [MCP Server and CLI](docs/mcp.md)
- [Personal Taste Distillation (DPO & LoRA)](docs/distillation.md)
- [Contributing](CONTRIBUTING.md)
- [Security and Local Sovereignty](SECURITY.md)

## License

MIT. See [LICENSE](LICENSE).
