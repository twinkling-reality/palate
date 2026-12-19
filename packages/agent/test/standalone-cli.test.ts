import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runStandaloneCliVerification } from "../../../scripts/verify-standalone.js";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const REPO_ROOT = resolve(__dirname, "../../..");

describe("Track 6: Out-of-repo standalone built CLI packaging smoke test", () => {
  it("runs built packages/agent/dist/cli.js cleanly outside the monorepo across init, record, doctor, export-rules, bundle, tokens, diff, and bookmarklet", async () => {
    const report = await runStandaloneCliVerification(REPO_ROOT);
    expect(report.failedStep).toBeUndefined();
    expect(report.ok).toBe(true);
    expect(report.steps).toHaveLength(10);
    for (const step of report.steps) {
      expect(step.exitCode).toBe(0);
      expect(step.stdout.includes("\u2014")).toBe(false);
    }
  }, 30000);
});
