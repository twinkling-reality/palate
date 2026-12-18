import { describe, it, expect } from "vitest";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPalateWorkspace } from "../src/workspace.js";
import { compileDesignBrief } from "../src/brief.js";
import { verifyTarget } from "../src/verify.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

describe("@palate/agent hybrid brief compiler and 3-tier live render verifier", () => {
  it("loads public fixtures and compiles a hybrid brief with concrete trajectories and nearest real reference", () => {
    const ws = loadPalateWorkspace({ repoRoot: REPO_ROOT, includeLocalStore: false });
    expect(ws.sources.length).toBeGreaterThanOrEqual(14);
    expect(ws.trajectories.length).toBeGreaterThanOrEqual(5);
    expect(ws.checks.length).toBeGreaterThanOrEqual(5);

    const brief = compileDesignBrief(
      {
        task: "Build a docked inspection sheet for a web workspace with Clear and Done controls",
        platform: "web",
        surface: "docked_sheet",
        productType: "design_inspector",
        polarity: "light",
        limitTrajectories: 3
      },
      ws
    );

    expect(brief.nearestReference).not.toBeNull();
    expect(brief.nearestReference!.visual.polarity).toBe("light");
    expect(brief.retrievedTrajectories.length).toBeGreaterThanOrEqual(1);
    expect(brief.retrievedTrajectories[0]!.trajectory.id).toBe("traj:public:actions-one-axis");
    expect(brief.activeChecks.length).toBeGreaterThanOrEqual(1);
    expect(brief.markdown.includes("\u2014")).toBe(false);
    expect(brief.markdown).toContain("Retrieved Preference Trajectories");
    expect(brief.markdown).toContain("Active Acceptance-Gated Checks");
  });

  it("verifies a live HTML page via headless Chromium CDP and discriminates defective vs clean renders", async () => {
    const ws = loadPalateWorkspace({ repoRoot: REPO_ROOT, includeLocalStore: false });

    const badHtml = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Defective UI</title></head>
  <body style="margin:0;background:#121316;color:#f7f8f8;font-family:system-ui,sans-serif;">
    <header style="display:flex;align-items:center;gap:8px;padding:12px;">
      <button style="height:18px;width:44px;background:#ffffff;color:#050505;border:0;">Tiny</button>
      <button style="height:40px;width:90px;background:#ffffff;color:#050505;border:0;">Tall</button>
    </header>
    <main style="padding:20px;">
      <p style="color:#30333b;background:#121316;margin:0 0 8px 0;">Low contrast label</p>
      <p style="color:#f7f8f8;margin:0;">14 systems \u00b7 Broken copy \u2014 needs fix</p>
    </main>
  </body>
</html>`;

    const goodHtml = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Clean UI</title></head>
  <body style="margin:0;background:#eaeaea;color:#050505;font-family:system-ui,sans-serif;">
    <header style="display:flex;align-items:center;gap:8px;padding:16px;">
      <button style="height:30px;min-width:72px;background:#ffffff;color:#050505;border:1px solid #d4d4d4;border-radius:6px;">Clear</button>
      <button style="height:30px;min-width:72px;background:#050505;color:#ffffff;border:1px solid #050505;border-radius:6px;">Done</button>
    </header>
    <main style="padding:16px;">
      <h1 style="margin:0 0 8px 0;font-size:20px;color:#050505;">Token Inspector</h1>
      <p style="margin:0;font-size:14px;color:#222222;">Verified contrast and aligned sibling actions.</p>
    </main>
  </body>
</html>`;

    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(req.url === "/good" ? goodHtml : badHtml);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const badReport = await verifyTarget(
        {
          url: `http://127.0.0.1:${port}/bad`,
          platform: "web",
          surface: "docked_sheet"
        },
        ws
      );

      expect(badReport.tier).toBe("live_render");
      expect(badReport.passed).toBe(false);
      const failedKinds = badReport.checkResults.filter((r) => !r.pass).map((r) => r.kind);
      expect(failedKinds).toContain("min_hit_target");
      expect(failedKinds).toContain("row_same_size");
      expect(failedKinds).toContain("apca_contrast");
      expect(failedKinds).toContain("no_em_dash");
      expect(failedKinds).toContain("no_middle_dots");

      const goodReport = await verifyTarget(
        {
          url: `http://127.0.0.1:${port}/good`,
          platform: "web",
          surface: "docked_sheet"
        },
        ws
      );

      expect(goodReport.tier).toBe("live_render");
      expect(goodReport.passed).toBe(true);
      expect(goodReport.checkResults.every((r) => r.pass)).toBe(true);
    } finally {
      server.close();
    }
  }, 20000);
});
