import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SKIP_DIRS = new Set(["node_modules", ".git", ".palate", "dist", "coverage", ".vite"]);

const MEDIA_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".mp4",
  ".mov",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf"
]);

const TEXT_EXTS_FOR_EM_DASH = new Set([
  ".md",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".css",
  ".html",
  ".json"
]);

const TEMPORAL_FILENAME_RE =
  /(session-notes|progress-log|progress-diary|chat-changelog|scratch-plan|202\d-\d\d-\d\d[-_](notes|log|plan|diary))/i;

const LOCAL_PATH_RE = /(\/Users\/|\/home\/|\/var\/folders\/|[A-Za-z]:\\Users\\)/;
const EMBEDDED_MEDIA_URI_RE = /data:(image|video|audio|font)\//i;

const SYNTHETIC_SECURITY_TEST_FILES = new Set([
  "scripts/hygiene-check.ts",
  "scripts/hygiene-check.test.ts",
  "packages/ir/src/schema.ts",
  "packages/ir/test/ir.test.ts",
  "packages/dissect/src/sanitize.ts",
  "packages/dissect/test/dissect.test.ts"
]);

export interface FileEntry {
  relPath: string;
  content: string;
}

export interface HygieneViolation {
  code:
    | "PROHIBITED_MEDIA"
    | "PRIVATE_TERM"
    | "LOCAL_PATH"
    | "EMBEDDED_MEDIA_URI"
    | "EM_DASH_FORBIDDEN"
    | "TEMPORAL_ARTIFACT"
    | "EM_DASH_IN_COMMIT";
  path: string;
  detail: string;
}

export function scanRepositoryContent(
  files: readonly FileEntry[],
  privateTerms: readonly string[] = []
): HygieneViolation[] {
  const violations: HygieneViolation[] = [];
  const normalizedTerms = privateTerms.map((t) => t.trim().toLowerCase()).filter(Boolean);

  for (const file of files) {
    const rel = file.relPath.replace(/\\/g, "/");
    const ext = extname(rel).toLowerCase();

    if (MEDIA_EXTS.has(ext)) {
      violations.push({
        code: "PROHIBITED_MEDIA",
        path: rel,
        detail: `Third-party binary media or font extension ${ext} is forbidden in the public repository.`
      });
      continue;
    }

    if (TEMPORAL_FILENAME_RE.test(rel)) {
      violations.push({
        code: "TEMPORAL_ARTIFACT",
        path: rel,
        detail: "Temporal session notes, progress diaries, and scratch plans are forbidden."
      });
    }

    if (rel === "pnpm-lock.yaml") continue;

    const lower = file.content.toLowerCase();
    for (const term of normalizedTerms) {
      if (lower.includes(term)) {
        violations.push({
          code: "PRIVATE_TERM",
          path: rel,
          detail: "Matched local private-terms blocklist entry."
        });
      }
    }

    if (!SYNTHETIC_SECURITY_TEST_FILES.has(rel)) {
      if (LOCAL_PATH_RE.test(file.content)) {
        violations.push({
          code: "LOCAL_PATH",
          path: rel,
          detail: "Local absolute filesystem path detected."
        });
      }
      if (EMBEDDED_MEDIA_URI_RE.test(file.content)) {
        violations.push({
          code: "EMBEDDED_MEDIA_URI",
          path: rel,
          detail: "Embedded media or font data URI detected."
        });
      }
      if (TEXT_EXTS_FOR_EM_DASH.has(ext) && file.content.includes("\u2014")) {
        violations.push({
          code: "EM_DASH_FORBIDDEN",
          path: rel,
          detail: "Em dash character (U+2014) is forbidden in docs, code, and UI copy."
        });
      }
    }
  }

  return violations;
}

function collectFiles(rootDir: string): FileEntry[] {
  const out: FileEntry[] = [];
  const stack: string[] = [rootDir];

  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      const rel = relative(rootDir, full);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        stack.push(full);
        continue;
      }
      const ext = extname(entry).toLowerCase();
      if (MEDIA_EXTS.has(ext)) {
        out.push({ relPath: rel, content: "" });
      } else if (entry !== "pnpm-lock.yaml") {
        out.push({ relPath: rel, content: readFileSync(full, "utf8") });
      }
    }
  }

  return out;
}

function loadLocalPrivateTerms(rootDir: string): string[] {
  const blocklistPath = join(rootDir, ".palate", "private-terms.txt");
  if (!existsSync(blocklistPath)) return [];
  return readFileSync(blocklistPath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function checkCommitMessages(rootDir: string): HygieneViolation[] {
  try {
    const log = execFileSync("git", ["-C", rootDir, "log", "--format=%H %s"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    const violations: HygieneViolation[] = [];
    for (const line of log.split(/\r?\n/)) {
      if (line.includes("\u2014")) {
        violations.push({
          code: "EM_DASH_IN_COMMIT",
          path: "git-log",
          detail: `Commit subject contains em dash: ${line}`
        });
      }
    }
    return violations;
  } catch {
    return [];
  }
}

export function runHygieneCheck(rootDir = process.cwd()): HygieneViolation[] {
  const files = collectFiles(rootDir);
  const terms = loadLocalPrivateTerms(rootDir);
  return [...scanRepositoryContent(files, terms), ...checkCommitMessages(rootDir)];
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const violations = runHygieneCheck(process.cwd());
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`[${v.code}] ${v.path}: ${v.detail}`);
    }
    process.exit(1);
  }
  console.log(
    "HYGIENE PASS: 0 private terms, 0 local paths, 0 third-party media, 0 temporal diaries, 0 em dashes."
  );
}
