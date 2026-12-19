import { describe, expect, it } from "vitest";
import { exportToDTCG, parseDesignIR } from "@palate/ir";
import {
  computeApcaLc,
  createInitialTastePosterior,
  formatCssVariablesTheme,
  formatTailwindV4Theme,
  solveIR,
  synthesizeThemeFromPosterior,
  updateTastePosterior
} from "../src/index.js";

describe("Posterior-driven token and theme synthesis", () => {
  it("synthesizes a schema-valid, APCA-reconciled light theme reflecting calibrated posterior axes", () => {
    let posterior = createInitialTastePosterior("2026-12-19T00:00:00.000Z");
    // Steer toward quiet hairline, airy editorial, monochrome restraint, serif display, architectural corners, snappy motion
    for (let i = 0; i < 4; i++) {
      posterior = updateTastePosterior(posterior, {
        axis: "surfaceSeparation",
        valueA: 0.1,
        valueB: 0.9,
        kept: "A"
      });
      posterior = updateTastePosterior(posterior, {
        axis: "spatialDensity",
        valueA: 0.15,
        valueB: 0.85,
        kept: "B"
      });
      posterior = updateTastePosterior(posterior, {
        axis: "chromaticRestraint",
        valueA: 0.1,
        valueB: 0.9,
        kept: "A"
      });
      posterior = updateTastePosterior(posterior, {
        axis: "typographicContrast",
        valueA: 0.2,
        valueB: 0.85,
        kept: "B"
      });
      posterior = updateTastePosterior(posterior, {
        axis: "cornerGeometry",
        valueA: 0.1,
        valueB: 0.9,
        kept: "A"
      });
      posterior = updateTastePosterior(posterior, {
        axis: "motionPhysics",
        valueA: 0.15,
        valueB: 0.85,
        kept: "A"
      });
      posterior = updateTastePosterior(posterior, {
        axis: "voiceTerseness",
        valueA: 0.15,
        valueB: 0.85,
        kept: "A"
      });
    }

    const synthesized = synthesizeThemeFromPosterior(posterior, {
      polarity: "light",
      accentHex: "#386a34",
      name: "Editorial Studio Light"
    });

    // Must validate cleanly against DesignIRSchema and pass solver with zero failures
    const parsed = parseDesignIR(synthesized.ir);
    expect(parsed.visual.polarity).toBe("light");
    expect(synthesized.solveReport.summary.failed).toBe(0);
    expect(solveIR(parsed, { mode: "diagnose" }).summary.failed).toBe(0);

    // Physical APCA contrast invariants must strictly hold
    const bodyLc = Math.abs(
      computeApcaLc(parsed.visual.palette.ink.hex, parsed.visual.palette.surface.hex)
    );
    const secondaryLc = Math.abs(
      computeApcaLc(parsed.visual.palette.inkSecondary.hex, parsed.visual.palette.surface.hex)
    );
    expect(bodyLc).toBeGreaterThanOrEqual(75);
    expect(secondaryLc).toBeGreaterThanOrEqual(60);

    // Axis reflection checks
    expect(parsed.visual.surfaceTreatment.elevationModel).toBe("flat_hairline");
    expect(parsed.typography.families.display?.classification).toBe("editorial_serif");
    expect(parsed.visual.surfaceTreatment.radiiByRole.control).toBeLessThanOrEqual(4);
    expect(parsed.motion.durationsMs.control).toBeLessThanOrEqual(150);
    expect(parsed.voice.lexicalBounds.maxControlWords).toBeLessThanOrEqual(2);
    expect(parsed.voice.punctuation.allowEmDash).toBe(false);

    // W3C DTCG 2025.10 export works cleanly
    const dtcg = exportToDTCG(parsed);
    expect(dtcg.$schema).toBe("https://www.designtokens.org/schemas/2025.10/format.json");
    expect(dtcg.color.ground.$value.hex).toBe(parsed.visual.palette.ground.hex);
  });

  it("produces measurably distinct themes across opposite posterior poles and supports dark polarity", () => {
    let denseSharpDark = createInitialTastePosterior();
    let airyPillLight = createInitialTastePosterior();

    for (let i = 0; i < 4; i++) {
      denseSharpDark = updateTastePosterior(denseSharpDark, {
        axis: "spatialDensity",
        valueA: 0.1,
        valueB: 0.9,
        kept: "A"
      });
      denseSharpDark = updateTastePosterior(denseSharpDark, {
        axis: "cornerGeometry",
        valueA: 0.1,
        valueB: 0.9,
        kept: "A"
      });
      denseSharpDark = updateTastePosterior(denseSharpDark, {
        axis: "motionPhysics",
        valueA: 0.1,
        valueB: 0.9,
        kept: "A"
      });

      airyPillLight = updateTastePosterior(airyPillLight, {
        axis: "spatialDensity",
        valueA: 0.1,
        valueB: 0.9,
        kept: "B"
      });
      airyPillLight = updateTastePosterior(airyPillLight, {
        axis: "cornerGeometry",
        valueA: 0.1,
        valueB: 0.9,
        kept: "B"
      });
      airyPillLight = updateTastePosterior(airyPillLight, {
        axis: "motionPhysics",
        valueA: 0.1,
        valueB: 0.9,
        kept: "B"
      });
    }

    const darkRes = synthesizeThemeFromPosterior(denseSharpDark, { polarity: "dark" });
    const lightRes = synthesizeThemeFromPosterior(airyPillLight, { polarity: "light" });

    expect(darkRes.solveReport.summary.failed).toBe(0);
    expect(lightRes.solveReport.summary.failed).toBe(0);

    // Dark polarity has dark ground + light ink passing APCA >= 75 Lc
    expect(darkRes.ir.visual.palette.ground.oklch[0]).toBeLessThan(0.25);
    expect(
      Math.abs(
        computeApcaLc(darkRes.ir.visual.palette.ink.hex, darkRes.ir.visual.palette.surface.hex)
      )
    ).toBeGreaterThanOrEqual(75);

    // Density, radii, and motion durations strictly separate across poles
    expect(lightRes.ir.layout.grid.containerPaddingPx).toBeGreaterThan(
      darkRes.ir.layout.grid.containerPaddingPx
    );
    expect(lightRes.ir.visual.surfaceTreatment.radiiByRole.control).toBeGreaterThan(
      darkRes.ir.visual.surfaceTreatment.radiiByRole.control
    );
    expect(lightRes.ir.motion.durationsMs.panel).toBeGreaterThan(
      darkRes.ir.motion.durationsMs.panel
    );
  });

  it("formats clean CSS custom properties and Tailwind v4 @theme blocks with reduced-motion and zero em dashes", () => {
    const posterior = createInitialTastePosterior();
    const synthesized = synthesizeThemeFromPosterior(posterior, {
      polarity: "light",
      accentHex: "#386a34"
    });

    const css = formatCssVariablesTheme(synthesized);
    expect(css).toContain(":root {");
    expect(css).toContain("--palate-ground:");
    expect(css).toContain("--palate-ink:");
    expect(css).toContain("--palate-accent:");
    expect(css).toContain("--palate-radius-control:");
    expect(css).toContain("--palate-duration-control:");
    expect(css).toContain(":focus-visible");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css.includes("\u2014")).toBe(false);

    const tw = formatTailwindV4Theme(synthesized);
    expect(tw).toContain("@theme {");
    expect(tw).toContain("--color-ground:");
    expect(tw).toContain("--color-ink:");
    expect(tw).toContain("--radius-control:");
    expect(tw).toContain("--ease-standard:");
    expect(tw.includes("\u2014")).toBe(false);
  });
});
