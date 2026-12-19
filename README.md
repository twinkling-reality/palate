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
- **Closed-Loop AST Deterministic Self-Repair (`palate fix`)**: Parses stylesheets and components with zero-dependency lossless CSS and JSX/TSX AST engines (`cssAst.ts`, `jsxAst.ts`) and full 22-family Tailwind APCA math (`tailwindPalette.ts`), resolving transitive `var(--*)` chains, CSS Nesting (`&:hover`), `@media`/`@layer`, arbitrary `text-[#hex]`, and dynamic class helpers (`cn`/`clsx`/`twMerge`/`cva`) without mutating comments or plain strings. Dynamically merges scoped workspace checks (strictest `minLc` and `minHitTargetPx` win) alongside baseline physical invariants (`apca_contrast`, `min_hit_target`, `row_same_size`, `motion_zero_layout_shift`, `hover_wash_only`, `no_em_dash`, `no_middle_dots`, `no_banned_filler`, `typographic_measure_bounds`, `reduced_motion_declared`), defaulting to `--dry-run` unified diffs and re-verifying in live Chromium with atomic backups when `--apply` is passed.
- **Diagnostics, Portable Sanitized Bundles & Rule Compiler (`palate doctor`, `palate bundle`, `palate export-rules`)**: Verifies workspace and global SQLite SHA-256 hash-chain integrity, Chromium/`ffmpeg`/Ollama/MLX availability, read-only coding agent wiring, active regimes, 8-axis posterior certainty, and cumulative spend vs `PALATE_MAX_SPEND_USD`. Exports/imports redacted, SHA-256-verified `palate.bundle/v1` taste bundles idempotently and compiles context-conditioned rules (`agents-md`, `cursor-mdc`, `claude-md`, `markdown`) with explicit `[measured]` vs `[inferred]` labels and zero cross-regime bleed.
- **Uncertainty-Driven Active Calibration, Posterior Theme Synthesis & Subjective-Only Distillation**: Replaces static onboarding with Bradley-Terry Bayesian active learning across 8 continuous taste axes, persisting `taste_posterior` in SQLite alongside 16-float `PerceptualVector` trajectories. Closed-loop `synthesizeThemeFromPosterior` (`palate tokens`, `palate_export_tokens`, and visualizer `Copy CSS`) turns the calibrated posterior into APCA-reconciled CSS custom properties, Tailwind v4 `@theme` blocks, or W3C DTCG `2025.10` tokens, while `compileDesignBrief` injects the learned 8-axis signature (`[inferred]`) into agent briefs. `palate distill prepare` partitions Tier 0 `deterministic_fixed` pairs from `subjective_boundary` hard pairs (`subjective_dpo_train.jsonl` / `subjective_dpo_val.jsonl`), and `palate distill train` plans/runs local MLX LoRA or Nebius GPU DPO training gated by both-orders `palate eval` accuracy improvement and `0` cross-regime bleed regression.
- **Live Perceptual Diff & `$0` Posterior Alignment (`palate diff`, `palate_diff_renders`)**: Compares before and after live URLs, HTML files, observation JSONs, or cross-medium local files deterministically at `$0`, reporting 16-float `PerceptualVector` cosine similarity, `PerceptualField` and `:hover` layout-shift deltas, check regressions vs improvements (`--fail-on-regression`), and Bradley-Terry posterior alignment probability `P(after > before | posterior)`, with `--record` persisting verified improvements and acceptance-gated checks.
- **Invisible Background Flywheel & Automatic 4-Tier Nebius Nemotron Routing**: `palate init`, `palate daemon`, and fail-open agent hooks (`palate hook pre-edit|post-edit|prompt`) capture bounded rolling DOM snapshots, auto-pair rejected vs kept renders, and inject compact `<400`-token briefs. Core deterministic operations run 100% offline at `$0`; when a remote budget (`PALATE_MAX_SPEND_USD > 0`) or local Ollama/MLX runtime is configured, `runSmartTasteReview` (`palate review`) routes Tier 0 (`$0`) -> Tier 1 local or `nebius-nemotron-nano` -> Tier 2 `nebius-nemotron-super` / `Super-VL` -> Tier 3 `nebius-nemotron-ultra`, tracking cumulative spend in SQLite `model_usage`.
- **Living-Instrument 3D Visualizer**: Paste any public `https://...` URL into the dock or invoke `palate bookmarklet` (`?dissect=<url>`) to dissect and inspect live, view quiet **Perceptual field** readouts (separating measured vs inferred metrics), inspect trajectory layer provenance (`workspace`, `global`, `seed`), inline before/after **Diff** perceptual telemetry (`Cosine similarity`, `Whitespace`, `Focal delta`, `$0` posterior alignment), and live ledger chain status, copy regime-scoped rules in one click, browse **Global invariants** vs **Regime-scoped** Owner Taste Axioms with regime filters, calibrate adaptively across 8 hairline certainty axes with directional leaning and keyboard shortcuts (`A`, `B`, `S`), preview Light/Dark posterior-synthesized themes with workspace-derived accents and one-click `Copy CSS`/`Copy Tailwind`/`Copy DTCG` inside the **Theme** tab, and click `Export DPO` across desktop and mobile viewports without touching the terminal.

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
| `palate_get_brief` | Compiles a context-conditioned hybrid task brief with layered store precedence, 5-signal ranked cross-medium trajectories (with `PerceptualVector` similarity and regime anti-bleed), Global vs Regime-scoped Owner Taste Axioms, learned 8-axis posterior signature (`[inferred]`), active checks, and overridden skill claims. |
| `palate_compose` | Composes full visual, typography, layout, component, motion, and voice modules across references and reconciles contrast, grid, and radius seams. |
| `palate_dissect_url` | Measures computed colors, typography, spacing, radii, interactive states, mobile layout, `perceptualField`, 16-float `perceptualVector`, and runtime `motionTelemetry` from a live public URL (optional `useVlm: true` merges inferred semantic fields without saving screenshots). |
| `palate_dissect_file` | Extracts a cross-medium `RenderedObservation` from a local prose (`.md`, `.txt`, `.diff`), timeline (`.fcpxml`, `.edl`), or audio (`.wav`, `.mp3`, `.flac`) file and evaluates medium checks offline. |
| `palate_verify_render` | Verifies a live rendered page in headless Chrome against physical contrast, geometry, perceptual layout, runtime motion, and copy checks. |
| `palate_diff_renders` | Compares before and after live URLs, HTML snippets, observation JSONs, or cross-medium files at `$0`, returning `PerceptualVector` cosine similarity, `PerceptualField` and hover-shift deltas, check regressions vs improvements, and Bradley-Terry posterior alignment probability. |
| `palate_fix_render` | Runs closed-loop deterministic Tier 0 self-repair against a live URL and local CSS/HTML/Markdown files, defaulting to `dryRun: true` unified diffs and re-verifying in live Chromium when `apply: true` is passed. |
| `palate_export_tokens` | Synthesizes APCA-reconciled design tokens from the calibrated 8-axis `TastePosteriorState` as CSS custom properties, Tailwind v4 `@theme`, W3C DTCG `2025.10`, or full JSON. |
| `palate_record_trajectory` | Appends a web or cross-medium (`timeline_cut`, `audio_mix`, `prose_doc`, `custom`) before/after edit to the workspace or global SQLite ledger, acceptance-gates candidate checks, and links craft principles. |
| `palate_list_graph` | Lists active references, standards, recorded cross-medium trajectories, synthesized Owner Taste Axioms (`quarantined`/`regime_scoped`/`global_invariant`), axiom contradictions, active checks, skill-vs-code conflicts, and craft progression. |
| `palate_doctor` | Inspects read-only local health: workspace and global SQLite SHA-256 hash chains, active regimes, 8-axis posterior certainty, Chromium/`ffmpeg`/Ollama/MLX availability, agent wiring status, and cumulative spend vs `PALATE_MAX_SPEND_USD`. |

See [docs/mcp.md](docs/mcp.md) for full tool schemas, hook contracts, CLI flags, and automatic tiered Nebius Token Factory + NVIDIA Nemotron / local Ollama / MLX routing.

## CLI

```bash
# One-command onboarding (workspace or --global), diagnostics, and background daemon
pnpm --filter @palate/agent exec tsx src/cli.ts init [--global] [--dry-run] [--skip-agents]
pnpm --filter @palate/agent exec tsx src/cli.ts doctor [--json] [--home-dir <dir>] [--global-store-dir <dir>]
pnpm --filter @palate/agent exec tsx src/cli.ts record --owner-words "..." --before "..." --after "..." [--global]
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install|status|logs|stop [--dry-run] [--interval 15]

# Invisible agent hooks (fail-open, bounded latency)
pnpm --filter @palate/agent exec tsx src/cli.ts hook pre-edit|post-edit|prompt [--dev-url http://localhost:4173]

# Dissect a live site, local repo, local prose / timeline / audio file, or print local browser bookmarklet
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./docs/guide.md
pnpm --filter @palate/agent exec tsx src/cli.ts bookmarklet [--port 4173]

# Compile a regime-aware brief, verify or diff live renders, self-repair Tier 0 defects, or run tiered smart review
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build a docked inspector sheet" --platform web --surface docked_sheet --polarity light --density-band airy
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://localhost:4173 --platform web
pnpm --filter @palate/agent exec tsx src/cli.ts diff --before ./before.html --after ./after.html [--fail-on-regression] [--record --owner-words "..."] [--markdown]
pnpm --filter @palate/agent exec tsx src/cli.ts fix --url http://localhost:4173 --files ./styles.css ./index.html [--dry-run] [--apply] [--record]
pnpm --filter @palate/agent exec tsx src/cli.ts review --url http://localhost:4173 --platform web

# Compose modules across references and reconcile seams
pnpm --filter @palate/agent exec tsx src/cli.ts compose --name "Studio" --visual src:linear --typography src:vercel --layout src:linear --components src:cursor --motion src:linear --voice src:granola

# Watch local coding-agent JSONL transcripts read-only (auto-discovers dirs if --dir omitted)
pnpm --filter @palate/agent exec tsx src/cli.ts watch --once

# Run zero-leakage chronological replay or 64-trajectory longitudinal TasteBench ablation with CI gates
pnpm --filter @palate/agent exec tsx src/cli.ts eval --markdown
pnpm --filter @palate/agent exec tsx src/cli.ts eval --bench --markdown --assert-gates

# Prepare subjective-only DPO/SFT splits and plan/run gated local MLX or Nebius training
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare --out-dir .palate/store/distill
pnpm --filter @palate/agent exec tsx src/cli.ts distill train --backend local-mlx --bundle-dir .palate/store/distill [--dry-run] [--run]

# Export posterior-synthesized tokens, W3C DTCG 2025.10 tokens, DPO pairs, context-conditioned rules, or sanitized taste bundles
pnpm --filter @palate/agent exec tsx src/cli.ts tokens --format css|tailwind-v4|dtcg|json [--polarity light|dark] [--accent #386a34] [--out <path>]
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
pnpm --filter @palate/agent exec tsx src/cli.ts export-rules --format agents-md|cursor-mdc|claude-md|markdown [--polarity light|dark] [--density-band airy|dense] [--out <path>]
pnpm --filter @palate/agent exec tsx src/cli.ts bundle export --out taste.bundle.json [--regime <key>] [--include-posterior]
pnpm --filter @palate/agent exec tsx src/cli.ts bundle import taste.bundle.json [--global] [--dry-run]
```

## Current Scope

- **Shipped today (`v0.6.0`)**: Global/workspace/seed layered store sovereignty with publishable npm packages verified via zero-symlink tarball installs (`pnpm verify:pack`: 6 tarballs, 7 ESM entrypoints, NodeNext `.d.ts`, 6 installed CLI commands) plus standalone out-of-repo CLI verification (10 commands) and GitHub Actions CI + tag-driven release workflow; `palate doctor` and `palate_doctor` diagnostics with full SHA-256 ledger hash-chain verification (`inspectStoreHealth`); context-conditioned Taste Regimes (`parseTasteRegimeKey`) with Bayesian anti-bleed axiom promotion (`quarantined`, `regime_scoped`, `global_invariant`) and open-ended custom-medium axiom synthesis; deterministic Perceptual Field math, 16-float `PerceptualVector` visual retrieval, runtime Chromium CDP motion telemetry, and 5 perceptual/motion acceptance-gated checks; live perceptual diff, check regression telemetry, `$0` Bradley-Terry posterior alignment scoring (`palate diff`, `palate_diff_renders`, `projectObservationToTasteAxes`, `scorePairWithPosterior`), and certainty-weighted posterior reference ranking (`scoreDesignIRAgainstPosterior`); closed-loop posterior-driven token synthesis (`synthesizeThemeFromPosterior`, `palate tokens`, `palate_export_tokens`, visualizer **Theme** studio) emitting APCA-reconciled CSS custom properties, Tailwind v4 `@theme`, and W3C DTCG `2025.10` alongside posterior-aware briefs (`compileDesignBrief`); closed-loop Tier 0 deterministic self-repair (`palate fix` and `palate_fix_render`) built on lossless CSS/JSX AST parsers (`cssAst.ts`, `jsxAst.ts`), full 22-family Tailwind APCA math (`tailwindPalette.ts`), and dynamic workspace check merging (10/10 Tier 0 benchmark recovery); portable sanitized `palate.bundle/v1` export/import with SHA-256 digests and `palate export-rules` (`agents-md`, `cursor-mdc`, `claude-md`, `markdown`); Bradley-Terry uncertainty-driven active calibration across 8 taste axes with SQLite `taste_posterior` persistence and parametric inline specimens; subjective-only hard-pair distillation partitioning (`subjective_dpo_train.jsonl`/`subjective_dpo_val.jsonl`) and gated local MLX (with dynamic `mlx_lm` CLI probing and preflight validation) / Nebius trainer; 64-trajectory longitudinal multi-regime `TasteBench` with `--assert-gates` and bundle size guard (`<500 kB`); 11-tool MCP server, fail-open hooks, `palate daemon`, automatic 4-tier Nebius Nemotron escalation router with SQLite `model_usage`; real local extractors for `prose_doc`, `timeline_cut`, and `audio_mix`; and the code-split desktop/mobile WebGL2 3D visualizer with `?dissect=` bookmarklet support, Perceptual Field readout, trajectory layer provenance + inline perceptual **Diff** strip, interactive Light/Dark **Theme** studio with workspace-derived accents and exact APCA button contrast, ledger health status, one-click `Copy rules`/`Copy CSS`/`Copy Tailwind`/`Copy DTCG`, learned 8-axis directional leaning (`A`/`B`/`S`), and `Export DPO`.
- **Open by design**: Additional native DAW, NLE, CAD, 3D, or hardware extractors plug into `MediumAdapterRegistry` without rewriting the core store, retrieval engine, or solver; remote GPU fine-tuning execution remains opt-in and user-triggered via generated scripts and configs.

## Packages

| Package | Responsibility |
| --- | --- |
| `@palate/ir` | Open-descriptor Design IR, backward-compatible `palate.observation/v1` with discriminated cross-medium `ObservationPayload` union, `TasteRegime` classification, `PerceptualFieldMetrics`/`PerceptualVector`/`MotionTelemetry`, `TastePosteriorState`, W3C DTCG `2025.10` export, 4-layer + Facets navigation ontology, and craft vocabulary. |
| `@palate/store` | SQLite WAL append-only ledger with SHA-256 hash chain (`verifyLedgerChain`, `inspectStoreHealth`), global/workspace/seed layered store resolver, 5-signal hybrid `retrieveBrief` ranker with `PerceptualVector` cosine similarity and regime anti-bleed, `taste_posterior` and `model_usage` tables, check auto-narrowing, watcher byte-offset tracking, and DPO JSONL export. |
| `@palate/graph` | Connected design graph, context-conditioned regime fork detection, Bayesian `quarantined`/`regime_scoped`/`global_invariant` Owner Taste Axiom synthesis (`epistemic: "inferred"`), skill-vs-code and axiom-vs-skill contradiction precedence, latest-wins supersession, perceptual distance, and craft progression. |
| `@palate/solver` | OKLCH and APCA contrast math, deterministic Perceptual Field and 16-float `PerceptualVector` math, lossless CSS/JSX AST self-repair engine (`cssAst.ts`, `jsxAst.ts`, `tailwindPalette.ts`, `repair.ts`), Bradley-Terry active calibration (`activeCalibration.ts`), posterior-driven APCA-reconciled theme synthesis (`themeSynthesis.ts`), `$0` posterior observation/DesignIR projection and alignment scoring (`posteriorScore.ts`), cubic-bezier/spring kinematics, voice slot grammar, whole-module composition, and pluggable `MediumAdapter` checks. |
| `@palate/dissect` | Multi-viewport + `forcePseudoState` + runtime motion physics headless Chrome URL dissector, real local `prose_doc`/`.fcpxml`/`.edl`/`ffmpeg` audio extractors, repository and skill extractors, read-only SQLite-offset JSONL session watcher with pending snapshot pairing, secret/path redactor (`assertSafePublicContent`), public export sanitizer, and public reference fixtures. |
| `@palate/agent` | Publishable standalone `palate` CLI bin (verified via zero-symlink `pnpm pack` install and out-of-repo smoke tests), `palate init` (`--global`), `palate doctor`, `palate record`, `palate tokens`, `palate diff`, `palate bundle export|import`, `palate export-rules`, `palate daemon`, invisible hooks, `palate fix` with dynamic workspace check merging, automatic 4-tier Nebius Nemotron router, posterior-aware hybrid brief compiler with posterior reference ranking, live Chrome verifier, VLM semantic dissector, 64-trajectory `TasteBench` ablation eval with `--assert-gates`, subjective-only DPO distillation and dynamically probed MLX/Nebius trainer, `palate bookmarklet`, and 11-tool stdio MCP server. |
| `@palate/visualizer` | Code-split responsive WebGL2 3D chromatic continuum (`Cloud`, `Mosaic`, `Ontology`), paste-a-URL and `?dissect=` bookmarklet live dissection, unboxed system inspection with Perceptual Field readout, trajectory layer provenance (`workspace`/`global`/`seed`) and inline before/after perceptual **Diff** strip, interactive Light/Dark **Theme** studio with workspace-derived accents and one-click `Copy CSS`/`Copy Tailwind`/`Copy DTCG`, ledger chain health status, one-click `Copy rules`, isometric layer view, Global vs Regime-scoped axioms, adaptive Bradley-Terry Active Calibration (`A`/`B`/`S` shortcuts), live composer, and local store controls. |

## Development

```bash
pnpm typecheck
pnpm build
pnpm check:bundle
pnpm test
pnpm verify:standalone
pnpm verify:pack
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
