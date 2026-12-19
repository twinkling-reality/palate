# Palate Data Model

Palate stores concrete before/after creative evidence at the bottom, keeps exact math for measurable physical invariants across mediums, synthesizes inferred taste axioms with provenance links, and uses its 4-layer ontology on top as a navigation and teaching map.

## Three Layers

### 1. Lossless Cross-Medium Bottom Layer (`trajectory.ts`)

The bottom layer stores concrete before/after evidence directly in the local append-only SQLite WAL ledger (`.palate/store/palate.db`):

- **`RenderedObservation` (`palate.observation/v1`)**: Backward-compatible observation envelope supporting a discriminated `ObservationPayload` union (`medium` + `payload`) across 5 medium types:
  - `web_dom`: W3C accessibility roles and names, viewport/document bounding boxes, text ink extents, computed style tokens, padding, corner radii, copy lines, CDP `forcePseudoState` `:hover`/`:focus-visible` probes (`interactiveStates`), extracted CSS custom properties (`cssCustomProperties`), `@media (prefers-reduced-motion)` flag (`reducedMotionDeclared`), and `390x844` mobile layout metrics (`mobileSnapshot`). Legacy `palate.observation/v1` objects without `payload` resolve transparently to `web_dom`.
  - `timeline_cut`: Ordered shot list (`id`, `label`, `durationMs`, `heldFrameMs`, `transitionKind`, `jCutOffsetMs`), `pacingVariance`, optional `fps`, and `aspectRatio`. Populated directly from `.fcpxml` or `.edl` files via `packages/dissect/src/timeline.ts`.
  - `audio_mix`: Integrated `lufs`, `truePeakDb`, `speechToMusicDb`, `silenceGapMs`, and `stemBalance` gain map. Populated via `ffmpeg`/`ffprobe` (`ebur128` + `silencedetect`) or structured fallback in `packages/dissect/src/audio.ts`.
  - `prose_doc`: Typed blocks (`heading`, `paragraph`, `label`, `caption`), `sentenceLengths`, `punctuationCounts` (`emDash`, `exclamation`, `middleDot`, `semicolon`), and `registerCues`. Populated from `.md`, `.txt`, or `.diff` files via `packages/dissect/src/prose.ts`.
  - `custom`: Open `mediumName` and typed key-value `metrics` map (`number | string | boolean`) for hardware, CAD, 3D/spatial, or native mediums.
- **`RenderedDiff` and `computeCrossMediumDiff`**: Deterministic diff computed from `(beforeRejected, afterKept)` observations capturing web DOM box/style/copy/topology deltas alongside structured `mediumDeltas` and `changedItems` for any `MediumAdapter`.
- **`PreferenceTrajectory` (`palate.trajectory/v1`)**: Append-only `(context, beforeRejected, afterKept, ownerWords, recordedAt, scope, standing, supersededBy)` records. Newer taste invalidates older records through `supersededBy` rather than deleting history.
- **`AcceptanceGatedCheck`**: Executable predicates tagged with optional `medium` and synthesized from a teaching trajectory. Schema validation enforces that a check cannot enter `active` or `narrowed` state unless `verifiedOnTeachingPair.failedBefore && verifiedOnTeachingPair.passedAfter` both hold.
- **SQLite Ledger Tables and Local Ephemeral Buffers (`@palate/store`)**:
  - `ledger_events`: Immutable SHA-256 hash-chained event log (`source_ingested`, `source_standing_updated`, `skill_ingested`, `trajectory_recorded`, `trajectory_superseded`, `check_evaluated`, `craft_progressed`), mirrored to `ledger.jsonl`.
  - `watcher_offsets`: Privacy-hashed file keys, byte cursors, human turn counts, and processed turn IDs for idempotent read-only transcript watching.
  - `model_usage`: Append-only telemetry table tracking `recorded_at`, `tier` (`tier0`..`tier3`), `preset`, `model`, `is_local`, `operation`, `prompt_tokens`, `completion_tokens`, `estimated_cost_usd`, and `latency_ms`. Used by `getCumulativeRemoteSpendUsd` to enforce `PALATE_MAX_SPEND_USD` strictly across invocations.
  - `.palate/store/pending-snapshots/`: Gitignored bounded ring buffer of pre-edit and post-edit `RenderedObservation` JSON captures written by `palate hook pre-edit|post-edit`, paired automatically when rejection turns occur, and pruned automatically.

### 2. Strict Physical Math + Open Paradigm Descriptors (`schema.ts`, `dtcg.ts`)

`DesignIR` (`palate.ir/v1`, `palate.ir/v2`, and `palate.ir/v3`) splits hard physical/perceptual invariants from evolving interface paradigms:

- **Strict typed invariants**: OKLCH tuples, 6/8-digit hex colors, APCA `Lc` contrast pairs, `2 px` or `4 px` spacing grids, cubic-bezier/spring physics, type role ladders, voice slot casing and punctuation bounds, 18 deterministic `CodeTraits`, and W3C DTCG `2025.10` token export (`exportToDTCG`).
- **Measured vs inferred separation**: Every color token, type role, curve, exemplar, and synthesized axiom carries `epistemic: "measured" | "inferred"`. Multimodal VLM dissection merges semantic proportion, brand personality, negative-space rhythm, and anti-exemplars strictly as `epistemic: "inferred"` without overwriting measured tokens.
- **Open extensible descriptors**: Categorical fields (`topology`, `elevationModel`, `cornerStrategy`, `hierarchyMode`, `register`, `productType`, `platform`, `moment`, `formFactor`, `globalNavStyle`, `inspectSurface`) accept any path-safe non-empty descriptor string alongside canonical constant lists so novel WebGPU, spatial, or future paradigms never fail schema validation.

### 3. Synthesized Axioms, Navigation Ontology, and Craft Lens (`synthesis.ts`, `ontology.ts`, `craft.ts`)

- **`OwnerTasteAxiom` (`packages/graph/src/synthesis.ts`)**: Deterministic synthesis over active non-superseded trajectories sharing check kinds, facets, or delta directions (minimum 2 independent supporting trajectories). Every axiom explicitly carries `epistemic: "inferred"`, `id`, `title`, `statement`, `medium`, `facet`, `checkKind`, `supportCount`, `confidence`, and `sourceTrajectoryIds` so every synthesized rule traces back to real before/after evidence.
- **Axiom vs Skill Contradictions**: `detectAxiomSkillContradictions` flags external skill rules (`AGENTS.md`, `SKILL.md`, `.cursor/rules/*`) that conflict with owner-evidenced axioms, enforcing that the owner's own judgement outranks every external skill or reference.
- **4-Layer + Facets Ontology & Craft Vocabulary**: `Dimensions` (Look, Motion, Words, Layout, Information, Behaviour, Sound, Haptics), `Combinations`, `Quality`, `Practice`, `Facets` (Time, Provenance, Occasion, Form Factor), 8 typed link kinds (`touches`, `judges`, `varies_with`, `shapes`, `pairs_with`, `supports`, `contradicts`, `replaces`), and `CRAFT_VOCABULARY` monotonic zero-score mastery (`unseen -> met -> guided -> unaided -> explained`).
