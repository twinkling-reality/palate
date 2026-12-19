import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkBundleSizes } from "./check-bundle-size.js";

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

describe("Visualizer production bundle size guard", () => {
  it("passes when all JS/CSS assets are strictly under 500 kB and fails fast on oversized chunks", () => {
    const dir = makeTempDir("palate-bundle-guard-");
    writeFileSync(join(dir, "app.js"), "a".repeat(120_000), "utf8");
    writeFileSync(join(dir, "index.css"), "b".repeat(30_000), "utf8");

    const passReport = checkBundleSizes(dir);
    expect(passReport.ok).toBe(true);
    expect(passReport.files).toHaveLength(2);
    expect(passReport.oversized).toHaveLength(0);

    writeFileSync(join(dir, "bloated.js"), "x".repeat(520_000), "utf8");
    const failReport = checkBundleSizes(dir);
    expect(failReport.ok).toBe(false);
    expect(failReport.oversized.map((f) => f.file)).toEqual(["bloated.js"]);
  });
});
