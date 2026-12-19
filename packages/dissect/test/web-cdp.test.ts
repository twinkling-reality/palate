import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { evaluateRenderCheck } from "@palate/solver";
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

  it("probes desktop + mobile viewports, CSS custom properties, prefers-reduced-motion, and live :hover/:focus-visible states via CDP forcePseudoState", async () => {
    const chrome = findChromeBinary();
    if (!chrome) {
      return;
    }

    const cleanHtml = `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Deep Probe Clean</title>
        <style>
          :root {
            --surface-bg: #eaeaea;
            --ink-primary: #050505;
            --taste-green: #386a34;
          }
          body { margin: 0; background: var(--surface-bg); color: var(--ink-primary); font-family: system-ui, sans-serif; }
          main { padding: 20px; max-width: 100%; box-sizing: border-box; }
          .btn {
            height: 34px;
            padding: 0 14px;
            border: 1px solid #d4d4d4;
            border-radius: 999px;
            background: #ffffff;
            color: var(--ink-primary);
            transition: background-color 140ms ease;
          }
          .btn:hover { background: #f2f2f2; }
          .btn:focus-visible { outline: 2px solid #386a34; outline-offset: 2px; }
          @media (prefers-reduced-motion: reduce) {
            * { transition-duration: 0.01ms !important; }
          }
        </style>
      </head>
      <body>
        <main>
          <h1>Clean Probe</h1>
          <button type="button" class="btn">Inspect</button>
        </main>
      </body>
    </html>`;

    const defectiveHtml = `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Deep Probe Defective</title>
        <style>
          body { margin: 0; background: #eaeaea; color: #050505; font-family: system-ui, sans-serif; }
          .wide { width: 640px; padding: 20px; }
          .btn {
            height: 34px;
            padding: 0 14px;
            border: 1px solid #d4d4d4;
            background: #ffffff;
            color: #050505;
          }
          .btn:hover {
            border: 3px solid #b53a2a;
            padding: 0 28px;
          }
        </style>
      </head>
      <body>
        <div class="wide">
          <h1>Defective Probe</h1>
          <button type="button" class="btn">Inspect</button>
        </div>
      </body>
    </html>`;

    const server = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(req.url === "/defective" ? defectiveHtml : cleanHtml);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const cleanObs = await captureRenderedObservation(
        { url: `http://127.0.0.1:${port}/clean` },
        { width: 1440, height: 900, settleMs: 150, probeMobile: true, probeInteractiveStates: true }
      );
      expect(cleanObs.viewport.widthPx).toBe(1440);
      expect(cleanObs.mobileSnapshot?.viewport.widthPx).toBe(390);
      expect(cleanObs.mobileSnapshot?.viewport.heightPx).toBe(844);
      expect(cleanObs.mobileSnapshot?.horizontalOverflowPx).toBe(0);
      expect(cleanObs.cssCustomProperties?.["--surface-bg"]).toBe("#eaeaea");
      expect(cleanObs.cssCustomProperties?.["--taste-green"]).toBe("#386a34");
      expect(cleanObs.reducedMotionDeclared).toBe(true);
      expect((cleanObs.interactiveStates ?? []).length).toBeGreaterThanOrEqual(1);
      const cleanBtn = cleanObs.interactiveStates![0]!;
      expect(cleanBtn.hoverBgHex).toBe("#f2f2f2");
      expect(cleanBtn.hoverUsesWashOnly).toBe(true);
      expect(cleanBtn.hoverLayoutShiftPx).toBe(0);
      expect(cleanBtn.focusOutlineWidthPx).toBeGreaterThanOrEqual(2);
      expect(evaluateRenderCheck({ kind: "hover_wash_only", params: { requireProbes: true } }, cleanObs).pass).toBe(true);
      expect(evaluateRenderCheck({ kind: "reduced_motion_declared", params: {} }, cleanObs).pass).toBe(true);

      const defectiveObs = await captureRenderedObservation(
        { url: `http://127.0.0.1:${port}/defective` },
        { width: 1440, height: 900, settleMs: 150, probeMobile: true, probeInteractiveStates: true }
      );
      expect(defectiveObs.mobileSnapshot?.horizontalOverflowPx).toBeGreaterThan(100);
      expect(defectiveObs.reducedMotionDeclared).toBe(false);
      expect((defectiveObs.interactiveStates ?? []).length).toBeGreaterThanOrEqual(1);
      expect(evaluateRenderCheck({ kind: "hover_wash_only", params: { requireProbes: true } }, defectiveObs).pass).toBe(false);
      expect(evaluateRenderCheck({ kind: "reduced_motion_declared", params: {} }, defectiveObs).pass).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 25000);
});
