# Palate Data Model

Palate stores concrete before/after UI evidence at the bottom, keeps exact math for measurable physical invariants, and uses its 4-layer ontology on top as a navigation and teaching map.

## Three Layers

### 1. Lossless Bottom Layer (`trajectory.ts`)

The bottom layer stores concrete design evidence directly in a local append-only provenance ledger:

- **`RenderedObservation` (`palate.observation/v1`)**: W3C accessibility roles and names, viewport/document bounding boxes, text ink extents, computed style tokens, padding, corner radii, copy lines, optional path-sanitized structural code diff summaries, and optional local frame hashes.
- **`RenderedDiff`**: Deterministic diff computed from `(beforeRejected, afterKept)` observations capturing added/removed/moved boxes, style changes, copy changes, and structural topology signals (main content shift, button row spread, navigation landmark delta, view switcher delta).
- **`PreferenceTrajectory` (`palate.trajectory/v1`)**: Append-only `(context, beforeRejected, afterKept, ownerWords, recordedAt, scope, standing, supersededBy)` records. Newer taste invalidates older records through `supersededBy` rather than deleting history.
- **`AcceptanceGatedCheck`**: Executable render/structure predicates synthesized from a teaching trajectory. Schema validation enforces that a check cannot enter `active` or `narrowed` state unless `verifiedOnTeachingPair.failedBefore && verifiedOnTeachingPair.passedAfter` both hold.

### 2. Strict Physical Math + Open Paradigm Descriptors (`schema.ts`, `dtcg.ts`)

`DesignIR` (`palate.ir/v1`, `palate.ir/v2`, and `palate.ir/v3`) splits hard physical/perceptual invariants from evolving interface paradigms:

- **Strict typed invariants**: OKLCH tuples, 6/8-digit hex colors, APCA `Lc` contrast pairs, `2 px` or `4 px` spacing grids, cubic-bezier/spring physics, type role ladders, voice slot casing and punctuation bounds, 18 deterministic `CodeTraits`, and W3C DTCG `2025.10` token export (`exportToDTCG`).
- **Open extensible descriptors**: Categorical fields (`topology`, `elevationModel`, `cornerStrategy`, `hierarchyMode`, `register`, `productType`, `platform`, `moment`, `formFactor`, `globalNavStyle`, `inspectSurface`) accept any path-safe non-empty descriptor string alongside canonical constant lists so novel WebGPU, spatial, or future UI paradigms never fail schema validation.

### 3. Human Navigation & Craft Lens (`ontology.ts`, `craft.ts`)

The 4-layer + Facets ontology (`Dimensions`: Look, Motion, Words, Layout, Information, Behaviour, Sound, Haptics; `Combinations`; `Quality`; `Practice`; `Facets`: Time, Provenance, Occasion, Form Factor) and 8 typed link kinds (`touches`, `judges`, `varies_with`, `shapes`, `pairs_with`, `supports`, `contradicts`, `replaces`) act strictly as a human-legible navigation, tagging, and teaching lens over trajectories and references.

Real craft vocabulary (`CRAFT_VOCABULARY`) tracks monotonic zero-score mastery (`unseen -> met -> guided -> unaided -> explained`) with principle names, aliases, and measurable signals, surfacing quietly only on natural correction moments or on-demand exploration.
