import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import {
  captureRenderedObservation,
  dissectLiveUrl,
  dissectWebSnapshot,
  findChromeBinary,
  redactText,
  sanitizeIRForPublicExport
} from "../src/index.js";

describe("@palate/dissect sanitizer, web snapshot, and live Chromium CDP dissector", () => {
  it("redacts emails and local paths and enforces public export hygiene", () => {
    const syntheticPath = ["", "Users", "demo", "project", "App.tsx"].join("/");
    const redacted = redactText(`Contact alice@example.com in ${syntheticPath}`);
    expect(redacted).not.toContain("alice@example.com");
    expect(redacted).not.toContain(syntheticPath);

    const ir = dissectWebSnapshot({
      id: "ir:clean-web",
      sourceId: "src:clean-web",
      name: "Clean Studio",
      url: "https://example.org",
      colors: { ground: "#eaeaea", ink: "#050505", accent: "#386a34" },
      uiStrings: [
        { slot: "control", text: "Inspect Layer" },
        { slot: "body", text: "Measured tokens drive layout." }
      ]
    });
    const sanitized = sanitizeIRForPublicExport(ir);
    expect(sanitized.schemaVersion).toBe("palate.ir/v3");
    expect(sanitized.voice.measuredStats?.sampleCount).toBe(2);
  });

  it("captures a lossless RenderedObservation and dissects a live local HTTP page via headless Chromium CDP", async () => {
    const chrome = findChromeBinary();
    if (!chrome) {
      return;
    }

    const html = `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>Live Dissect Specimen</title>
        <style>
          body { margin: 0; background: #eaeaea; color: #050505; font-family: -apple-system, sans-serif; font-size: 15px; }
          main { padding: 32px; max-width: 900px; }
          h1 { font-size: 28px; font-weight: 500; margin: 0 0 16px; }
          .actions { display: flex; gap: 12px; }
          button { height: 32px; padding: 0 14px; border-radius: 999px; border: 1px solid rgba(5,5,5,0.16); background: #386a34; color: #ffffff; transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1); }
        </style>
      </head>
      <body>
        <main>
          <h1>Studio Reference</h1>
          <p>Measured computed styles from a real browser render.</p>
          <div class="actions">
            <button type="button">Inspect Layer</button>
            <button type="button">Reset View</button>
          </div>
        </main>
      </body>
    </html>`;

    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/`;

    try {
      const obs = await captureRenderedObservation({ url }, { width: 1440, height: 900, settleMs: 200 });
      expect(obs.viewport.widthPx).toBe(1440);
      expect(obs.pageBackgroundHex).toBe("#eaeaea");
      expect(obs.boxes.some((b) => b.role === "heading" && b.text === "Studio Reference")).toBe(true);
      expect(obs.boxes.filter((b) => b.role === "button")).toHaveLength(2);

      const ir = await dissectLiveUrl(url, { name: "Live Specimen", settleMs: 200 });
      expect(ir.visual.palette.ground.hex).toBe("#eaeaea");
      expect(ir.visual.palette.ink.hex).toBe("#050505");
      expect(ir.visual.polarity).toBe("light");
      expect(ir.typography.roles.h1.sizePx).toBe(28);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 20000);
});
