# Palate

**Personal Taste Engine for AI Agents & Apps.**

AI memory engines store facts and context. Palate stores, connects, and applies *your* taste across your projects, references, installed skills, and real edits, spanning web interfaces, video timelines, audio mixes, technical prose, and extensible custom mediums.

## Overview

Static design skills hand every user the same opinions, and raw models converge on generic defaults. Palate sits underneath your agents and creative tools as a persistent cross-medium personal taste engine:

- **Deep Dissection & Autonomous Capture**: Measures desktop (`1440x900`) and mobile (`390x844`) layouts, real `:hover` and `:focus-visible` states via CDP `CSS.forcePseudoState`, CSS custom properties, `@media (prefers-reduced-motion)` support, optional VLM semantic hierarchy, codebases, skills, and local coding-agent session transcripts via a safe read-only watcher (`palate watch`).
- **Cross-Medium Ledger & Taste Graph**: Connects references, skills, and before/after trajectories across `web_dom`, `timeline_cut`, `audio_mix`, `prose_doc`, and `custom` payloads inside an append-only SQLite WAL hash-chained ledger. Newer choices supersede older ones without deleting history, and shipped work always outranks stale skill rules.
- **Whole-Module Composition**: Combines coherent modules from real systems and reconciles seams (OKLCH and APCA contrast, spacing grids, corner radii, motion curves, voice grammar) instead of averaging incompatible parts.
- **Self-Pruning Verification & Causal Replay**: Verifies live rendered pages and cross-medium observations through pluggable `MediumAdapter` checks. Synthesized checks activate only when they fail on rejected states and pass on kept states, auto-narrow or detach on later false alarms, and can be audited chronologically with zero future leakage (`palate eval`).
- **Opt-In Open-Model & Distillation Layer**: Core deterministic operations run 100% offline at `$0`. Optional Nebius Token Factory + NVIDIA Nemotron presets (`Nano`, `Super`, `Ultra`, and `Super-VL`) or local Ollama / MLX runtimes power VLM dissection, two-stage pre-review critique, multi-arm ablations, and zero-leakage DPO/LoRA distillation prep (`palate distill prepare`).
- **3D Visual Explorer**: Browse systems by color and likeness, inspect exploded isometric layers, test module combinations live, filter cross-medium trajectories and check health badges, and manage local store standing and supersession on demand.

## Getting Started

Requires Node.js `>= 22.15`, `pnpm >= 10`, and Chrome or Chromium for live site dissection and render checks.

```bash
pnpm install
pnpm test
pnpm dev:visualizer
```

`pnpm dev:visualizer` opens the explorer at `http://localhost:4173`, seeded with 14 live-measured public sites (Linear, Cursor, Vercel, Mercury, Granola, teenage engineering, Genesis AI, Chai Discovery, Supermemory, Exa, Physical Intelligence, Thinking Machines Lab, Aevion, Anatomy), 3 public design standards, and synthetic web and cross-medium before/after trajectories (`web_dom`, `timeline_cut`, `audio_mix`, `prose_doc`).

## MCP Integration

Connect Palate to Claude Code, Cursor, Codex, or any MCP client:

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
| `palate_get_brief` | Compiles a task brief from the nearest whole reference, relevant past before/after edits across any medium, active checks, and skill claims overridden by live code. |
| `palate_compose` | Composes full visual, typography, layout, component, motion, and voice modules across references and reconciles contrast, grid, and radius seams. |
| `palate_dissect_url` | Measures computed colors, typography, spacing, radii, interactive states, mobile layout, and motion timing from a live public URL (optional `useVlm: true` enriches inferred semantic hierarchy without saving screenshots). |
| `palate_verify_render` | Verifies a live rendered page in headless Chrome against physical contrast, geometry, layout, and copy checks. |
| `palate_record_trajectory` | Appends a web or cross-medium (`timeline_cut`, `audio_mix`, `prose_doc`, `custom`) before/after edit to your SQLite ledger, acceptance-gates candidate checks, and links craft principles. |
| `palate_list_graph` | Lists active references, standards, recorded cross-medium trajectories, active checks, skill-vs-code conflicts, and craft progression. |

See [docs/mcp.md](docs/mcp.md) for full tool schemas, CLI flags, and Nebius Token Factory + NVIDIA Nemotron / local Ollama / MLX worker configuration.

## CLI

```bash
# Measure tokens, typography, interactive states, and mobile layout from a live site
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save

# Enrich inferred visual hierarchy with an opt-in VLM (temp screenshot deleted immediately)
PALATE_NEBIUS_API_KEY=... PALATE_MAX_SPEND_USD=0.25 pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --with-vlm --preset nebius-nemotron-super

# Dissect a local repository into your private store (no local paths exported)
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save

# Compose modules across references and reconcile seams
pnpm --filter @palate/agent exec tsx src/cli.ts compose --name "Studio" --visual src:linear --typography src:vercel --layout src:linear --components src:cursor --motion src:linear --voice src:granola

# Compile a brief for a web or cross-medium task
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build a docked inspector sheet" --platform web --surface docked_sheet --polarity light
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Trim dead held frames" --medium timeline_cut --platform video_timeline

# Verify a live local page in headless Chrome
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://localhost:4173 --platform web

# Watch local coding-agent JSONL transcripts read-only with SQLite byte-offset persistence
pnpm --filter @palate/agent exec tsx src/cli.ts watch --dir ~/.local/sessions --once

# Run zero-leakage chronological replay benchmark across stored trajectories
pnpm --filter @palate/agent exec tsx src/cli.ts eval --markdown

# Prepare DPO/SFT train+val splits, health report, and TRL/Axolotl LoRA configs
pnpm --filter @palate/agent exec tsx src/cli.ts distill prepare --out-dir .palate/store/distill

# Export W3C DTCG 2025.10 tokens or flat DPO preference pairs
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
```

## Current Scope

- **Shipped today**: Cross-medium `ObservationPayload` union (`web_dom`, `timeline_cut`, `audio_mix`, `prose_doc`, `custom`) and pluggable `MediumAdapter` registry, multi-viewport (`1440x900` + `390x844`) and `:hover`/`:focus-visible` CDP dissector, read-only SQLite-offset session watcher (`palate watch`), whole-module composition and seam reconciliation, append-only SQLite WAL provenance ledger (`.palate/store/palate.db`, gitignored on your machine), 6-tool MCP server, CLI, headless Chrome live verification ([proof/compare.html](proof/compare.html)), Nebius Token Factory + NVIDIA Nemotron presets and local Ollama/MLX runtime support (`PALATE_MAX_SPEND_USD` defaults to `0` for remote hosts), multimodal VLM semantic dissection, two-stage pre-review gate, zero-leakage causal replay eval (`palate eval`), DPO/LoRA distillation prep (`palate distill prepare`), and the code-split WebGL2 3D visualizer with local store write controls and cross-medium trajectory filters.
- **Open by design**: Live browser automation targets web interfaces while cross-medium payloads, adapters, checks, retrieval, replay evaluation, and distillation work end-to-end for `timeline_cut`, `audio_mix`, `prose_doc`, and `custom` metrics. Additional native DAW, NLE, CAD, or hardware extractors plug into `MediumAdapterRegistry` without rewriting the core store or solver.

## Packages

| Package | Responsibility |
| --- | --- |
| `@palate/ir` | Open-descriptor Design IR, backward-compatible `palate.observation/v1` with discriminated cross-medium `ObservationPayload` union, W3C DTCG `2025.10` export, 4-layer + Facets navigation ontology, and craft vocabulary. |
| `@palate/store` | SQLite WAL append-only ledger with SHA-256 hash chain, cross-medium trajectory retrieval, check auto-narrowing, source standing updates, watcher byte-offset tracking, DPO JSONL export, and `.palate/store/` hydration. |
| `@palate/graph` | Connected design graph, skill-vs-code contradiction precedence, latest-wins supersession, perceptual distance, and craft progression. |
| `@palate/solver` | OKLCH and APCA contrast math, cubic-bezier and spring kinematics, voice slot grammar, whole-module composition, and pluggable `MediumAdapter` checks across web, timeline, audio, prose, and custom mediums. |
| `@palate/dissect` | Multi-viewport + `forcePseudoState` headless Chrome URL dissector, repository and skill extractors, read-only SQLite-offset JSONL session watcher, secret/path redactor, public export sanitizer, and public reference fixtures. |
| `@palate/agent` | Hybrid brief compiler, live Chrome verifier, two-stage pre-review gate, Nebius Token Factory + NVIDIA Nemotron presets, VLM semantic dissector, zero-leakage causal replay eval, DPO/LoRA distillation pipeline, stdio MCP server, and CLI. |
| `@palate/visualizer` | Code-split WebGL2 3D chromatic continuum (`Cloud`, `Mosaic`, `Ontology`), unboxed system inspection, isometric layer view, live composer, local store standing/supersession controls, and cross-medium trajectory and craft sheet. |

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
