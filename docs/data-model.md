# Palate Data Model

Palate stores concrete before/after creative evidence at the bottom, keeps exact math for measurable physical invariants across mediums, and uses its 4-layer ontology on top as a navigation and teaching map.

## Three Layers

### 1. Lossless Cross-Medium Bottom Layer (`trajectory.ts`)

The bottom layer stores concrete before/after evidence directly in the local append-only SQLite WAL ledger (`.palate/store/palate.db`):

- **`RenderedObservation` (`palate.observation/v1`)**: Backward-compatible observation envelope supporting a discriminated `ObservationPayload` union (`medium` + `payload`) across 5 medium types:
  - `web_dom`: W3C accessibility roles and names, viewport/document bounding boxes, text ink extents, computed style tokens, padding, corner radii, copy lines, CDP `forcePseudoState` `:hover`/`:focus-visible` probes (`interactiveStates`), extracted CSS custom properties (`cssCustomProperties`), `@media (prefers-reduced-motion)` flag (`reducedMotionDeclared`), and `390x844` mobile layout metrics (`mobileSnapshot`). Legacy `palate.observation/v1` objects without `payload` resolve transparently to `web_dom`.
  - `timeline_cut`: Ordered shot list (`id`, `label`, `durationMs`, `heldFrameMs`, `transitionKind`, `jCutOffsetMs`), `pacingVariance`, optional `fps`, and `aspectRatio`.
  - `audio_mix`: Integrated `lufs`, `truePeakDb`, `speechToMusicDb`, `silenceGapMs`, and `stemBalance` gain map.
  - `prose_doc`: Typed blocks (`heading`, `paragraph`, `label`, `caption`), `sentenceLengths`, `punctuationCounts` (`emDash`, `exclamation`, `middleDot`, `semicolon`), and `registerCues`.
  - `custom`: Open `mediumName` and typed key-value `metrics` map (`number | string | boolean`) for hardware, CAD, 3D/spatial, or native mediums.
- **`RenderedDiff` and `computeCrossMediumDiff`**: Deterministic diff computed from `(beforeRejected, afterKept)` observations capturing web DOM box/style/copy/topology deltas alongside structured `mediumDeltas` and `changedItems` for any `MediumAdapter`.
- **`PreferenceTrajectory` (`palate.trajectory/v1`)**: Append-only `(context, beforeRejected, afterKept, ownerWords, recordedAt, scope, standing, supersededBy)` records. Newer taste invalidates older records through `supersededBy` rather than deleting history.
- **`AcceptanceGatedCheck`**: Executable predicates tagged with optional `medium` and synthesized from a teaching trajectory. Schema validation enforces that a check cannot enter `active` or `narrowed` state unless `verifiedOnTeachingPair.failedBefore && verifiedOnTeachingPair.passedAfter` both hold.
- **Ledger Events and Auxiliary State (`@palate/store`)**: Immutable SHA-256 hash-chained events (`source_ingested`, `source_standing_updated`, `skill_ingested`, `trajectory_recorded`, `trajectory_superseded`, `check_evaluated`, `craft_progressed`) plus the `watcher_offsets` SQLite table storing privacy-hashed file keys, byte cursors, human turn counts, and processed turn IDs for idempotent read-only transcript watching.

### 2. Strict Physical Math + Open Paradigm Descriptors (`schema.ts`, `dtcg.ts`)

`DesignIR` (`palate.ir/v1`, `palate.ir/v2`, and `palate.ir/v3`) splits hard physical/perceptual invariants from evolving interface paradigms:

- **Strict typed invariants**: OKLCH tuples, 6/8-digit hex colors, APCA `Lc` contrast pairs, `2 px` or `4 px` spacing grids, cubic-bezier/spring physics, type role ladders, voice slot casing and punctuation bounds, 18 deterministic `CodeTraits`, and W3C DTCG `2025.10` token export (`exportToDTCG`).
- **Measured vs inferred separation**: Every color token, type role, curve, and exemplar carries `epistemic: "measured" | "inferred"`. Multimodal VLM dissection merges semantic proportion, brand personality, negative-space rhythm, and anti-exemplars strictly as `epistemic: "inferred"` without overwriting measured tokens.
- **Open extensible descriptors**: Categorical fields (`topology`, `elevationModel`, `cornerStrategy`, `hierarchyMode`, `register`, `productType`, `platform`, `moment`, `formFactor`, `globalNavStyle`, `inspectSurface`) accept any path-safe non-empty descriptor string alongside canonical constant lists so novel WebGPU, spatial, or future paradigms never fail schema validation.

### 3. Human Navigation & Craft Lens (`ontology.ts`, `craft.ts`)

The 4-layer + Facets ontology (`Dimensions`: Look, Motion, Words, Layout, Information, Behaviour, Sound, Haptics; `Combinations`; `Quality`; `Practice`; `Facets`: Time, Provenance, Occasion, Form Factor) and 8 typed link kinds (`touches`, `judges`, `varies_with`, `shapes`, `pairs_with`, `supports`, `contradicts`, `replaces`) act strictly as a human-legible navigation, tagging, and teaching lens over trajectories and references.

Real craft vocabulary (`CRAFT_VOCABULARY`) tracks monotonic zero-score mastery (`unseen -> met -> guided -> unaided -> explained`) with principle names, aliases, and measurable signals, surfacing quietly only on natural correction moments or on-demand exploration.
