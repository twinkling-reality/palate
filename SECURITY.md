# Security and Local Sovereignty

## Local-First Data Boundary

Palate keeps private design intelligence strictly on the local machine:

- Local ledgers (`palate.db`, `ledger.jsonl`), dissected private repositories, session correction extracts, and exported DPO pairs live under `.palate/store/`, which is gitignored by default.
- Public exports pass through `sanitizeIRForPublicExport` (`@palate/dissect`), rejecting local filesystem paths, embedded base64 media/font data URIs, and em dashes.
- `pnpm hygiene` (`scripts/hygiene-check.ts`) scans all tracked repository files for local paths, embedded media URIs, banned media extensions, temporal scratch artifacts, and em dashes before commit.

## Network and Open-Model Worker Boundaries

- Core deterministic operations (brief compilation, trajectory retrieval, OKLCH/APCA solving, whole-module composition, and local live Chromium CDP verification against localhost) require zero external API calls.
- Live URL dissection (`palate dissect url <https://...>`) connects only to the URL explicitly supplied by the user via headless Chromium and discards raw page media.
- Optional OpenAI-compatible workers (`OpenAICompatModelWorker`) redact local paths and email addresses via `redactText` prior to serialization and enforce `PALATE_MAX_SPEND_USD` (default `0` for non-loopback hosts, blocking unapproved remote spend before any request is sent).

## Reporting a Vulnerability

If you discover a security issue, path leak, or sanitizer bypass, open a private security advisory on GitHub or contact the repository maintainers before publishing exploit details.
