# Palate Architecture

Palate is built so that your design memory gets more useful as coding agents improve, instead of trapping taste in brittle markdown prose or rigid categories.

## How the Layers Fit Together

```mermaid
flowchart TB
  subgraph Top["Top Layer: Human Navigation and Craft Lens"]
    Ontology["4-Layer + Facets Ontology (Dimensions, Combinations, Quality, Practice, Facets)"]
    Craft["On-Demand Craft Vocabulary (unseen -> met -> guided -> unaided -> explained)"]
    Vis["@palate/visualizer (Code-Split WebGL2 Continuum + Live Local Store Controls + Medium Filters)"]
  end

  subgraph Middle["Middle Layer: Model-Agnostic Retrieval, Dissection, Eval, and Opt-In Workers"]
    Brief["Hybrid Brief Compiler (Nearest Whole Reference + Top-K Cross-Medium Trajectories + Active Checks)"]
    Compose["Whole-Module Composer (Zero Loose-Part Averaging)"]
    Flywheel["Deep CDP Dissector (Desktop+Mobile+Hover) + Read-Only Session Watcher (palate watch)"]
    Workers["Opt-In Workers (Nebius Token Factory Nemotron / Local Ollama / MLX): VLM Dissect, Pre-Review Gate, Eval, Distill"]
    MCP["@palate/agent MCP Server (6 Tools) + CLI"]
  end

  subgraph Bottom["Bottom Layer: Lossless Local Provenance and Physical Math"]
    Ledger["@palate/store SQLite WAL + SHA-256 Hash Chain + JSONL Mirror + Watcher Offsets"]
    Traj["PreferenceTrajectory (Cross-Medium ObservationPayload: web_dom, timeline_cut, audio_mix, prose_doc, custom)"]
    Math["@palate/solver (OKLCH, APCA 0.0.98G-4g, Kinematics, Voice Grammar, Pluggable MediumAdapter Checks)"]
  end

  Top --> Middle
  Middle --> Bottom
```

## Core Design Decisions

### 1. Trajectory-First Provenance (Append-Only, Never Deleted)

Taste shifts over time. Instead of overwriting a flat config file, `@palate/store` appends every source ingestion, source standing update, skill import, trajectory recording, supersession, check evaluation, and craft progression as an immutable SHA-256 hash-chained event in `.palate/store/palate.db` (SQLite WAL mode) with a mirrored `ledger.jsonl` log.

When newer preference invalidates an older choice, `supersedeTrajectory` records a `supersededBy` link and detaches checks owned by the superseded record. Retrieval and active checks ignore superseded items while full history remains auditable and exportable.

### 2. Cross-Medium `ObservationPayload` and Pluggable `MediumAdapter` Registry

Software UI is only one creative medium. `@palate/ir` extends `palate.observation/v1` with a backward-compatible discriminated `ObservationPayload` union (`web_dom`, `timeline_cut`, `audio_mix`, `prose_doc`, and open `custom` key-value metrics). `@palate/solver` dispatches diffing (`computeCrossMediumDiff`) and check synthesis (`synthesizeAndGateCheck`) through `MediumAdapterRegistry`, keeping exact typed physical math for every medium while allowing new adapters to plug in without altering the ledger or retrieval engine.

### 3. Whole-Module Composition Over Loose-Part Averaging

Averaging independent tokens across unrelated sites produces incoherent interfaces (dark-ground radii mixed with light-surface strokes and mismatched ink contrast). `@palate/solver`'s `composeIR` selects whole coherent modules (`visual`, `typography`, `layout`, `components`, `motion`, `voice`) from real active references (blocking `record_only` and `superseded` sources unless explicitly overridden) and reconciles cross-module seams deterministically via `solveIR`.

### 4. Acceptance-Gated Executable Checks and Zero-Leakage Causal Replay

Prose guidance is easy for an agent to misread and easy for an author to over-generalize. Whenever a trajectory includes `beforeRejected` and `afterKept` observations in any supported medium:
1. `synthesizeAndGateCheck` runs candidate medium predicates against both states.
2. A check activates (`gateState: "active"`) only when `failedBefore === true && passedAfter === true`.
3. When later kept renders are verified with `isKeptRender: true`, a false alarm automatically narrows a broad check to surface scope (`"narrowed"`), and a repeated false alarm detaches it (`"detached"`).
4. `runCausalReplayEval` (`palate eval`) replays trajectories strictly chronologically (`timestamp < t`, zero future leakage) to measure retrieval hit rate, check TPR on rejected states, FPR on kept states, self-pruning counts, and optional both-orders multi-arm model ablations.

### 5. Autonomous Local Capture and Deep Live CDP Dissection

- `packages/dissect/src/cdp.ts` probes both desktop (`1440x900`) and mobile (`390x844`) viewports in one headless Chromium session, forces `:hover` and `:focus-visible` states via CDP `CSS.forcePseudoState` to measure border pops, focus outlines, and layout shift, extracts CSS custom properties (`--*`), and detects `@media (prefers-reduced-motion)` declarations.
- `packages/dissect/src/watcher.ts` (`palate watch`) reads local coding-agent JSONL session directories strictly read-only, skips symlinks, persists file byte offsets and processed turn IDs in SQLite `watcher_offsets`, recovers cleanly from log truncation/rotation, applies the P6 prefilter + human-origin guard + `0.7` confidence gate + secret/path/email redaction, and appends candidate trajectories into `.palate/store/palate.db`.

### 6. Local Sovereignty and Opt-In Nebius Token Factory + NVIDIA Nemotron Seams

- Private codebases, `.palate/store/palate.db`, session captures, and DPO/LoRA distillation bundles never leave the user's machine by default.
- Public fixtures store only official URLs, measured tokens, geometry, and synthetic specimens (enforced by `sanitizeIRForPublicExport` and `pnpm hygiene`).
- External model calls are strictly opt-in through `OpenAICompatModelWorker` and typed presets (`nebius-nemotron-nano`, `nebius-nemotron-super`, `nebius-nemotron-ultra`, `local-ollama`, `local-mlx`). Local loopback endpoints run at `$0`; remote endpoints default to `PALATE_MAX_SPEND_USD=0` (refusing unbudgeted outbound requests before hitting the network). Outbound text is redacted, VLM temp screenshots are deleted in `finally`, pre-review Stage 1 failures short-circuit at `$0`, and Stage 2 subjective critiques run both A/B presentation orders and abstain on disagreement.
- `@palate/visualizer` runs read-only on public fixtures by default, and exposes local-only dev-server write endpoints (`POST /api/palate/standing`, `POST /api/palate/supersede`) when `.palate/store/` exists.

### 7. Zero-Friction Mutual Craft Learning

Palate never interrupts autonomous agent runs with modal quizzes, approval dialogs, or numeric scores. Craft concepts (`CRAFT_VOCABULARY`) advance monotonically (`unseen -> met -> guided -> unaided -> explained`) and appear in exactly two natural places:
1. A quiet single-line `quietCraftNote` returned when a human records a correction trajectory via `palate_record_trajectory`.
2. On-demand inside `@palate/visualizer`'s flat docked sheet (`History -> Craft`).
