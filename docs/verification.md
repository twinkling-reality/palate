# Verification, Self-Repair, and Acceptance-Gated Checks

Palate verifies and deterministically repairs outputs before they reach the human across static token math, live Chromium perceptual and motion telemetry, pluggable cross-medium checks, acceptance-gated trajectory checks, closed-loop Tier 0 self-repair, 64-trajectory longitudinal `TasteBench` ablation, and an automatic 4-tier escalation router.

## Tier 1: Static IR, Token, Motion, and Voice Constraints (`@palate/solver`)

- **Color Polarity & APCA `0.0.98G-4g` Contrast**: Exact sRGB to Oklab to OKLCH transforms with binary-search lightness reconciliation preserving hue until `|Lc| >= minApcaLc`.
- **Sparse Empirical Pairings**: Surface-to-ink polarity (`derivePolarityInk`), hue-matched border tinting on chromatic fills (`deriveTintedBorder`), sub-15px typography weight floor (`>= 400`), and grid-snapped `2 px` or `4 px` rhythm.
- **Radius Budget & Concentric Corners**: Structural corner cardinality capped at 4 (excluding `0` and pill `>= 999 px`) and concentric inner radius clamped to `max(0, r_outer - padding)`.
- **Motion Kinematics**: Bernstein cubic-bezier velocity, acceleration, and overshoot analysis, spring damping ratio `zeta`, rejection of linear UI state transitions, and cross-modal energy congruence with restrained voice registers.
- **Voice Slot Grammar**: Per-slot casing (`title_case`, `sentence_case`, `uppercase`, `lowercase`, `bracketed_lower`), word ceilings, zero em dashes (`U+2014`), zero exclamation marks, and banned filler checks.

## Tier 2: Perceptual Field Math, Runtime Motion Physics & Cross-Medium Checks (`@palate/solver` + `@palate/dissect`)

`computePerceptualField` (`packages/solver/src/perceptual.ts`) computes deterministic Gestalt and information-theoretic DOM metrics (`whitespaceRatio`, `quadtreeDensityEntropy`, `xRailCount`, `yRailCount`, `railSnapRatio`, `focalDominanceRatio`, `rmsSalienceContrast`, `typeScaleSpread`, `chromaticAreaRatio`, `bodyMeasureCh`, `lineHeightRatio`) and a normalized 16-float `PerceptualVector`. Live Chromium capture (`packages/dissect/src/cdp.ts`) also records runtime `motionTelemetry` via `document.getAnimations()` and `:hover`/`:focus-visible` layout shift deltas.

`MediumAdapterRegistry` provides deterministic checks and structured diffing across all supported observation mediums:

| Medium | Local Extractor Inputs | Built-In Deterministic Checks |
| --- | --- | --- |
| `web_dom` | Live URLs / HTML via headless Chromium CDP (desktop `1440x900`, mobile `390x844`, `:hover`/`:focus-visible` via `CSS.forcePseudoState`, `--*` CSS vars, reduced motion, `motionTelemetry`, `perceptualField`) | `actions_on_one_axis`, `row_same_size`, `min_hit_target` (`>= 24x24` px), `one_surface`, `sections_start_closed`, `opens_beside`, `opens_on_controls`, `no_em_dash`, `no_middle_dots`, `no_eyebrow_count`, `apca_contrast`, `no_overlapping_text`, `hover_wash_only`, `reduced_motion_declared`, `visual_hierarchy_separation`, `alignment_rail_discipline`, `whitespace_breathing_room`, `typographic_measure_bounds`, `motion_zero_layout_shift`. |
| `timeline_cut` | `.fcpxml` (Final Cut Pro XML) and `.edl` (CMX 3600 EDL) | `max_held_frame_ms`, `shot_duration_bounds`, `cut_pacing_variance`. |
| `audio_mix` | `.wav`, `.mp3`, `.flac`, `.m4a`, `.aac`, `.ogg` via `ffmpeg` (`ebur128` + `silencedetect` via `execFile`, with structured fallback) | `integrated_loudness_lufs`, `true_peak_ceiling_db`, `speech_music_ducking_db`. |
| `prose_doc` | `.md`, `.txt`, `.diff`, `.patch`, READMEs | `no_em_dash`, `max_avg_sentence_words`, `no_banned_filler`. |
| `custom` | Open typed JSON key-value metrics | `metric_bounds` plus any caller-registered custom `MediumAdapter`. |

## Closed-Loop AST Tier 0 Deterministic Self-Repair (`palate fix` & `palate_fix_render`)

`synthesizeDeterministicPatches` (`packages/solver/src/repair.ts`, backed by lossless `cssAst.ts`, `jsxAst.ts`, and `tailwindPalette.ts`) and `runPalateFix` (`packages/agent/src/fix.ts`) move verification from reporting violations to provably fixing Tier 0 defects at `$0`:

- **Lossless AST parsing and algorithmic Tailwind math**:
  - `cssAst.ts` parses CSS stylesheets and embedded `<style>` blocks into exact character-offset spans, handling comments, strings, `@media`/`@layer`/`@supports`, CSS Nesting (`&:hover`), and transitive `var(--*)` custom property chains without touching comments or strings.
  - `jsxAst.ts` extracts class literals strictly inside JSX/HTML/Vue/Svelte `className`/`class` attributes and dynamic helpers (`cn`, `clsx`, `twMerge`, `cx`, `cva`, `tv`, template literals, ternaries, and object maps) while ignoring imports, comments, and unrelated strings.
  - `tailwindPalette.ts` resolves all 22 Tailwind color families (`50..950`) plus arbitrary `text-[#hex]` utilities with exact OKLCH/APCA contrast reconciliation and exact numeric Tailwind spacing utility math.
- **Dynamic workspace check merging (`resolveFixWebChecks`)**: Merges scoped `active` and `narrowed` workspace checks into the baseline physical check set (strictest `minLc` and `minHitTargetPx` thresholds win) so custom workspace rules participate directly in self-repair.
- **Supported deterministic repairs**:
  - `apca_contrast`: hue-preserving OKLCH lightness binary search via `solveIR` across direct CSS `color:` declarations, transitive foreground CSS custom property chains (`color: var(--*)`), and any low-contrast Tailwind text utility or arbitrary `text-[#hex]` across all 22 color families.
  - `min_hit_target`: raises interactive targets to the active `minRequiredPx` floor (default `24x24` px, or higher when tightened by workspace checks) across CSS rules and Tailwind spacing utilities (`h-*`, `w-*`, `size-*`, `min-h-*`).
  - `row_same_size`: equalizes sibling toolbar control heights across CSS and Tailwind height utilities.
  - `motion_zero_layout_shift` and `hover_wash_only`: rewrites `:hover`, `&:hover`, and `:focus-visible` rules mutating `border-width`, `padding`, `margin`, `height`, or `box-shadow` into layout-stable `background-color` wash and `outline` rules, and rewrites Tailwind `hover:border-*` / `hover:p-*` shifts safely.
  - `no_em_dash`, `no_middle_dots`, `no_banned_filler`: deterministic copy cleanup.
  - `typographic_measure_bounds`: constrains wide body copy to `max-width: 68ch` and readable line-height.
  - `reduced_motion_declared`: injects `@media (prefers-reduced-motion: reduce)` fallback rules.
- **Safe default loop**: `palate fix` and `palate_fix_render` default to `--dry-run` (`apply: false`), outputting exact unified diffs without mutating disk files. Passing `--apply` creates atomic backups before patching and re-verifies in live Chromium for up to 2 iterations; passing `--record` appends the verified `(before_rejected, after_kept)` trajectory to `.palate/store/palate.db`. Exposed as CLI `palate fix` and MCP tool `palate_fix_render`.

## Live Perceptual Diff, Regression Telemetry & `$0` Posterior Alignment (`palate diff` & `palate_diff_renders`)

`projectObservationToTasteAxes` and `scorePairWithPosterior` (`packages/solver/src/posteriorScore.ts`) project measurable DOM, perceptual, motion, and copy signals onto the 8 continuous taste axes and evaluate Bradley-Terry alignment probability `P(after > before | posterior)` deterministically at `$0` (reporting `verdict: "uncalibrated"` when `totalComparisons === 0` to separate uncalibrated priors from inferred alignment).

`runPalateDiff` (`packages/agent/src/diff.ts`, CLI `palate diff`, MCP tool `palate_diff_renders`) compares before and after live URLs, HTML files, observation JSONs, or cross-medium local files:

- **Measured deltas**: Computes 16-float `PerceptualVector` cosine similarity, per-metric `PerceptualField` deltas, runtime `:hover` layout-shift deltas (`transitionLayoutShiftPx`), and deterministic check classification (`regressions`, `improvements`, `stillFailing`, `stillPassingCount`).
- **CI regression gate**: Passing `--fail-on-regression` exits non-zero whenever `regressions.length > 0` or hover layout shift regresses.
- **Trajectory capture**: Passing `--record --owner-words "..."` persists the lossless `(beforeRejected, afterKept)` pair into the workspace or `--global` SQLite store and acceptance-gates checks for every check in `improvements`.

## Tier 3: Acceptance-Gated Trajectory Checks

Rules written in prose drift when agents ignore them or when over-broad rules false-alarm on later work. Palate gates every synthesized check uniformly across all `MediumAdapter` implementations on empirical separation:

1. **Teaching-Pair Gate (`synthesizeAndGateCheck`)**: A candidate check is evaluated against both `beforeRejected` and `afterKept` observations. It activates (`gateState: "active"`) only when `failedBefore === true && passedAfter === true`. Checks that fail to separate their teaching pair remain `"pending"`.
2. **Later-Kept Regression Gate (`PalateStore.recordLaterKeptEvaluation`)**: When an active broad-scoped check false-alarms on a later kept observation in scope, `@palate/store` automatically narrows it to `surface` scope (`gateState: "narrowed"`). A repeated false alarm detaches it (`gateState: "detached"`) while preserving the full history in the append-only ledger.
3. **7-Step Process Gate (`evaluateProcessStandard`)**: Evaluates concept rationale, licensed references, explicit geometry, real-size context tests, family fit, traceable provenance hidden at rest, and option trade-offs, enforcing that `"unknown"` never counts as `"pass"`.

## Automatic 4-Tier Escalation Router (`runSmartTasteReview`)

To keep default operations `$0` and avoid manual model switching, `runSmartTasteReview` (`packages/agent/src/router.ts`, CLI `palate review`) escalates only when needed:

| Tier | Worker | Cost & Trigger |
| --- | --- | --- |
| **Tier 0** | Deterministic `MediumAdapter` + live Chromium CDP checks (`verifyTarget`) | Always `$0` offline. Runs first and short-circuits immediately (`tierReached: "tier0"`) on any deterministic failure. |
| **Tier 1** | Auto-detected local Ollama / MLX loopback (`$0`) or `nebius-nemotron-nano` | Runs fast subjective triage only after Tier 0 passes and either a local loopback runtime is reachable or remote spend budget remains. |
| **Tier 2** | `nebius-nemotron-super` / `Super-VL` | Escalates only when Tier 1 returns low confidence/abstain or visual layout ambiguity is flagged. Runs both A/B presentation orders (`evaluateSubjectivePairwise`) and abstains on disagreement. |
| **Tier 3** | `nebius-nemotron-ultra` (`resolveTier3TeacherWorker`) | Reserved exclusively for offline `palate distill prepare --enrich` teacher rationales and `palate eval` multi-model ablations. |

Every model call records tokens, latency, and estimated USD cost in SQLite `model_usage`. Before invoking any non-loopback tier, Palate checks cumulative recorded spend against `PALATE_MAX_SPEND_USD` (default `0`). Whenever budget is `0` or reached, Palate degrades cleanly to Tier 0 offline without network errors.

## Longitudinal `TasteBench` & Zero-Leakage Causal Replay (`palate eval --bench`)

`retrieveBrief` (`packages/store/src/store.ts`) ranks historical trajectories deterministically without network calls by combining 5 signals: Okapi BM25/IDF lexical relevance, ontology/facet proximity, exponential recency decay, check-health weighting, and 16-float `PerceptualVector` cosine similarity, governed by context-conditioned regime anti-bleed and layered store precedence.

`palate eval --bench --markdown` replays the 64-trajectory longitudinal `fixtures/bench/tastebench.json` corpus spanning 4 mediums (`web_dom`, `prose_doc`, `timeline_cut`, `audio_mix`) and 3 distinct web taste regimes (`editorial_gallery`, `pro_workbench`, `consumer_warm`) including `supersededBy` taste drift chains, 1-edit quarantine outliers, and zero-lexical-overlap visual-similarity pairs with strict temporal ordering (`recordedAt < t`, `0` leakage violations). It outputs a side-by-side ablation table comparing:

- `Lexical-only` (BM25 baseline)
- `Hybrid (v0.3)` (BM25 + ontology/facets + recency + check health)
- `Full Foundation (Hybrid + Perceptual Vector + Regime Anti-Bleed)`

Measured metrics reported directly from deterministic execution: `Hit@5`, `MRR`, **Cross-Regime Anti-Bleed Rate**, **Check TPR (Rejected)**, **Check FPR (Kept)**, and **Tier 0 Self-Repair Recovery Rate** (10 cases including `motion_zero_layout_shift` and CSS custom property `apca_contrast`).

## Continuous Integration & Release Verification Gates (`.github/workflows/ci.yml`, `.github/workflows/release.yml`)

Every push to `main` and every pull request runs automated regression gates on Ubuntu with Node 22, pnpm, and Chromium:

- `pnpm typecheck`, `pnpm build`, `pnpm test`, and `pnpm hygiene`.
- **Bundle Size Guard (`pnpm check:bundle` / `scripts/check-bundle-size.ts`)**: Fails fast if any JS or CSS asset in `packages/visualizer/dist/assets` exceeds `500 kB`.
- **Publishable npm Tarball Verification (`pnpm verify:pack` / `scripts/verify-pack.ts`)**: Packs all 6 runtime packages (`@palate/ir`, `@palate/store`, `@palate/graph`, `@palate/solver`, `@palate/dissect`, `@palate/agent`) via `pnpm pack`, verifies zero `src/`/`test/` leaks and zero unresolved `workspace:*` dependencies, installs all 6 `.tgz` tarballs into an isolated temp consumer directory with zero symlinks to the monorepo, checks ESM imports across all 7 entrypoints and NodeNext `.d.ts` compilation, and executes 6 commands from the installed `./node_modules/.bin/palate` binary.
- **Automated `TasteBench` Regression Gates (`palate eval --bench --markdown --assert-gates`)**: Exits non-zero if `leakageViolations > 0`, `full_foundation.crossRegimeAntiBleedRate < 0.95`, `full_foundation.meanReciprocalRank <= lexical_only.meanReciprocalRank`, `checks.fprKept >= 0.01`, or `selfRepair.recoveryRate < 0.95`.
- **Out-of-Repo Standalone CLI Smoke Verification (`pnpm verify:standalone` / `packages/agent/test/standalone-cli.test.ts`)**: Spawns built `packages/agent/dist/cli.js` directly from an isolated temp directory outside the repository to verify 10 commands (`palate --help`, `init --global`, `init --skip-agents`, `record --global`, `doctor --json`, `export-rules`, `bundle export`, `tokens --format css`, `diff`, and `bookmarklet`).
- **Tag-Driven Release Pipeline (`.github/workflows/release.yml`)**: Runs all verification gates on `v*` tags (and manual `workflow_dispatch`) before publishing the 6 runtime packages with provenance when `NPM_TOKEN` is configured (falling back safely to `--dry-run` otherwise).
