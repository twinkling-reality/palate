# Palate Architecture

Palate is built so that personal design memory sharpens automatically during everyday work without cross-project context bleed, trapping taste in brittle prose, or requiring cloud lock-in.

## How the Layers Fit Together

```mermaid
flowchart TB
  subgraph Top["Top Layer: Living-Instrument Explorer, Human Navigation, and Craft Lens"]
    Ontology["4-Layer + Facets Ontology (Dimensions, Combinations, Quality, Practice, Facets)"]
    Axioms["Bayesian Owner Taste Axioms (Quarantined -> Regime-Scoped -> Global Invariant)"]
    Vis["@palate/visualizer (WebGL2 Continuum + Perceptual Field + Active Calibration + ?dissect= Bookmarklet)"]
  end

  subgraph Middle["Middle Layer: Layered Sovereignty, 5-Signal Retrieval, Self-Repair, and Tiered Routing"]
    Layers["Layered Store Resolver (Workspace Surface > Workspace Project > Global Invariant > Public Seed)"]
    Auto["Onboarding (palate init [--global]) + Diagnostics (palate doctor) + Daemon + Fail-Open Hooks"]
    Brief["5-Signal Posterior-Aware Brief Compiler + Rule Compiler (palate export-rules) + Theme Synthesis (palate tokens)"]
    Fix["Closed-Loop Tier 0 Self-Repair (palate fix) + Live Perceptual Diff & $0 Posterior Scoring (palate diff)"]
    Bundle["Sanitized Taste Bundles (palate bundle export|import, SHA-256 verified)"]
    Extract["CDP Dissector (Desktop+Mobile+Hover+Motion) + Local File Extractors (Prose, FCPXML/EDL, FFmpeg Audio)"]
    Router["4-Tier Escalation Router (Tier 0 $0 -> Tier 1 Local/Nano -> Tier 2 Super/VL -> Tier 3 Ultra Offline)"]
    MCP["@palate/agent MCP Server (11 Tools) + Out-of-Repo Standalone palate CLI"]
  end

  subgraph Bottom["Bottom Layer: Lossless Local Provenance and Physical/Perceptual Math"]
    Ledger["@palate/store SQLite WAL + SHA-256 Hash Chain + taste_posterior + watcher_offsets + model_usage"]
    Traj["PreferenceTrajectory (Cross-Medium ObservationPayload + TasteRegime + PerceptualVector)"]
    Math["@palate/solver (OKLCH, APCA 0.0.98G-4g, Perceptual Field, Bradley-Terry EIG, Theme Synthesis, Posterior Scoring, Kinematics)"]
  end

  Top --> Middle
  Middle --> Bottom
```

## Core Design Decisions

### 1. Layered Global/Project Sovereignty and Context-Conditioned Taste Regimes

Different projects require genuinely different stylistic systems. Palate prevents cross-project bleed while preserving global owner standards:

- **Layered Store Resolution (`packages/store/src/layered.ts`)**: Merges `Global Owner Store` (`PALATE_GLOBAL_STORE_DIR` or `~/.palate/store`) + `Workspace Overlay` (`.palate/store`) + `Public Seed Fixtures` under strict deterministic precedence (`workspace surface > workspace project > global invariant > public seed`) with explicit `originLayer` provenance (`"workspace" | "global" | "seed"`).
- **Taste Regimes (`packages/ir/src/regime.ts`, `packages/graph/src/regimes.ts`)**: Classifies observations and trajectories into inspectable open-descriptor regimes keyed on `(medium, productType, polarity, occasion, densityBand)`.
- **Bayesian Anti-Bleed Promotion (`packages/graph/src/synthesis.ts`)**: Synthesized `OwnerTasteAxiom` records carry `epistemic: "inferred"`, `scopeTier`, `regimeKey`, and `corroboratingRegimes`:
  - `1` edit stays `quarantined` (surface-scoped only, preventing one-off noise from poisoning global taste).
  - `>= 2` corroborating edits in the same regime with `0` contradictions promote to `regime_scoped`.
  - `>= 2` distinct corroborating regimes with `0` cross-regime contradictions promote to `global_invariant`.
  - Conflicting preferences across different regimes fork cleanly into their respective regimes instead of falsely superseding or poisoning global invariants.

### 2. Zero-Friction Onboarding, Background Daemon, and Invisible Hooks

- **`palate init` (`packages/agent/src/init.ts`)**: Supports workspace setup and `--global` initialization. Creates `.palate/store/palate.db`, ensures `.gitignore` excludes `.palate/store/`, detects local coding agents (Claude Code, Cursor, Codex, Antigravity), writes timestamped backups before wiring `palate mcp` and hooks, ingests workspace skills/rules, backfills local transcripts read-only, and dissects workspace design tokens. Supports `--dry-run` (zero writes) and `--skip-agents`.
- **`palate doctor` (`packages/agent/src/doctor.ts` + `packages/store/src/ledger.ts`)**: Runs strictly read-only health diagnostics (`inspectStoreHealth` + `verifyLedgerChain`) across workspace and global SQLite ledgers without creating missing stores, checking SHA-256 hash-chain integrity, active regimes, 8-axis posterior certainty, Chromium/`ffmpeg`/Ollama/MLX reachability, coding agent wiring status, and cumulative remote spend vs `PALATE_MAX_SPEND_USD`. Exposed via CLI (`palate doctor [--json]`) and MCP tool `palate_doctor`.
- **`palate daemon` (`packages/agent/src/daemon.ts`)**: Installs and manages opt-in macOS `launchd` or Linux `systemd --user` watchers running `palate watch --interval 15` with logs inside gitignored `.palate/store/daemon.log`.
- **Fail-Open Agent Hooks (`packages/agent/src/hooks.ts`)**: `palate hook pre-edit|post-edit|prompt` runs with bounded latency (`<500ms` fast path when no local dev server is reachable), maintains a bounded rolling snapshot ring buffer at `.palate/store/pending-snapshots/`, pairs rejected vs kept renders automatically on human rejection turns, caches unseen public URLs pasted in prompts, and injects compact `<400`-token context briefs.

### 3. Deterministic Perceptual Field Math, Runtime Motion Physics, and 5-Signal Retrieval

- **Perceptual Field (`packages/solver/src/perceptual.ts`)**: Computes deterministic Gestalt and information-theoretic metrics from `RenderedObservation` DOM boxes, computed styles, and luminance: `whitespaceRatio`, `quadtreeDensityEntropy` (4x4 / 8x8 spatial occupancy), `xRailCount`, `yRailCount`, `railSnapRatio` (2 px edge quantization), `focalDominanceRatio`, `rmsSalienceContrast`, `typeScaleSpread`, `chromaticAreaRatio`, `bodyMeasureCh`, and `lineHeightRatio`, distilled into a normalized 16-float `PerceptualVector`.
- **Runtime Motion Telemetry (`packages/dissect/src/cdp.ts`)**: Inspects `document.getAnimations()` and element rect deltas across forced `:hover` and `:focus-visible` states during live Chromium capture to measure `activeAnimationCount`, `maxTransitionDurationMs`, `settleMs`, `easingCurves`, and `transitionLayoutShiftPx`.
- **5-Signal Hybrid Retrieval (`packages/store/src/store.ts`)**: `retrieveBrief` combines:
  1. Okapi BM25/IDF lexical relevance across scope, owner notes, checks, and diff deltas.
  2. Ontology and open-facet proximity (medium, branch/layer, topology, register, elevation model, product type, platform, surface).
  3. Exponential recency decay anchored causally at `referenceTime`.
  4. Acceptance-gated check-health weighting (`active` zero-false-alarm checks > `narrowed` > `detached`).
  5. `PerceptualVector` cosine similarity so visually similar layouts match prior rejections even with zero lexical overlap, combined with cross-regime anti-bleed filtering and layered store precedence.

### 4. Closed-Loop AST Tier 0 Deterministic Self-Repair (`palate fix`)

- **`packages/solver/src/{cssAst,jsxAst,tailwindPalette,repair}.ts` + `packages/agent/src/fix.ts`**: Parses CSS (including comments, strings, `@media`/`@layer`/`@supports`, CSS Nesting `&:hover`, transitive `var(--*)` custom property chains, and `<style>` blocks) and JSX/TSX/HTML/Vue/Svelte class attributes (including `cn`/`clsx`/`twMerge`/`cva`/`tv` helper calls, template literals, ternaries, and object maps) with zero-dependency lossless AST spans. Resolves all 22 Tailwind color families (`50..950`) and arbitrary `text-[#hex]` utilities with exact OKLCH/APCA contrast reconciliation and numeric Tailwind spacing math without modifying comments or non-class strings.
- **Dynamic workspace check merging (`resolveFixWebChecks`)**: Merges scoped `active` and `narrowed` workspace checks into baseline physical invariants (strictest `minLc` and `minHitTargetPx` thresholds win) instead of hardcoding a fixed rule list or `24px` target floor.
- Defaults to `--dry-run` previewing unified diffs with zero file mutations. Passing `--apply` writes atomic backups before patching and re-verifies in live Chromium up to 2 iterations; `--record` appends the verified `(before_rejected, after_kept)` trajectory to `.palate/store/palate.db`. Exposed as CLI `palate fix` and MCP tool `palate_fix_render`.

### 5. Portable Sanitized Taste Bundles & Context-Conditioned Rules

- **Sanitized Bundles (`packages/agent/src/bundle.ts`)**: `palate bundle export` redacts local paths, emails, secrets, and em dashes via `redactText` + `assertSafePublicContent`, strips seed noise by default, optionally includes `taste_posterior`, and signs the canonical payload with a SHA-256 digest (`palate.bundle/v1`). `palate bundle import` validates schema, digest, and safety before importing idempotently into workspace or `--global` stores (previewable via `--dry-run`).
- **Rule Compiler (`packages/agent/src/exportRules.ts`)**: `palate export-rules` compiles Global Invariants (`[inferred]`), context-matched Regime-scoped axioms (`[inferred]`, zero cross-regime bleed), active deterministic checks (`[measured]`), and reference W3C DTCG token highlights (`[measured]`) into `agents-md`, `cursor-mdc`, `claude-md`, or `markdown`.

### 6. Uncertainty-Driven Active Calibration, Posterior Theme Synthesis, Live Perceptual Diff, and Subjective-Only Distillation

- **Bradley-Terry Active Calibration (`packages/solver/src/activeCalibration.ts`)**: Maintains a Gaussian posterior `(mean, variance)` across 8 continuous taste axes (`surfaceSeparation`, `spatialDensity`, `chromaticRestraint`, `typographicContrast`, `cornerGeometry`, `hierarchySharpness`, `motionPhysics`, `voiceTerseness`), persisted in SQLite `taste_posterior` and hydrated across workspace and global stores (`resolveLayeredStores`). `selectNextCalibrationPair` maximizes Expected Information Gain near 0.50 Bradley-Terry win probability and generates inline parametric A/B specimens carrying computed 16-float `PerceptualVector` payloads.
- **Closed-Loop Posterior Theme Synthesis & Posterior Reference Ranking (`packages/solver/src/themeSynthesis.ts`, `packages/solver/src/posteriorScore.ts`, `packages/agent/src/tokens.ts`, `packages/agent/src/brief.ts`)**: `synthesizeThemeFromPosterior` deterministically maps all 8 continuous posterior axes (plus polarity, optional whole-module reference, or accent hex) into a schema-valid `DesignIR` reconciled via `solveIR(..., { mode: "reconcile" })` to guarantee APCA contrast, grid snapping, concentric corners, and coupled kinematics, emitting CSS custom properties, Tailwind v4 `@theme`, or W3C DTCG `2025.10` via `palate tokens`, `palate_export_tokens`, and the interactive Light/Dark **Theme** studio in `@palate/visualizer`. Calibrated posteriors also flow into `compileDesignBrief` as an `[inferred]` learned taste signature and rank whole-module references via certainty-weighted `scoreDesignIRAgainstPosterior`.
- **Live Perceptual Diff & `$0` Posterior Alignment (`packages/solver/src/posteriorScore.ts`, `packages/agent/src/diff.ts`)**: `projectObservationToTasteAxes` and `scorePairWithPosterior` project measurable DOM, perceptual, motion, and copy signals onto the 8 continuous taste axes to compute deterministic Bradley-Terry alignment probability `P(after > before | posterior)` at `$0`. `palate diff`, `palate_diff_renders`, and the inline trajectory **Diff** strip in `@palate/visualizer` expose 16-float `PerceptualVector` cosine similarity, `PerceptualField` and `:hover` layout-shift deltas, check regressions vs improvements (`--fail-on-regression`), and optional `--record` trajectory capture.
- **Subjective-Only Hard-Pair Distillation (`packages/agent/src/distill.ts`, `packages/agent/src/train.ts`)**: `prepareDistillationBundle` runs Tier 0 checks across candidate pairs, separating `deterministic_fixed` defects from `subjective_boundary` pairs (`subjective_dpo_train.jsonl`, `subjective_dpo_val.jsonl`) and emitting per-regime balance and anti-bleed warnings in `dataset_health.json`. `palate distill train` probes the local Python runtime via `probeMlxEnvironment` to adapt dynamically across modern (`-m mlx_lm lora --num-layers --fine-tune-type`) and legacy (`-m mlx_lm.lora --lora-layers`) CLI conventions, validates non-empty splits and runtime readiness before `--run`, generates Nebius GPU launch scripts (defaulting to `--dry-run`), and `evaluateAndGateAdapterPromotion` rejects promotion unless held-out both-orders accuracy improves AND cross-regime bleed regression is `0`.

### 7. Whole-Module Composition, Cross-Medium Extractors, and Local Sovereignty

- **Whole-Module Composition**: `composeIR` selects whole dimension modules from active references and reconciles cross-module seams deterministically via `solveIR` without averaging unrelated tokens.
- **Cross-Medium Extractors**: Dissects web URLs (desktop + mobile + `:hover`/`:focus-visible` + motion), prose (`.md`, `.txt`, `.diff`), timelines (`.fcpxml`, `.edl`), and audio (`.wav`, `.mp3`, `.flac` via `ffmpeg` `execFile` with structured fallback) uniformly through `MediumAdapterRegistry`.
- **Local Sovereignty & Tiered Routing**: User repos, `.palate/store/`, pending snapshots, and distillation bundles stay strictly local. `runSmartTasteReview` runs Tier 0 offline at `$0` and escalates only when local Ollama/MLX or a non-zero `PALATE_MAX_SPEND_USD` remote budget is configured, persisting spend in SQLite `model_usage`.
- **Living-Instrument Visualizer**: `@palate/visualizer` loads local write endpoints (`GET /api/palate/calibration/next`, `POST /api/palate/calibrate`, `POST /api/palate/dissect`, `POST /api/palate/standing`, `POST /api/palate/supersede`, `POST /api/palate/distill`) via dynamic `server.ssrLoadModule` in Vite dev (keeping zero static runtime `@palate/*` imports in `server/localStoreApi.ts`) so production static builds stay lean with zero Node SQLite bindings and every chunk verified `<500 kB` by `scripts/check-bundle-size.ts`. Display labels, sectors, and Theme Studio accent swatches derive algorithmically from active workspace `DesignIR` metadata rather than hardcoded brand tables. Read-only snapshot hydration verifies the SQLite SHA-256 hash chain directly and surfaces `workspace`/`global`/`seed` provenance, inline trajectory perceptual **Diff** readouts, interactive Light/Dark **Theme** synthesis with exact APCA button contrast, one-click `Copy rules`/`Copy CSS`/`Copy Tailwind`/`Copy DTCG`, and responsive desktop/mobile layout.
