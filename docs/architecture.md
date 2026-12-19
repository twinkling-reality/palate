# Palate Architecture

Palate is built so that your design memory gets sharper automatically during everyday work, instead of trapping taste in brittle markdown prose or manual CLI ceremonies.

## How the Layers Fit Together

```mermaid
flowchart TB
  subgraph Top["Top Layer: Zero-CLI Explorer, Human Navigation, and Craft Lens"]
    Ontology["4-Layer + Facets Ontology (Dimensions, Combinations, Quality, Practice, Facets)"]
    Axioms["Synthesized Owner Taste Axioms (Inferred with Source Trajectory Provenance)"]
    Vis["@palate/visualizer (Code-Split WebGL2 Continuum + URL Dissect + 8-Pair Calibrate + Export DPO)"]
  end

  subgraph Middle["Middle Layer: Invisible Automation, Hybrid Retrieval, Extractors, and Tiered Routing"]
    Auto["One-Command Onboarding (palate init) + Daemon (launchd/systemd) + Fail-Open Agent Hooks"]
    Brief["Hybrid Multi-Signal Brief Compiler (BM25 + Facet Proximity + Recency + Check Health + Axioms)"]
    Compose["Whole-Module Composer (Zero Loose-Part Averaging)"]
    Extract["CDP Dissector (Desktop+Mobile+Hover) + Local File Extractors (Prose, FCPXML/EDL, FFmpeg Audio)"]
    Router["Tiered Escalation Router (Tier 0 $0 -> Tier 1 Local/Nano -> Tier 2 Super/VL -> Tier 3 Ultra Offline)"]
    MCP["@palate/agent MCP Server (7 Tools) + CLI"]
  end

  subgraph Bottom["Bottom Layer: Lossless Local Provenance and Physical Math"]
    Ledger["@palate/store SQLite WAL + SHA-256 Hash Chain + watcher_offsets + model_usage + pending-snapshots"]
    Traj["PreferenceTrajectory (Cross-Medium ObservationPayload: web_dom, timeline_cut, audio_mix, prose_doc, custom)"]
    Math["@palate/solver (OKLCH, APCA 0.0.98G-4g, Kinematics, Voice Grammar, Pluggable MediumAdapter Checks)"]
  end

  Top --> Middle
  Middle --> Bottom
```

## Core Design Decisions

### 1. Zero-Friction Onboarding, Background Daemon, and Invisible Hooks

Palate is designed to operate silently after a single setup step:

- **`palate init` (`packages/agent/src/init.ts`)**: Creates `.palate/store/palate.db`, verifies `.gitignore` excludes `.palate/store/`, detects local coding agents (Claude Code, Cursor, Codex, Antigravity) using standard config paths, creates timestamped backups before idempotently wiring `palate mcp` and hook entries, ingests local skills/rules (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*`, `SKILL.md`), backfills local session transcripts read-only, and extracts workspace CSS/Tailwind/HTML design tokens. Supports `--dry-run` (zero writes) and `--skip-agents`.
- **`palate daemon` (`packages/agent/src/daemon.ts`)**: Generates and manages opt-in macOS `launchd` user agent plists or Linux `systemd --user` service units running `palate watch --interval 15` with logs written strictly inside gitignored `.palate/store/daemon.log`.
- **Fail-Open Agent Hooks (`packages/agent/src/hooks.ts`)**: `palate hook pre-edit|post-edit|prompt` runs with bounded timeouts (`<500ms` fast path when no dev server is reachable) and never blocks or errors the host coding agent:
  - Discovers `PALATE_DEV_URL` or standard localhost dev servers (`4173`, `5173`, `3000`, `3001`, `8080`).
  - Captures lightweight headless Chromium `RenderedObservation` snapshots on UI file edits into a bounded, auto-pruned ring buffer at `.palate/store/pending-snapshots/`.
  - Automatically pairs rejected pre-edit renders with kept post-edit renders when a human rejection turn arrives (either via `palate hook prompt` or `packages/dissect/src/watcher.ts`), appends the lossless trajectory to SQLite, and gates candidate checks via `synthesizeAndGateCheck`.
  - Detects unseen public `https://...` URLs mentioned in prompts, dissects them (using VLM enrichment automatically when `PALATE_NEBIUS_API_KEY` and `PALATE_MAX_SPEND_USD > 0` are configured), and caches them in `.palate/store/palate.db`.
  - Returns a compact `<400`-token context brief with top matching trajectories, synthesized axioms, active checks, and skill contradictions.

### 2. Trajectory-First Provenance (Append-Only, Never Deleted)

Taste shifts over time. Instead of overwriting a flat config file, `@palate/store` appends every source ingestion, source standing update, skill import, trajectory recording, supersession, check evaluation, and craft progression as an immutable SHA-256 hash-chained event in `.palate/store/palate.db` (SQLite WAL mode) with a mirrored `ledger.jsonl` log.

When newer preference invalidates an older choice, `supersedeTrajectory` records a `supersededBy` link and detaches checks owned by the superseded record. Retrieval, axiom synthesis, and active checks ignore superseded items while full history remains auditable and exportable.

### 3. Hybrid Multi-Signal Retrieval and Synthesized Owner Taste Axioms

- **`retrieveBrief` (`packages/store/src/store.ts`)**: Deterministic, zero-network hybrid ranker combining:
  1. Okapi BM25/IDF lexical relevance across scope, owner words, check kinds, and structured diff deltas.
  2. Ontology and facet proximity (medium, layer, topology, register, elevation model, product type, platform, surface).
  3. Exponential recency decay so newer non-superseded corrections outrank stale habits.
  4. Check-health weighting so trajectories backed by `active` checks with zero false alarms rank ahead of `narrowed` or `detached` checks.
- **Owner Taste Axioms (`packages/graph/src/synthesis.ts`)**: Clusters recurring kept trajectories sharing check kinds, facets, or delta directions (2+ independent edits) into synthesized `OwnerTasteAxiom` records explicitly tagged `epistemic: "inferred"` with full `sourceTrajectoryIds` provenance. `detectAxiomSkillContradictions` compares synthesized axioms against ingested external skill claims (`AGENTS.md`, `SKILL.md`) so owner-taste overrides surface automatically in briefs and graph views.

### 4. Cross-Medium `ObservationPayload`, Local Extractors, and Pluggable `MediumAdapter` Registry

`@palate/ir` models creative observations with a backward-compatible discriminated `ObservationPayload` union (`web_dom`, `timeline_cut`, `audio_mix`, `prose_doc`, and open `custom` key-value metrics). `@palate/dissect` extracts real local artifacts directly into typed payloads:

- **Web (`packages/dissect/src/cdp.ts`)**: Desktop (`1440x900`) and mobile (`390x844`) viewports in one headless Chromium session, live `:hover`/`:focus-visible` probes via CDP `CSS.forcePseudoState`, CSS custom properties (`--*`), and `@media (prefers-reduced-motion)` detection.
- **Prose (`packages/dissect/src/prose.ts`)**: Markdown, plain text, READMEs, and `git diff` hunks parsed into blocks, sentence lengths, punctuation counts (em dashes, exclamation marks, middle dots), banned filler counts, and register cues.
- **Timeline (`packages/dissect/src/timeline.ts`)**: Final Cut Pro XML (`.fcpxml`) and CMX 3600 EDL (`.edl`) files parsed into ordered shot durations, held frames, transition kinds, J-cut offsets, and pacing variance.
- **Audio (`packages/dissect/src/audio.ts`)**: Invokes `ffmpeg` / `ffprobe` via `execFile` (never shell strings) with `ebur128` and `silencedetect` filters to extract integrated LUFS, true peak dB, silence gaps, and speech/music balance, with a structured fallback when `ffmpeg` is absent.

`@palate/solver` dispatches diffing (`computeCrossMediumDiff`) and check synthesis (`synthesizeAndGateCheck`) uniformly through `MediumAdapterRegistry`.

### 5. Whole-Module Composition Over Loose-Part Averaging

Averaging independent tokens across unrelated sites produces incoherent interfaces. `@palate/solver`'s `composeIR` selects whole coherent modules (`visual`, `typography`, `layout`, `components`, `motion`, `voice`) from real active references (blocking `record_only` and `superseded` sources unless explicitly overridden) and reconciles cross-module seams deterministically via `solveIR`.

### 6. Local Sovereignty and Automatic Tiered Nebius Token Factory + NVIDIA Nemotron Routing

- Private codebases, `.palate/store/palate.db`, pending snapshots, daemon logs, and DPO/LoRA distillation bundles never leave the user's machine by default.
- Public fixtures store only official URLs, measured tokens, geometry, and synthetic specimens (enforced by `sanitizeIRForPublicExport` and `pnpm hygiene`).
- `runSmartTasteReview` (`packages/agent/src/router.ts`) routes model tiers automatically without manual preset switching:
  - **Tier 0 (`$0`, local)**: Deterministic `MediumAdapter` + live Chromium checks (short-circuits immediately on failure).
  - **Tier 1 (local Ollama/MLX `$0` or `nebius-nemotron-nano`)**: Fast subjective triage.
  - **Tier 2 (`nebius-nemotron-super` / `Super-VL`)**: Escalates only on Tier 1 low confidence/abstain or visual ambiguity (both-orders critique + optional VLM).
  - **Tier 3 (`nebius-nemotron-ultra`)**: Reserved for offline `palate distill prepare --enrich` teacher rationales and `palate eval` multi-model ablations.
- Every remote model call persists token and USD telemetry in SQLite `model_usage` and enforces `PALATE_MAX_SPEND_USD` cumulatively across runs (defaulting to `0`, cleanly degrading to Tier 0 offline whenever budget is `0` or exhausted).

### 7. Zero-CLI Visualizer and Mutual Craft Learning

- `@palate/visualizer` runs read-only on public fixtures by default, and exposes local-only dev-server write endpoints (`POST /api/palate/standing`, `POST /api/palate/supersede`, `POST /api/palate/dissect`, `POST /api/palate/calibrate`, `POST /api/palate/distill`) via dynamic `server.ssrLoadModule` loading so production static builds stay lean and free of Node SQLite bindings.
- Craft concepts (`CRAFT_VOCABULARY`) advance monotonically (`unseen -> met -> guided -> unaided -> explained`) with zero modal quizzes or scores, appearing quietly on correction records and on-demand inside `History -> Craft`.
