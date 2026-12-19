import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadPalateWorkspace } from "../src/workspace.js";
import { runCli } from "../src/cli.js";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const REPO_ROOT = resolve(__dirname, "../../..");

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

describe("Track 1: Global/project layered sovereignty and CLI --global support", () => {
  it("supports palate init --global and palate record --global propagating invariants into any workspace while letting workspace surface override", async () => {
    const fakeHome = makeTempDir("palate-t1-home-");
    const globalStoreDir = join(fakeHome, ".palate", "store");
    const repoA = makeTempDir("palate-t1-repo-a-");
    const repoB = makeTempDir("palate-t1-repo-b-");
    const storeB = join(repoB, ".palate", "store");

    // 1. Initialize global store without mutating repoA .gitignore
    const initGlobal = await runCli(
      ["init", "--global", "--skip-agents", "--home-dir", fakeHome],
      { repoRoot: repoA }
    );
    expect(initGlobal.exitCode).toBe(0);
    expect(existsSync(join(globalStoreDir, "palate.db"))).toBe(true);
    expect(existsSync(join(repoA, ".gitignore"))).toBe(false);

    // 2. Record a global invariant into global store via CLI `palate record --global`
    const recGlobal = await runCli(
      [
        "record",
        "--global",
        "--home-dir",
        fakeHome,
        "--owner-words",
        "Never use em dashes anywhere in headings or copy.",
        "--before",
        "Heading contained em dash punctuation.",
        "--after",
        "Heading used plain comma punctuation with zero em dashes.",
        "--platform",
        "web",
        "--surface",
        "primary",
        "--scope-level",
        "global",
        "--ontology",
        "words.voice",
        "--json"
      ],
      { repoRoot: repoA }
    );
    expect(recGlobal.exitCode).toBe(0);
    const recGlobalJson = JSON.parse(recGlobal.stdout) as {
      trajectoryId: string;
      originLayer: string;
      storeDir: string;
    };
    expect(recGlobalJson.originLayer).toBe("global");
    expect(recGlobalJson.storeDir).toBe(globalStoreDir);

    // 3. Record a workspace-only surface override in repoB
    const recWorkspace = await runCli(
      [
        "record",
        "--owner-words",
        "Lock repoB docked inspector controls to 34px.",
        "--before",
        "Docked controls had mixed heights.",
        "--after",
        "All repoB docked controls locked to 34px.",
        "--platform",
        "web",
        "--surface",
        "docked_sheet",
        "--scope-level",
        "surface",
        "--ontology",
        "layout.size",
        "--json"
      ],
      { repoRoot: repoB, storeDir: storeB }
    );
    expect(recWorkspace.exitCode).toBe(0);
    const recWsJson = JSON.parse(recWorkspace.stdout) as {
      trajectoryId: string;
      originLayer: string;
    };
    expect(recWsJson.originLayer).toBe("workspace");

    // 4. Loading workspace B merges global invariant + workspace overlay + public seeds with explicit originLayer provenance
    const ws = loadPalateWorkspace({
      repoRoot: REPO_ROOT,
      storeDir: storeB,
      globalStoreDir
    });
    expect(ws.trajectoryOrigins.get(recGlobalJson.trajectoryId)?.originLayer).toBe("global");
    expect(ws.trajectoryOrigins.get(recWsJson.trajectoryId)?.originLayer).toBe("workspace");
    expect(ws.trajectoryOrigins.get(recWsJson.trajectoryId)?.precedenceTier).toBe("workspace_surface");
    expect(ws.trajectoryOrigins.get("traj:public:actions-one-axis")?.originLayer).toBe("seed");

    // 5. Verify package.json declares standalone buildable bin `./dist/cli.js`
    const agentPkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "packages", "agent", "package.json"), "utf8")
    ) as { bin?: Record<string, string> };
    expect(agentPkg.bin?.palate).toBe("./dist/cli.js");
  });
});
