# Palate Architecture

Palate is built so that your design memory gets more useful as coding agents improve, instead of trapping taste in brittle markdown prose or rigid categories.

## How the Layers Fit Together

```mermaid
flowchart TB
  subgraph Top["Top Layer: Human Navigation and Craft Lens"]
    Ontology["4-Layer + Facets Ontology (Dimensions, Combinations, Quality, Practice, Facets)"]
    Craft["On-Demand Craft Vocabulary (unseen -> met -> guided -> unaided -> explained)"]
    Vis["@palate/visualizer (WebGL2 3D Continuum + Focus Stage + Docked Sheet)"]
  end

  subgraph Middle["Middle Layer: Model-Agnostic Retrieval and Composition"]
    Brief["Hybrid Brief Compiler (Nearest Whole Reference + Top-K Trajectories + Active Checks)"]
    Compose["Whole-Module Composer (Zero Loose-Part Averaging)"]
    Critic["Optional Pluggable ModelWorker (Local Ollama/vLLM or Spend-Capped Cloud)"]
    MCP["@palate/agent MCP Server (6 Tools) + Live Chromium CDP Verifier"]
  end

  subgraph Bottom["Bottom Layer: Lossless Local Provenance and Physical Math"]
    Ledger["@palate/store SQLite WAL + SHA-256 Hash Chain + JSONL Mirror"]
    Traj["PreferenceTrajectory (beforeRejected -> afterKept RenderedObservations)"]
    Math["@palate/solver (OKLCH, APCA 0.0.98G-4g, Kinematics, Voice Grammar, Acceptance-Gated Checks)"]
  end

  Top --> Middle
  Middle --> Bottom
```

## Core Design Decisions

### 1. Trajectory-First Provenance (Append-Only, Never Deleted)

Taste shifts over time. Instead of overwriting a flat config file, `@palate/store` appends every source ingestion, skill import, trajectory recording, supersession, and check evaluation as an immutable SHA-256 hash-chained event in `.palate/store/palate.db` (SQLite WAL mode) with a mirrored `ledger.jsonl` log.

When newer preference invalidates an older choice, `supersedeTrajectory` records a `supersededBy` link. Retrieval and active checks ignore superseded items while full history remains auditable and exportable.

### 2. Strict Physical Math on Invariants, Open Descriptors on Paradigms

Physical and perceptual realities do not drift with framework trends:
- Human contrast perception obeys APCA `0.0.98G-4g` luminance polarity.
- Pointer actuation obeys minimum hit-target geometry (`>= 24x24` CSS px per WCAG 2.2 2.5.8).
- Motion kinematics obey cubic-bezier velocity/overshoot and spring damping ratio `zeta`.
- Copy slots obey explicit casing, word bounds, and punctuation rules.

By contrast, interface paradigms (`topology`, `elevationModel`, `register`, `productType`, `platform`, `formFactor`) evolve constantly. `@palate/ir` keeps exact Zod validation on physical math and leaves paradigm fields as path-safe open descriptors so novel WebGPU, spatial, or native paradigms validate without schema churn.

### 3. Whole-Module Composition Over Loose-Part Averaging

Averaging independent tokens across unrelated sites produces incoherent interfaces (dark-ground radii mixed with light-surface strokes and mismatched ink contrast). `@palate/solver`'s `composeIR` selects whole coherent modules (`visual`, `typography`, `layout`, `components`, `motion`, `voice`) from real active references (blocking `record_only` and `superseded` sources unless explicitly overridden) and reconciles cross-module seams deterministically via `solveIR`.

### 4. Acceptance-Gated Executable Checks

Prose guidance is easy for an agent to misread and easy for an author to over-generalize. Whenever a trajectory includes rendered `beforeRejected` and `afterKept` observations:
1. `synthesizeAndGateCheck` runs candidate render predicates against both snapshots.
2. A check activates (`gateState: "active"`) only when `failedBefore === true && passedAfter === true`.
3. When later kept renders are verified with `isKeptRender: true`, a false alarm automatically narrows a platform-wide check to surface scope (`"narrowed"`), and a second false alarm detaches it (`"detached"`).

### 5. Skill-vs-Code Contradiction Precedence

Installed design skill documents often contradict what an engineer actually ships in production. `@palate/graph`'s `analyzeClaimConnections` compares every skill claim with a typed `codeCheckId` against measured `CodeTraits` across active sources. Live shipped code and explicit owner trajectories outrank stale prose claims, and `compileDesignBrief` surfaces overridden claims explicitly so agents do not revert real decisions.

### 6. Local Sovereignty and Opt-In Open-Model Seams

- Private codebases, `.palate/store/palate.db`, session captures, and DPO exports never leave the user's machine by default.
- Public fixtures store only official URLs, measured tokens, geometry, and synthetic specimens (enforced by `sanitizeIRForPublicExport` and `pnpm hygiene`).
- External model calls are strictly opt-in through `OpenAICompatModelWorker`: local loopback endpoints run at `$0` cost, remote endpoints default to `PALATE_MAX_SPEND_USD=0` (refusing outbound requests until explicitly budgeted), outbound text is path-redacted, and pairwise critiques run both A/B orders and abstain on disagreement.

### 7. Zero-Friction Mutual Craft Learning

Palate never interrupts autonomous agent runs with modal quizzes, approval dialogs, or numeric scores. Craft concepts (`CRAFT_VOCABULARY`) advance monotonically (`unseen -> met -> guided -> unaided -> explained`) and appear in exactly two natural places:
1. A quiet single-line `quietCraftNote` returned when a human records a correction trajectory via `palate_record_trajectory`.
2. On-demand inside `@palate/visualizer`'s flat docked sheet (`History -> Craft`).
