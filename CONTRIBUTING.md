# Contributing to Palate

Palate is developed through small, focused, test-driven commits. Every change must pass typechecking, builds, automated tests, and the public repository hygiene gate.

## Development Setup

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
pnpm hygiene
```

## Working Rules

1. **Test-first slices**: Write a failing unit or live-render test before implementing a feature or bug fix. Keep commits small and scoped to one coherent capability.
2. **Public repository hygiene**: Run `pnpm hygiene` before every commit. Never commit:
   - Private strategy, positioning, pricing, or competitive notes.
   - Downloaded third-party images, screenshots, videos, or font binaries.
   - Personal data, credentials, local absolute paths, `.palate/store/` files, or session transcripts.
   - Temporal progress logs, session diaries, or scratch plans.
   - Em dashes (`U+2014`) in docs, comments, UI copy, or commit messages.
3. **Evergreen documentation**: When exported APIs, CLI flags, or MCP tools change, update the matching document under `docs/` or `README.md` in the same commit instead of adding parallel changelog files.
4. **Honest verification**: Never treat an `"unknown"` or skipped verification check as `"pass"`. Separate measured behavior from open gaps in all documentation and PR descriptions.
5. **Commit messages**: One-line imperative subject describing the change cleanly.
