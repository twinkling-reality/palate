# Palate

**Personal Taste Engine for AI Agents & Apps.**

AI memory engines store facts and context. Palate stores, connects, and applies *your* taste silently in the background across your projects, references, installed skills, and real edits, spanning web interfaces, video timelines, audio mixes, technical prose, and extensible custom mediums.

## One-Command Setup

Run `palate init` once inside a workspace. Palate initializes `.palate/store/palate.db` (gitignored), wires detected coding agents (Claude Code, Cursor, Codex, Antigravity) with timestamped backups, ingests local skills and rules (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*`, `SKILL.md`), backfills local session transcripts read-only, and dissects workspace design tokens automatically:

```bash
pnpm install
pnpm --filter @palate/agent exec tsx src/cli.ts init
```

Preview every action without modifying any files using `--dry-run`, or install the opt-in background watcher daemon (`launchd` on macOS, `systemd --user` on Linux) so Palate keeps learning silently forever:

```bash
pnpm --filter @palate/agent exec tsx src/cli.ts init --dry-run
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install
```

Open the zero-CLI 3D visual explorer at `http://localhost:4173`:

```bash
pnpm dev:visualizer
```

Requires Node.js `>= 22.15`, `pnpm >= 10`, and Chrome or Chromium for live site dissection and render checks. Optional `ffmpeg`/`ffprobe` enables real audio LUFS and silence extraction.

## Overview

Static design skills hand every user the same opinions, and raw models converge on generic defaults. Palate sits underneath your agents and creative tools as an autonomous, cross-medium personal taste engine:

- **Invisible Background Flywheel**: `palate init`, `palate daemon`, and fail-open agent hooks (`palate hook pre-edit|post-edit|prompt`) discover local dev servers, keep a bounded rolling DOM snapshot ring buffer inside `.palate/store/pending-snapshots/`, pair rejected renders with kept follow-up renders automatically, cache public URLs pasted in prompts, and inject compact `<400`-token taste briefs without manual commands.
- **Hybrid Retrieval & Synthesized Taste Axioms**: Ranks past trajectories using Okapi BM25/IDF lexical matching, ontology and facet proximity, exponential recency decay, and check-health weighting. Clusters recurring kept corrections into inferred **Owner Taste Axioms** (`epistemic: "inferred"` with source trajectory provenance) and flags external skill rules that contradict owner taste automatically.
- **Real Cross-Medium File Extraction**: Dissects live public URLs across desktop (`1440x900`), mobile (`390x844`), `:hover`/`:focus-visible` pseudo-states, CSS variables, and reduced-motion rules via headless Chromium CDP, plus local `prose_doc` (`.md`, `.txt`, `.diff`), `timeline_cut` (`.fcpxml`, `.edl`), and `audio_mix` (`.wav`, `.mp3`, `.flac` via `ffmpeg` `ebur128`/`silencedetect` with structured fallback) files offline.
- **Whole-Module Composition & Acceptance-Gated Checks**: Combines coherent modules from real systems and reconciles seams (OKLCH and APCA contrast, spacing grids, corner radii, motion curves, voice grammar). Synthesized checks activate only when they fail on rejected states and pass on kept states, auto-narrow or detach on later false alarms, and are benchmarked chronologically with zero future leakage (`palate eval`).
- **Automatic Tiered Nebius Token Factory + NVIDIA Nemotron Routing**: Core deterministic operations run 100% offline at `$0`. When a remote budget (`PALATE_MAX_SPEND_USD > 0`) or local Ollama/MLX runtime is configured, `runSmartTasteReview` (`palate review`) automatically routes Tier 0 deterministic checks (`$0`) -> Tier 1 local or `nebius-nemotron-nano` -> Tier 2 `nebius-nemotron-super` / `Super-VL` -> Tier 3 `nebius-nemotron-ultra` (offline distillation and ablations), tracking cumulative spend in SQLite `model_usage`.
- **Zero-CLI 3D Visualizer**: Paste any public `https://...` URL directly into the bottom dock search bar to dissect and focus it live, run 60-second cold-start calibration across 8 inline A/B specimens (`Calibrate`), inspect Owner Taste Axioms and passive progress toward 500 verified DPO pairs, and click `Export DPO` without touching the terminal.

## MCP Integration

`palate init` registers Palate automatically for detected agents, or connect manually to Claude Code, Cursor, Codex, or Antigravity:

```json
{
  "mcpServers": {
    "palate": {
      "command": "pnpm",
      "args": ["--filter", "@palate/agent", "exec", "tsx", "src/cli.ts", "mcp"]
    }
  }
}
```

| Tool | Role |
| --- | --- |
| `palate_get_brief` | Compiles a hybrid task brief with the nearest whole reference, multi-signal ranked cross-medium trajectories, synthesized Owner Taste Axioms, active checks, and skill claims overridden by live code or axioms. |
| `palate_compose` | Composes full visual, typography, layout, component, motion, and voice modules across references and reconciles contrast, grid, and radius seams. |
| `palate_dissect_url` | Measures computed colors, typography, spacing, radii, interactive states, mobile layout, and motion timing from a live public URL (optional `useVlm: true` enriches inferred semantic hierarchy without saving screenshots). |
| `palate_dissect_file` | Extracts a cross-medium `RenderedObservation` from a local prose (`.md`, `.txt`, `.diff`), timeline (`.fcpxml`, `.edl`), or audio (`.wav`, `.mp3`, `.flac`) file and evaluates medium checks offline. |
| `palate_verify_render` | Verifies a live rendered page in headless Chrome against physical contrast, geometry, layout, and copy checks. |
| `palate_record_trajectory` | Appends a web or cross-medium (`timeline_cut`, `audio_mix`, `prose_doc`, `custom`) before/after edit to your SQLite ledger, acceptance-gates candidate checks, and links craft principles. |
| `palate_list_graph` | Lists active references, standards, recorded cross-medium trajectories, synthesized Owner Taste Axioms, axiom contradictions, active checks, skill-vs-code conflicts, and craft progression. |

See [docs/mcp.md](docs/mcp.md) for full tool schemas, hook contracts, CLI flags, and automatic tiered Nebius Token Factory + NVIDIA Nemotron / local Ollama / MLX routing.

## CLI

```bash
# One-command onboarding and background watcher daemon
pnpm --filter @palate/agent exec tsx src/cli.ts init [--dry-run] [--skip-agents]
pnpm --filter @palate/agent exec tsx src/cli.ts daemon install|status|logs|stop [--dry-run] [--interval 15]

# Invisible agent hooks (fail-open, bounded latency)
pnpm --filter @palate/agent exec tsx src/cli.ts hook pre-edit|post-edit|prompt [--dev-url http://localhost:4173]

# Dissect a live site, local repo, or local prose / timeline / audio file
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./docs/guide.md
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./edit/rough-cut.fcpxml
pnpm --filter @palate/agent exec tsx src/cli.ts dissect file ./mix/voiceover.wav

# Compile a brief, run deterministic verify, or run automatic tiered smart review
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build a docked inspector sheet" --platform web --surface docked_sheet --polarity light
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://localhost:4173 --platform web
pnpm --filter @palate/agent exec tsx src/cli.ts review --url http://localhost:4173 --platform web

# Compose modules across references and reconcile seams
pnpm --filter @palate/agent exec tsx src/cli.ts compose --name "Studio" --visual src:linear --typography src:vercel --layout src:linear --components src:cursor --motion src:linear --voice src:granola

# Watch local coding-agent JSONL transcripts read-only (auto-discovers dirs if --dir omitted)
pnpm --filter @palate/agent exec tsx src/cli.ts watch --once

# Run zero-leakage chronological replay benchmark across stored trajectories
pnpm --filter @palate/agent exec tsx src/cli.ts eval --markdown

# Prepare DPO/SFT train+val splits, health report, and TRL/Axolotl LoRA configs
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare --out-dir .palate/store/distill

# Export W3C DTCG 2025.10 tokens or flat DPO preference pairs
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
```

## Current Scope

- **Shipped today**: One-command `palate init` onboarding and `palate daemon` (`launchd`/`systemd`) manager, fail-open agent hooks (`pre-edit`/`post-edit`/`prompt`) with local dev-server discovery, bounded visual snapshot ring buffer, automatic rejected-vs-kept trajectory pairing, chat URL caching, and compact brief injection; hybrid multi-signal retrieval (BM25/IDF + ontology/facet proximity + recency decay + check health); inferred Owner Taste Axiom synthesis and external skill contradiction detection; automatic 4-tier Nebius Token Factory + NVIDIA Nemotron escalation router (`runSmartTasteReview`) with SQLite `model_usage` spend tracking (`PALATE_MAX_SPEND_USD` defaults to `0` for remote hosts); real local file extractors for `prose_doc`, `timeline_cut` (`.fcpxml`/`.edl`), and `audio_mix` (`ffmpeg` `ebur128`/`silencedetect` with fallback); 7-tool MCP server and CLI; 19-trajectory causal replay benchmark (`palate eval`); DPO/LoRA distillation prep (`palate distill prepare`); and the code-split WebGL2 3D visualizer with paste-a-URL live dissection, 8-pair cold-start `Calibrate` view, Owner Taste Axioms, passive DPO readiness, and one-click `Export DPO`.
- **Open by design**: Additional native DAW, NLE, CAD, 3D, or hardware extractors plug into `MediumAdapterRegistry` without rewriting the core store, retrieval engine, or solver.

## Packages

| Package | Responsibility |
| --- | --- |
| `@palate/ir` | Open-descriptor Design IR, backward-compatible `palate.observation/v1` with discriminated cross-medium `ObservationPayload` union, W3C DTCG `2025.10` export, 4-layer + Facets navigation ontology, and craft vocabulary. |
| `@palate/store` | SQLite WAL append-only ledger with SHA-256 hash chain, hybrid multi-signal `retrieveBrief` ranker, `model_usage` spend/token ledger, check auto-narrowing, source standing updates, watcher byte-offset tracking, DPO JSONL export, and `.palate/store/` hydration. |
| `@palate/graph` | Connected design graph, recurring-theme Owner Taste Axiom synthesis (`epistemic: "inferred"`), skill-vs-code and axiom-vs-skill contradiction precedence, latest-wins supersession, perceptual distance, and craft progression. |
| `@palate/solver` | OKLCH and APCA contrast math, cubic-bezier and spring kinematics, voice slot grammar, whole-module composition, and pluggable `MediumAdapter` checks across web, timeline, audio, prose, and custom mediums. |
| `@palate/dissect` | Multi-viewport + `forcePseudoState` headless Chrome URL dissector, real local `prose_doc`/`.fcpxml`/`.edl`/`ffmpeg` audio extractors, repository and skill extractors, read-only SQLite-offset JSONL session watcher with pending snapshot pairing, secret/path redactor, public export sanitizer, and public reference fixtures. |
| `@palate/agent` | `palate init`, `palate daemon`, invisible agent hooks (`hooks.ts`), automatic tiered Nebius Nemotron router (`runSmartTasteReview`), hybrid brief compiler, live Chrome verifier, VLM semantic dissector, zero-leakage causal replay eval, DPO/LoRA distillation pipeline, 7-tool stdio MCP server, and CLI. |
| `@palate/visualizer` | Code-split WebGL2 3D chromatic continuum (`Cloud`, `Mosaic`, `Ontology`), paste-a-URL live dissection, 60-second 8-pair `Calibrate` workflow, Owner Taste Axioms and passive DPO export, unboxed system inspection, isometric layer view, live composer, and local store controls. |

## Development

```bash
pnpm typecheck
pnpm build
pnpm test
pnpm hygiene
```

## Documentation

- [Architecture](docs/architecture.md)
- [Data Model](docs/data-model.md)
- [Verification and Acceptance-Gated Checks](docs/verification.md)
- [MCP Server and CLI](docs/mcp.md)
- [Personal Taste Distillation (DPO & LoRA)](docs/distillation.md)
- [Contributing](CONTRIBUTING.md)
- [Security and Local Sovereignty](SECURITY.md)

## License

MIT. See [LICENSE](LICENSE).
