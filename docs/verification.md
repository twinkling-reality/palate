# Verification & Acceptance-Gated Checks

Palate verifies generated interfaces before they reach the human across three deterministic tiers plus an optional open-model critic for subjective nuance.

## Tier 1: Static IR, Token, Motion, and Voice Constraints (`@palate/solver`)

- **Color Polarity & APCA `0.0.98G-4g` Contrast**: Exact sRGB to Oklab to OKLCH transforms with binary-search lightness reconciliation preserving hue until `|Lc| >= minApcaLc`.
- **Sparse Empirical Pairings**: Surface-to-ink polarity (`derivePolarityInk`), hue-matched border tinting on chromatic fills (`deriveTintedBorder`), sub-15px typography weight floor (`>= 400`), and grid-snapped `2 px` or `4 px` rhythm.
- **Radius Budget & Concentric Corners**: Structural corner cardinality capped at 4 (excluding `0` and pill `>= 999 px`) and concentric inner radius clamped to `max(0, r_outer - padding)`.
- **Motion Kinematics**: Bernstein cubic-bezier velocity, acceleration, and overshoot analysis, spring damping ratio `zeta`, rejection of linear UI state transitions, and cross-modal energy congruence with restrained voice registers.
- **Voice Slot Grammar**: Per-slot casing (`title_case`, `sentence_case`, `uppercase`, `lowercase`, `bracketed_lower`), word ceilings, zero em dashes (`U+2014`), zero exclamation marks, and banned filler checks.

## Tier 2: Live Chromium Geometry & Accessibility Probes (`@palate/agent` + `@palate/solver`)

Headless Chromium driven over the Chrome DevTools Protocol captures a lossless `RenderedObservation` at shipped desktop and mobile viewports (default `1440x900`), measuring:
- Accessibility roles, heading hierarchy, and interactive hit targets (`>= 24x24` CSS px per WCAG 2.2 2.5.8).
- Document-relative box geometry, text ink extents, non-overlapping text bounds, and live APCA contrast against actual rendered surfaces.
- Structural layout invariants: `actions_on_one_axis`, `row_same_size`, `opens_beside`, `opens_on_controls`, `one_surface`, `sections_start_closed`, `no_em_dash`, `no_middle_dots`, and `no_eyebrow_count`.

## Tier 3: Acceptance-Gated Trajectory Checks

Rules written in prose drift when agents ignore them or when over-broad rules false-alarm on later work. Palate gates every synthesized check on empirical separation:

1. **Teaching-Pair Gate (`synthesizeAndGateCheck`)**: A candidate check is evaluated against both `beforeRejected` and `afterKept` rendered observations. It activates (`gateState: "active"`) only when `failedBefore === true && passedAfter === true`. Checks that fail to separate their teaching pair remain `"pending"`.
2. **Later-Kept Regression Gate (`PalateStore.recordLaterKeptEvaluation`)**: When an active platform-scoped check false-alarms on a later kept render in scope, `@palate/store` automatically narrows it to `surface` scope (`gateState: "narrowed"`). A repeated false alarm detaches it (`gateState: "detached"`) while preserving the full history in the append-only ledger.
3. **7-Step Process Gate (`evaluateProcessStandard`)**: Evaluates concept rationale, licensed references, explicit geometry, real-size context tests, family fit, traceable provenance hidden at rest, and option trade-offs, enforcing that `"unknown"` never counts as `"pass"`.

## Optional Subjective Critic (~30% Nuance)

For aesthetics, visual balance, and copy nuance that mechanical predicates cannot capture, `@palate/agent` provides a pluggable `ModelWorker` seam (local OpenAI-compatible servers or opt-in cloud endpoints with explicit spend caps) that evaluates candidates in both option orders and abstains when orders disagree.
