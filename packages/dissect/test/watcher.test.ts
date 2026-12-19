import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PalateStore } from "@palate/store";
import { redactText, scanSessionDirectory, watchSessionDirectory } from "../src/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("@palate/dissect read-only local session watcher and secret redaction", () => {
  it("redacts secrets, API tokens, emails, local paths, and em dashes", () => {
    const fakePath = ["", "Users", "alice", "private", "App.tsx"].join("/");
    const fakeKey = ["sk", "proj", "1234567890abcdef123456"].join("-");
    const fakeNvKey = ["nvapi", "abcdef1234567890"].join("-");
    const sample = `Remove shadow in ${fakePath} \u2014 contact bob@example.com with Bearer ${fakeKey} and ${fakeNvKey}`;
    const cleaned = redactText(sample);

    expect(cleaned).not.toContain(fakePath);
    expect(cleaned).not.toContain(fakeKey);
    expect(cleaned).not.toContain(fakeNvKey);
    expect(cleaned).not.toContain("bob@example.com");
    expect(cleaned.includes("\u2014")).toBe(false);
    expect(cleaned).toContain("[redacted-path]");
    expect(cleaned).toContain("[redacted-email]");
    expect(cleaned).toContain("[redacted-secret]");
  });

  it("watches JSONL logs idempotently via SQLite offsets, ignores symlinks, recovers from log rotation, and never mutates transcripts", () => {
    const sessionDir = makeTempDir("palate-sess-dir-");
    const storeDir = makeTempDir("palate-watch-store-");
    const outsideDir = makeTempDir("palate-outside-");

    const logFile = join(sessionDir, "session-01.jsonl");
    const secretFile = join(outsideDir, "secret.jsonl");
    const fakeLocalPath = ["", "Users", "dev", "secret-app", "Drawer.tsx"].join("/");
    const fakeSecret = ["sk", "live", "9876543210abcdefghij"].join("-");

    writeFileSync(
      secretFile,
      `${JSON.stringify({
        id: "t-sym",
        timestamp: "2026-12-18T12:00:00.000Z",
        originKind: "human",
        text: "Remove drop shadow on panel"
      })}\n`,
      "utf8"
    );
    symlinkSync(secretFile, join(sessionDir, "linked.jsonl"));

    const initialLines = [
      // Turn 1: Opening human prompt (P6 rule: never classify as correction)
      JSON.stringify({
        id: "turn-1",
        timestamp: "2026-12-18T12:00:00.000Z",
        originKind: "human",
        text: "Build a settings inspector panel with buttons and borders.",
        touchedUiFiles: ["Inspector.tsx"]
      }),
      // Agent turn (must be skipped by human-origin guard)
      JSON.stringify({
        id: "turn-2",
        timestamp: "2026-12-18T12:01:00.000Z",
        originKind: "agent",
        text: "Remove border and move buttons to bottom row."
      }),
      // Non-design human turn (must fail P6 prefilter)
      JSON.stringify({
        id: "turn-3",
        timestamp: "2026-12-18T12:02:00.000Z",
        originKind: "human",
        text: "Can you check why the SQLite query timed out?"
      }),
      // Valid human design correction containing a local path and secret that must be redacted
      JSON.stringify({
        id: "turn-4",
        timestamp: "2026-12-18T12:03:00.000Z",
        originKind: "human",
        text: `Remove the drop shadow and open the side panel beside the canvas in ${fakeLocalPath} using ${fakeSecret}.`,
        touchedUiFiles: [fakeLocalPath],
        previousAgentSummary: "Opened a modal dialog with drop shadow over the canvas.",
        nextAgentSummary: "Replaced modal with flat docked white side panel beside the canvas."
      })
    ].join("\n") + "\n";

    writeFileSync(logFile, initialLines, "utf8");
    const rawBefore = readFileSync(logFile, "utf8");

    // Scan 1
    const first = scanSessionDirectory({ sessionDir, storeDir });
    expect(first.symlinksSkipped).toBe(1);
    expect(first.trajectoriesRecorded).toBe(1);
    expect(first.duplicatesSkipped).toBe(0);
    expect(readFileSync(logFile, "utf8")).toBe(rawBefore);

    // Scan 2 immediately after restart: 0 duplicates
    const second = scanSessionDirectory({ sessionDir, storeDir });
    expect(second.trajectoriesRecorded).toBe(0);

    // Verify stored trajectory has zero leaked paths or secrets
    const store = new PalateStore(storeDir);
    const stored1 = store.listTrajectories({ includeSuperseded: true });
    expect(stored1).toHaveLength(1);
    expect(JSON.stringify(stored1[0])).not.toContain(fakeLocalPath);
    expect(JSON.stringify(stored1[0])).not.toContain(fakeSecret);
    expect(stored1[0]!.ownerWords).toContain("[redacted-path]");
    expect(stored1[0]!.ownerWords).toContain("[redacted-secret]");
    store.close();

    // Append a partial line (no trailing newline), scan should defer cleanly
    const partialLine = JSON.stringify({
      id: "turn-5",
      timestamp: "2026-12-18T12:06:00.000Z",
      type: "user",
      message: {
        role: "user",
        content: "Never use em dashes or middle dots in the header label, clean the copy."
      }
    });
    appendFileSync(logFile, partialLine.slice(0, 40), "utf8");
    const duringPartial = scanSessionDirectory({ sessionDir, storeDir });
    expect(duringPartial.trajectoriesRecorded).toBe(0);

    // Complete the line with newline -> ingested cleanly
    appendFileSync(logFile, `${partialLine.slice(40)}\n`, "utf8");
    const afterComplete = scanSessionDirectory({ sessionDir, storeDir });
    expect(afterComplete.trajectoriesRecorded).toBe(1);

    // Simulate log truncation / rotation containing one already-seen turn and one brand-new turn
    const rotatedLines = [
      JSON.stringify({
        id: "turn-4",
        timestamp: "2026-12-18T12:03:00.000Z",
        originKind: "human",
        text: "Remove the drop shadow and open the side panel beside the canvas.",
        touchedUiFiles: ["Drawer.tsx"]
      }),
      JSON.stringify({
        id: "turn-6",
        timestamp: "2026-12-18T12:09:00.000Z",
        originKind: "human",
        text: "Stop popping the button border on hover; use a faint background wash instead.",
        touchedUiFiles: ["styles.css"]
      })
    ].join("\n") + "\n";
    writeFileSync(logFile, rotatedLines, "utf8");

    const afterRotate = scanSessionDirectory({ sessionDir, storeDir });
    expect(afterRotate.rotatedFilesRecovered).toBe(1);
    expect(afterRotate.duplicatesSkipped).toBeGreaterThanOrEqual(1);
    expect(afterRotate.trajectoriesRecorded).toBe(1);

    const storeFinal = new PalateStore(storeDir);
    expect(storeFinal.listTrajectories({ includeSuperseded: true })).toHaveLength(3);
    expect(storeFinal.verifyLedgerIntegrity().ok).toBe(true);
    storeFinal.close();

    // Verify watchSessionDirectory starts and closes cleanly
    const handle = watchSessionDirectory({ sessionDir, storeDir, pollIntervalMs: 5000 });
    expect(handle.scanNow().trajectoriesRecorded).toBe(0);
    handle.close();
  });

  it("optionally attaches path-sanitized git diff stat and selector metadata", () => {
    const repoDir = makeTempDir("palate-git-watch-");
    const sessionDir = makeTempDir("palate-git-sess-");
    const storeDir = makeTempDir("palate-git-store-");

    execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "demo@example.org"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Demo"], { cwd: repoDir, stdio: "ignore" });

    writeFileSync(
      join(repoDir, "styles.css"),
      ":root { --surface-bg: #eaeaea; }\n.dock-btn { height: 28px; box-shadow: 0 4px 12px #000; }\n",
      "utf8"
    );
    execFileSync("git", ["add", "styles.css"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "Initial stylesheet"], { cwd: repoDir, stdio: "ignore" });

    // Working tree edit
    writeFileSync(
      join(repoDir, "styles.css"),
      ":root { --surface-bg: #eaeaea; }\n.dock-btn { height: 34px; background: #ffffff; }\n",
      "utf8"
    );

    const logFile = join(sessionDir, "work.jsonl");
    writeFileSync(
      logFile,
      [
        JSON.stringify({
          id: "g1",
          timestamp: "2026-12-18T13:00:00.000Z",
          originKind: "human",
          text: "Create a dock button."
        }),
        JSON.stringify({
          id: "g2",
          timestamp: "2026-12-18T13:02:00.000Z",
          originKind: "human",
          text: "Remove the drop shadow on the dock button and lock height to 34px.",
          touchedUiFiles: ["styles.css"]
        })
      ].join("\n") + "\n",
      "utf8"
    );

    const res = scanSessionDirectory({
      sessionDir,
      storeDir,
      attachGitDiff: true,
      gitRepoDir: repoDir
    });
    expect(res.trajectoriesRecorded).toBe(1);

    const store = new PalateStore(storeDir);
    const traj = store.listTrajectories()[0]!;
    expect(traj.afterSummary).toContain("styles.css");
    expect(traj.afterSummary).toContain(".dock-btn");
    expect(JSON.stringify(traj)).not.toContain(repoDir);
    store.close();
  });
});
