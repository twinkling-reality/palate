# Verification & Acceptance-Gated Checks

Palate verifies outputs before they reach the human across deterministic static constraints, pluggable cross-medium checks (including live headless Chrome probes and local file extractors), acceptance-gated trajectory checks, zero-leakage causal replay, and an automatic 4-tier escalation router.

## Tier 1: Static IR, Token, Motion, and Voice Constraints (`@palate/solver`)

- **Color Polarity & APCA `0.0.98G-4g` Contrast**: Exact sRGB to Oklab to OKLCH transforms with binary-search lightness reconciliation preserving hue until `|Lc| >= minApcaLc`.
- **Sparse Empirical Pairings**: Surface-to-ink polarity (`derivePolarityInk`), hue-matched border tinting on chromatic fills (`deriveTintedBorder`), sub-15px typography weight floor (`>= 400`), and grid-snapped `2 px` or `4 px` rhythm.
- **Radius Budget & Concentric Corners**: Structural corner cardinality capped at 4 (excluding `0` and pill `>= 999 px`) and concentric inner radius clamped to `max(0, r_outer - padding)`.
- **Motion Kinematics**: Bernstein cubic-bezier velocity, acceleration, and overshoot analysis, spring damping ratio `zeta`, rejection of linear UI state transitions, and cross-modal energy congruence with restrained voice registers.
- **Voice Slot Grammar**: Per-slot casing (`title_case`, `sentence_case`, `uppercase`, `lowercase`, `bracketed_lower`), word ceilings, zero em dashes (`U+2014`), zero exclamation marks, and banned filler checks.

## Tier 2: Pluggable Cross-Medium Checks, Live Chromium Probes, and Local File Extractors (`@palate/solver` + `@palate/dissect`)

`MediumAdapterRegistry` provides deterministic checks and structured diffing across all supported observation mediums:

| Medium | Local Extractor Inputs | Built-In Deterministic Checks |
| --- | --- | --- |
| `web_dom` | Live URLs / HTML via headless Chromium CDP (desktop `1440x900`, mobile `390x844`, `:hover`/`:focus-visible` via `CSS.forcePseudoState`, `--*` CSS vars, reduced motion) | `actions_on_one_axis`, `row_same_size`, `min_hit_target` (`>= 24x24` px), `one_surface`, `sections_start_closed`, `opens_beside`, `opens_on_controls`, `no_em_dash`, `no_middle_dots`, `no_eyebrow_count`, `apca_contrast`, `no_overlapping_text`, `hover_wash_only`, `reduced_motion_declared`. |
| `timeline_cut` | `.fcpxml` (Final Cut Pro XML) and `.edl` (CMX 3600 EDL) | `max_held_frame_ms`, `shot_duration_bounds`, `cut_pacing_variance`. |
| `audio_mix` | `.wav`, `.mp3`, `.flac`, `.m4a`, `.aac`, `.ogg` via `ffmpeg` (`ebur128` + `silencedetect` via `execFile`, with structured fallback) | `integrated_loudness_lufs`, `true_peak_ceiling_db`, `speech_music_ducking_db`. |
| `prose_doc` | `.md`, `.txt`, `.diff`, `.patch`, READMEs | `no_em_dash`, `max_avg_sentence_words`, `no_banned_filler`. |
| `custom` | Open typed JSON key-value metrics | `metric_bounds` plus any caller-registered custom `MediumAdapter`. |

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

## Hybrid Retrieval & Zero-Leakage Causal Replay Benchmark (`palate eval`)

`retrieveBrief` (`packages/store/src/store.ts`) ranks historical trajectories deterministically without network calls by combining Okapi BM25/IDF lexical relevance, ontology/facet proximity, exponential recency decay, and check-health weighting.

`runCausalReplayEval` (`palate eval`) replays active trajectories from `.palate/store/palate.db` (or the 19-trajectory multi-domain public fixture corpus spanning `web_dom`, `prose_doc`, `timeline_cut`, and `audio_mix` with superseded taste shifts) in strict chronological order (`recordedAt < t` strictly enforced at every step, reporting `leakageViolations`):

- Retrieval `Hit@K` and Mean Reciprocal Rank (`MRR`)
- Acceptance-gated check separation: True Positive Rate on rejected observations (`tprRejected`) vs False Positive Rate on later kept observations (`fprKept`), plus simulated auto-narrowed and auto-detached lifecycle counts
- Optional multi-arm both-orders ablations (`raw` vs `rules` vs `palate_hybrid`, or cross-model comparisons across Nemotron Nano, Super, and Ultra) with token, latency, and USD cost telemetry
