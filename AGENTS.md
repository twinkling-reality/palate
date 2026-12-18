# Palate: rules for agents

Palate is a living taste engine for AI. It connects projects, dissected
references, installed skills, and before/after edits across visuals, typography,
layout, components, motion, voice, behavior, and future mediums, backed by an
append-only local ledger, strict physical/perceptual math, and acceptance-gated
checks. The 4-layer + Facets ontology sits on top as a human-legible navigation
and craft map rather than a closed storage cage.

## This repository is public

Everything committed here is public from the first push. Run `pnpm hygiene`
before every commit and confirm nothing private is included:

- No strategy, positioning, pricing, launch plans, or competitive analysis.
- No third-party media: no downloaded images, screenshots, videos, or fonts.
  Store official URLs, measured tokens, geometry, and original specimens only.
- No personal data, credentials, local absolute paths, real stores, or session
  transcripts. Use synthetic fixtures or sanitized public dissections.
- No temporal artifacts: no session notes, chat changelogs, dated progress
  diaries, or scratch plans.

## Architecture and design rules

- Trajectory-first provenance: record lossless `(before_rejected, after_kept)`
  rendered observations with verbatim scope, timestamp, and `supersededBy`
  links. Invalidate superseded taste rather than deleting history.
- Strict math on physical invariants, open descriptors on paradigms: keep exact
  typed math for OKLCH, APCA Lc, box geometry, hit targets, motion kinematics,
  and voice slot grammar; keep categorical descriptors (`topology`, `register`,
  `elevationModel`, `productType`, `platform`) open and extensible.
- Acceptance-gated checks: a synthesized check activates only when it fails on
  the rejected render and passes on the kept render, and narrows or detaches on
  later false alarms.
- Whole-module composition: never average loose visual parts across sources.
  Retrieve concrete trajectories, nearest real references, and coupled modules,
  then reconcile seams deterministically.
- Local sovereignty: user code, private repos, and `.palate/store/` stay on the
  user's machine. Open-model workers are opt-in seams, never mandatory for core
  local operations.
- The owner's own judgement outranks every external skill or reference.

## Writing and commits

- Write in plain, concise English. Lead with the outcome.
- Never use em dashes (`U+2014`) in documentation, UI copy, code comments, or
  commit messages.
- Separate what is measured from what is inferred, and what ships from what is
  planned. Never describe planned work as a shipped capability.
- When behaviour changes, update the existing evergreen document rather than
  adding a parallel file.
- Commit subjects are one line, imperative, and describe the change, with no
  trailers or AI authorship notes.

## Working in this repository

- Keep changes small and focused: write failing tests first, implement the
  minimal clean change that makes them pass, and run `pnpm typecheck`,
  `pnpm test`, and `pnpm hygiene`.
- Never pass a script string to a shell (`sh -c`, `bash -c`, `zsh -c`, `eval`).
  Put multi-step scripts in a file and run `zsh <file>`.
- Never push to a remote unless explicitly asked.
