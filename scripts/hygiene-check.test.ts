import { describe, expect, it } from "vitest";
import { scanRepositoryContent, type FileEntry } from "./hygiene-check.js";

describe("repository hygiene check", () => {
  it("flags prohibited media files, local paths, embedded data URIs, em dashes, and temporal diaries", () => {
    const files: FileEntry[] = [
      { relPath: "assets/hero.png", content: "" },
      { relPath: "docs/architecture.md", content: "Clean text \u2014 with forbidden em dash." },
      { relPath: "packages/ir/src/demo.ts", content: 'const p = "/Users/example/secret";' },
      { relPath: "packages/visualizer/src/App.tsx", content: 'const img = "data:image/png;base64,AAAA";' },
      { relPath: "docs/2026-12-18-session-notes.md", content: "Daily diary" }
    ];

    const violations = scanRepositoryContent(files, ["secretcodename"]);
    expect(violations.some((v) => v.code === "PROHIBITED_MEDIA")).toBe(true);
    expect(violations.some((v) => v.code === "EM_DASH_FORBIDDEN")).toBe(true);
    expect(violations.some((v) => v.code === "LOCAL_PATH")).toBe(true);
    expect(violations.some((v) => v.code === "EMBEDDED_MEDIA_URI")).toBe(true);
    expect(violations.some((v) => v.code === "TEMPORAL_ARTIFACT")).toBe(true);
  });

  it("flags private blocklist terms when provided locally", () => {
    const files: FileEntry[] = [
      { relPath: "README.md", content: "References SecretCodeName internally." }
    ];
    const violations = scanRepositoryContent(files, ["secretcodename"]);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.code).toBe("PRIVATE_TERM");
  });

  it("passes clean evergreen files", () => {
    const files: FileEntry[] = [
      { relPath: "README.md", content: "# Palate\n\nTyped design intelligence for coding agents.\n" },
      { relPath: "packages/ir/src/index.ts", content: "export const VERSION = '0.2.0';\n" }
    ];
    expect(scanRepositoryContent(files, ["secretcodename"])).toEqual([]);
  });
});
