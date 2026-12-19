import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { evaluateRenderCheck } from "@palate/solver";
import { captureRenderedObservation, dissectLiveUrl, findChromeBinary } from "../src/index.js";

describe("Track 2: Live Chromium perceptual field capture and runtime motion physics telemetry", () => {
  it("captures motionTelemetry, perceptualField, and 16-float perceptualVector and separates clean editorial from cluttered/flat/shifting HTML live", async () => {
    const chrome = findChromeBinary();
    if (!chrome) return;

    const cleanHtml = `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>Editorial Clean Specimen</title>
        <style>
          body { margin: 0; background: #eaeaea; color: #050505; font-family: system-ui, sans-serif; font-size: 15px; line-height: 1.55; }
          main { padding: 72px 120px; max-width: 620px; }
          h1 { font-size: 44px; font-weight: 500; line-height: 1.15; margin: 0 0 20px; }
          p { max-width: 62ch; margin: 0 0 18px; }
          .actions { display: flex; gap: 12px; margin-top: 28px; }
          button {
            height: 34px;
            padding: 0 16px;
            border-radius: 999px;
            border: 1px solid #d4d4d4;
            background: #ffffff;
            color: #050505;
            transition: background-color 180ms cubic-bezier(0.22, 1, 0.36, 1);
          }
          button:hover { background: #f2f2f2; }
          @media (prefers-reduced-motion: reduce) {
            * { transition-duration: 0.01ms !important; }
          }
        </style>
      </head>
      <body>
        <main>
          <h1>Quiet Editorial Craft</h1>
          <p>Measured visual hierarchy, disciplined rail alignment, and calm breathing room keep reading effortless across desktop viewports.</p>
          <p>Transitions animate color wash smoothly without ever shifting neighboring element bounds on hover or focus.</p>
          <div class="actions">
            <button type="button">Inspect</button>
            <button type="button">Reset</button>
          </div>
        </main>
      </body>
    </html>`;

    const clutteredHtml = `<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>Cluttered Flat Shifting Specimen</title>
        <style>
          body { margin: 0; background: #ffffff; color: #050505; font-family: system-ui, sans-serif; font-size: 16px; line-height: 1.1; position: relative; height: 900px; }
          .tile { position: absolute; width: 330px; height: 190px; background: #e11d48; color: #ffffff; font-size: 16px; font-weight: 700; padding: 10px; box-sizing: border-box; }
          p.wide { position: absolute; left: 9px; top: 830px; width: 1380px; margin: 0; font-size: 16px; font-weight: 700; line-height: 1.05; }
          button.jump { position: absolute; left: 53px; top: 417px; height: 34px; padding: 0 12px; border: 1px solid #050505; background: #e11d48; color: #ffffff; transition: padding 220ms ease; }
          button.jump:hover { padding: 0 36px; border-width: 4px; }
        </style>
      </head>
      <body>
        <div class="tile" style="left:13px;top:11px">Equal shouting card alpha with dense copy filling the tile</div>
        <div class="tile" style="left:367px;top:27px">Equal shouting card beta with dense copy filling the tile</div>
        <div class="tile" style="left:729px;top:17px">Equal shouting card gamma with dense copy filling the tile</div>
        <div class="tile" style="left:1089px;top:33px">Equal shouting card delta with dense copy filling the tile</div>
        <div class="tile" style="left:29px;top:231px">Equal shouting card epsilon with dense copy filling the tile</div>
        <div class="tile" style="left:391px;top:251px">Equal shouting card zeta with dense copy filling the tile</div>
        <div class="tile" style="left:753px;top:219px">Equal shouting card eta with dense copy filling the tile</div>
        <div class="tile" style="left:1103px;top:259px">Equal shouting card theta with dense copy filling the tile</div>
        <div class="tile" style="left:41px;top:469px">Equal shouting card iota with dense copy filling the tile</div>
        <div class="tile" style="left:403px;top:493px">Equal shouting card kappa with dense copy filling the tile</div>
        <div class="tile" style="left:769px;top:461px">Equal shouting card lambda with dense copy filling the tile</div>
        <div class="tile" style="left:1097px;top:503px">Equal shouting card mu with dense copy filling the tile</div>
        <div class="tile" style="left:19px;top:631px">Equal shouting card nu with dense copy filling the tile</div>
        <div class="tile" style="left:379px;top:647px">Equal shouting card xi with dense copy filling the tile</div>
        <div class="tile" style="left:741px;top:623px">Equal shouting card omicron with dense copy filling the tile</div>
        <div class="tile" style="left:1111px;top:659px">Equal shouting card pi with dense copy filling the tile</div>
        <button type="button" class="jump">Action</button>
        <p class="wide">This unbroken paragraph spans across the full desktop monitor width with far more than one hundred characters per line so reading line length fails typographic measure bounds immediately.</p>
      </body>
    </html>`;

    const server = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(req.url === "/cluttered" ? clutteredHtml : cleanHtml);
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const cleanObs = await captureRenderedObservation(
        { url: `http://127.0.0.1:${port}/clean` },
        { width: 1440, height: 900, settleMs: 150, probeMobile: false, probeInteractiveStates: true }
      );
      expect(cleanObs.perceptualField).toBeDefined();
      expect(cleanObs.perceptualVector).toHaveLength(16);
      expect(cleanObs.motionTelemetry).toBeDefined();
      expect(cleanObs.motionTelemetry!.maxTransitionDurationMs).toBeGreaterThanOrEqual(180);
      expect(cleanObs.motionTelemetry!.transitionLayoutShiftPx).toBe(0);

      for (const kind of [
        "visual_hierarchy_separation",
        "alignment_rail_discipline",
        "whitespace_breathing_room",
        "typographic_measure_bounds",
        "motion_zero_layout_shift"
      ]) {
        expect(evaluateRenderCheck({ kind, params: {} }, cleanObs).pass).toBe(true);
      }

      const clutteredObs = await captureRenderedObservation(
        { url: `http://127.0.0.1:${port}/cluttered` },
        { width: 1440, height: 900, settleMs: 150, probeMobile: false, probeInteractiveStates: true }
      );
      expect(clutteredObs.perceptualField).toBeDefined();
      expect(clutteredObs.motionTelemetry!.transitionLayoutShiftPx).toBeGreaterThan(1);

      for (const kind of [
        "visual_hierarchy_separation",
        "alignment_rail_discipline",
        "whitespace_breathing_room",
        "typographic_measure_bounds",
        "motion_zero_layout_shift"
      ]) {
        expect(evaluateRenderCheck({ kind, params: {} }, clutteredObs).pass).toBe(false);
      }

      // Live URL dissection attaches perceptualField and 16-float perceptualVector on DesignIR
      const ir = await dissectLiveUrl(`http://127.0.0.1:${port}/clean`, {
        name: "Clean Editorial",
        settleMs: 150,
        probeMobile: false
      });
      expect(ir.perceptualField).toBeDefined();
      expect(ir.perceptualVector).toHaveLength(16);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 25000);
});
