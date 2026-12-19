# Palate

**Personal Taste Engine for AI Agents & Apps.**

AI memory engines store facts and context. Palate stores, connects, and applies *your* taste across your projects, references, installed skills, and real edits, spanning visual style, typography, layout, motion, voice, and extensible to new creative mediums.

## Overview

Static design skills hand every user the same opinions, and raw models converge on generic defaults. Palate sits underneath your agents and creative tools as a persistent personal taste engine:

- **Dissection & Ingestion**: Extracts real design structure from live URLs, codebases, agent skills, and before/after edits without copying third-party media.
- **Taste Graph & History**: Connects references, skills, and your own work in one graph. Newer choices supersede older ones without deleting history, and shipped work always outranks stale skill rules.
- **Whole-Module Composition**: Combines coherent modules from real systems and reconciles seams (OKLCH and APCA contrast, spacing grids, corner radii, motion curves, voice grammar) instead of averaging incompatible parts.
- **Self-Pruning Verification**: Checks live rendered pages in headless Chrome; checks generated from your edits activate only if they separate rejected vs kept states and automatically narrow or detach if they false-alarm later.
- **3D Visual Explorer**: Browse how systems relate by color and likeness, inspect exploded system layers, test combinations live, and review recorded taste history and craft concepts on demand.

## Getting Started

Requires Node.js `>= 22.15`, `pnpm >= 10`, and Chrome or Chromium for live site dissection and render checks.

```bash
pnpm install
pnpm test
pnpm dev:visualizer
```

`pnpm dev:visualizer` opens the explorer at `http://localhost:4173`, seeded with 14 live-measured public sites (Linear, Cursor, Vercel, Mercury, Granola, teenage engineering, Genesis AI, Chai Discovery, Supermemory, Exa, Physical Intelligence, Thinking Machines Lab, Aevion, Anatomy), 3 public design standards, and sample before/after trajectories.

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
| `palate_get_brief` | Compiles a task brief from the nearest whole reference, relevant past before/after edits, active checks, and skill claims overridden by live code. |
| `palate_compose` | Composes full visual, typography, layout, component, motion, and voice modules across references and reconciles contrast, grid, and radius seams. |
| `palate_dissect_url` | Measures computed colors, typography, spacing, radii, and motion timing from a live public URL (keeps official URL and measured tokens only, never downloaded media or fonts). |
| `palate_verify_render` | Verifies a live rendered page in headless Chrome against physical contrast, geometry, layout, and copy checks. |
| `palate_record_trajectory` | Appends a before/after edit to your SQLite ledger, acceptance-gates candidate checks against the rejected vs kept render, and links craft principles. |
| `palate_list_graph` | Lists active references, standards, recorded trajectories, active checks, skill-vs-code conflicts, and craft progression. |

See [docs/mcp.md](docs/mcp.md) for full tool schemas, CLI flags, and optional local or remote open-model critic configuration.

## CLI

```bash
# Measure tokens, typography, and motion from a live site
pnpm --filter @palate/agent exec tsx src/cli.ts dissect url https://linear.app --save

# Dissect a local repository into your private store (no local paths exported)
pnpm --filter @palate/agent exec tsx src/cli.ts dissect repo ./my-app --name "My App" --save

# Compose modules across references and reconcile seams
pnpm --filter @palate/agent exec tsx src/cli.ts compose --name "Studio" --visual src:linear --typography src:vercel --layout src:linear --components src:cursor --motion src:linear --voice src:granola

# Compile a brief for an agent task
pnpm --filter @palate/agent exec tsx src/cli.ts brief --task "Build a docked inspector sheet" --platform web --surface docked_sheet --polarity light

# Verify a live local page in headless Chrome
pnpm --filter @palate/agent exec tsx src/cli.ts verify --url http://localhost:4173 --platform web

# Export W3C DTCG 2025.10 tokens or DPO preference pairs
pnpm --filter @palate/agent exec tsx src/cli.ts export-dtcg src:linear
pnpm --filter @palate/agent exec tsx src/cli.ts export-dpo --out .palate/store/dpo-pairs.jsonl
```

## Current Scope

- **Shipped today**: Live URL and codebase dissection, multi-file skill parsing, whole-module composition and seam reconciliation, append-only SQLite WAL provenance ledger (`.palate/store/palate.db`, gitignored on your machine), 6-tool MCP server, CLI, headless Chrome live verification ([proof/compare.html](proof/compare.html)), optional OpenAI-compatible pairwise critic (`PALATE_MAX_SPEND_USD` defaults to `0` for remote hosts), and the WebGL2 3D visualizer.
- **Open by design**: Live extractors currently focus on software interfaces, typography, color, layout, motion, and writing voice; subjective aesthetic judgment uses the opt-in pairwise critic or human review. The trajectory ledger, open context descriptors, and ontology (`sound`, `haptics`, and custom tags) are built to accept extractors for audio, video, hardware, and other creative mediums without rewriting the core store.

## Packages

| Package | Responsibility |
| --- | --- |
| `@palate/ir` | Open-descriptor Design IR, before/after observation and trajectory schemas, W3C DTCG `2025.10` export, 4-layer + Facets navigation ontology, and craft vocabulary. |
| `@palate/store` | SQLite WAL append-only ledger with SHA-256 hash chain, trajectory retrieval, check auto-narrowing, DPO JSONL export, and `.palate/store/` hydration. |
| `@palate/graph` | Connected design graph, skill-vs-code contradiction precedence, latest-wins supersession, perceptual distance, and craft progression. |
| `@palate/solver` | OKLCH and APCA contrast math, cubic-bezier and spring kinematics, voice slot grammar, whole-module composition, and acceptance-gated render checks. |
| `@palate/dissect` | Headless Chrome URL dissector, repository and skill extractors, session correction prefilter, public export sanitizer, and public reference fixtures. |
| `@palate/agent` | Brief compiler, live Chrome verifier, pluggable OpenAI-compatible critic with spend caps, stdio MCP server, and CLI. |
| `@palate/visualizer` | WebGL2 3D chromatic continuum (`Cloud`, `Mosaic`, `Ontology`), unboxed system inspection, isometric layer view, live composer, and docked trajectory and craft sheet. |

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
- [Contributing](CONTRIBUTING.md)
- [Security and Local Sovereignty](SECURITY.md)

## License

MIT. See [LICENSE](LICENSE).
