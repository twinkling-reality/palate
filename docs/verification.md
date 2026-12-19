# Verification & Acceptance-Gated Checks

Palate verifies outputs before they reach the human across deterministic static constraints, pluggable cross-medium checks (including live headless Chrome probes), acceptance-gated trajectory checks, zero-leakage causal replay, and an optional two-stage open-model critic.

## Tier 1: Static IR, Token, Motion, and Voice Constraints (`@palate/solver`)

- **Color Polarity & APCA `0.0.98G-4g` Contrast**: Exact sRGB to Oklab to OKLCH transforms with binary-search lightness reconciliation preserving hue until `|Lc| >= minApcaLc`.
- **Sparse Empirical Pairings**: Surface-to-ink polarity (`derivePolarityInk`), hue-matched border tinting on chromatic fills (`deriveTintedBorder`), sub-15px typography weight floor (`>= 400`), and grid-snapped `2 px` or `4 px` rhythm.
- **Radius Budget & Concentric Corners**: Structural corner cardinality capped at 4 (excluding `0` and pill `>= 999 px`) and concentric inner radius clamped to `max(0, r_outer - padding)`.
- **Motion Kinematics**: Bernstein cubic-bezier velocity, acceleration, and overshoot analysis, spring damping ratio `zeta`, rejection of linear UI state transitions, and cross-modal energy congruence with restrained voice registers.
- **Voice Slot Grammar**: Per-slot casing (`title_case`, `sentence_case`, `uppercase`, `lowercase`, `bracketed_lower`), word ceilings, zero em dashes (`U+2014`), zero exclamation marks, and banned filler checks.

## Tier 2: Pluggable Cross-Medium Checks & Live Chromium Probes (`@palate/solver` + `@palate/dissect`)

`MediumAdapterRegistry` provides deterministic checks and structured diffing across all supported observation mediums:

| Medium | Built-In Deterministic Checks |
| --- | --- |
| `web_dom` | `actions_on_one_axis`, `row_same_size`, `min_hit_target` (`>= 24x24` px), `one_surface`, `sections_start_closed`, `opens_beside`, `opens_on_controls`, `no_em_dash`, `no_middle_dots`, `no_eyebrow_count`, `apca_contrast`, `no_overlapping_text`, `hover_wash_only` (via CDP `CSS.forcePseudoState`), and `reduced_motion_declared` (`@media (prefers-reduced-motion)`). Live Chromium probes capture desktop (`1440x900`), mobile (`390x844` overflow & hit targets), CSS custom properties (`--*`), and interactive pseudo-states in one session. |
| `timeline_cut` | `max_held_frame_ms`, `shot_duration_bounds`, `cut_pacing_variance`. |
| `audio_mix` | `integrated_loudness_lufs`, `true_peak_ceiling_db`, `speech_music_ducking_db`. |
| `prose_doc` | `no_em_dash`, `max_avg_sentence_words`, `no_banned_filler`. |
| `custom` | `metric_bounds` plus any caller-registered custom `MediumAdapter`. |

## Tier 3: Acceptance-Gated Trajectory Checks

Rules written in prose drift when agents ignore them or when over-broad rules false-alarm on later work. Palate gates every synthesized check uniformly across all `MediumAdapter` implementations on empirical separation:

1. **Teaching-Pair Gate (`synthesizeAndGateCheck`)**: A candidate check is evaluated against both `beforeRejected` and `afterKept` observations. It activates (`gateState: "active"`) only when `failedBefore === true && passedAfter === true`. Checks that fail to separate their teaching pair remain `"pending"`.
2. **Later-Kept Regression Gate (`PalateStore.recordLaterKeptEvaluation`)**: When an active broad-scoped check false-alarms on a later kept observation in scope, `@palate/store` automatically narrows it to `surface` scope (`gateState: "narrowed"`). A repeated false alarm detaches it (`gateState: "detached"`) while preserving the full history in the append-only ledger.
3. **7-Step Process Gate (`evaluateProcessStandard`)**: Evaluates concept rationale, licensed references, explicit geometry, real-size context tests, family fit, traceable provenance hidden at rest, and option trade-offs, enforcing that `"unknown"` never counts as `"pass"`.

## Two-Stage Pre-Review Gate (`runPreReviewGate`)

To prevent spending remote model tokens on broken builds:

1. **Stage 1 (`$0` deterministic gate)**: Runs Tier 1 static checks and Tier 2 live Chrome / medium checks. If Stage 1 fails, `runPreReviewGate` short-circuits immediately (`shortCircuitedAt: "stage1"`, `stage2Skipped: true`) with zero external model calls.
2. **Stage 2 (optional subjective critic)**: Only if Stage 1 passes and a `ModelWorker` is configured (local Ollama/MLX or spend-capped Nebius Token Factory NVIDIA Nemotron), Palate runs `evaluateSubjectivePairwise` in both A/B presentation orders and abstains honestly whenever orders disagree.

## Zero-Leakage Causal Replay Benchmark (`palate eval`)

`runCausalReplayEval` replays active trajectories from `.palate/store/palate.db` or a JSON/JSONL benchmark file in strict chronological order (`recordedAt < t` strictly enforced at every step, reporting `leakageViolations`). It computes:

- Retrieval `Hit@K` and Mean Reciprocal Rank (`MRR`)
- Acceptance-gated check separation: True Positive Rate on rejected observations (`tprRejected`) vs False Positive Rate on later kept observations (`fprKept`), plus simulated auto-narrowed and auto-detached lifecycle counts
- Optional multi-arm both-orders ablations (`raw` vs `rules` vs `palate_hybrid`, or cross-model comparisons across Nemotron Nano, Super, and Ultra) with token, latency, and USD cost telemetry
