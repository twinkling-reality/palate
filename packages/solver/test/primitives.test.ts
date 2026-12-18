import { describe, expect, it } from "vitest";
import {
  analyzeMotionCurve,
  computeApcaLc,
  derivePolarityInk,
  deriveTintedBorder,
  hexToOklch,
  oklchToHex,
  reconcileColorForApca,
  verifyCopySlots
} from "../src/index.js";

describe("@palate/solver physical and perceptual math primitives", () => {
  it("round-trips OKLCH <-> sRGB hex and computes polarity-aware APCA contrast reconciliation", () => {
    const oklch = hexToOklch("#386a34");
    expect(oklchToHex(oklch)).toBe("#386a34");

    const bowLc = computeApcaLc("#050505", "#eaeaea");
    const wobLc = computeApcaLc("#f7f8f8", "#08090a");
    expect(bowLc).toBeGreaterThan(85);
    expect(wobLc).toBeLessThan(-95);

    const reconciled = reconcileColorForApca(hexToOklch("#9b9b9b"), "#eaeaea", 75);
    expect(Math.abs(reconciled.achievedLc)).toBeGreaterThanOrEqual(75);
  });

  it("applies empirically verified P1 polarity ink and P3 tinted border hue matching", () => {
    const inkOnLight = derivePolarityInk("#eaeaea");
    const inkOnDark = derivePolarityInk("#111316");
    expect(Math.abs(computeApcaLc(inkOnLight.hex, "#eaeaea"))).toBeGreaterThanOrEqual(80);
    expect(Math.abs(computeApcaLc(inkOnDark.hex, "#111316"))).toBeGreaterThanOrEqual(90);

    const fillOklch = hexToOklch("#d8e8d6");
    const border = deriveTintedBorder("#d8e8d6");
    const hueDiff = Math.abs(border.oklch[2] - fillOklch[2]);
    expect(Math.min(hueDiff, 360 - hueDiff)).toBeLessThanOrEqual(30);
    expect(border.oklch[0]).toBeLessThan(fillOklch[0]);
  });

  it("computes cubic-bezier and spring motion kinematics accurately", () => {
    const easeOut = analyzeMotionCurve({
      kind: "cubic_bezier",
      value: [0.22, 1, 0.36, 1],
      epistemic: "measured"
    });
    expect(easeOut.isLinear).toBe(false);
    expect(easeOut.hasOvershoot).toBe(false);

    const linear = analyzeMotionCurve({
      kind: "cubic_bezier",
      value: [0, 0, 1, 1],
      epistemic: "measured"
    });
    expect(linear.isLinear).toBe(true);

    const bouncySpring = analyzeMotionCurve({
      kind: "spring",
      stiffness: 420,
      damping: 10,
      mass: 1,
      epistemic: "measured"
    });
    expect(bouncySpring.hasOvershoot).toBe(true);
    expect(bouncySpring.energyBand).toBe("expressive");
  });

  it("verifies voice slot grammar, zero em dashes, zero exclamations, and banned filler", () => {
    const voice = {
      register: "systems_frontier",
      casingBySlot: {
        control: "title_case" as const,
        heading: "title_case" as const,
        telemetry: "title_case" as const,
        body: "sentence_case" as const
      },
      punctuation: {
        allowExclamation: false,
        allowEmDash: false,
        separatorGlyph: "none" as const,
        bracketFraming: false
      },
      lexicalBounds: {
        maxControlWords: 3,
        maxHeadingWords: 6,
        bannedFillerPatterns: ["please", "sorry", "maybe"],
        requiredStructureNotes: []
      }
    };

    const bad = verifyCopySlots(
      [
        { slot: "control", text: "Save Changes Now!" },
        { slot: "body", text: "Maybe try again \u2014 sorry." }
      ],
      voice
    );
    expect(bad.passed).toBe(false);
    expect(bad.violations.some((v) => v.code === "VOICE_EXCLAMATION_FORBIDDEN")).toBe(true);
    expect(bad.violations.some((v) => v.code === "VOICE_EM_DASH_FORBIDDEN")).toBe(true);
    expect(bad.violations.some((v) => v.code === "VOICE_BANNED_FILLER")).toBe(true);

    const good = verifyCopySlots(
      [
        { slot: "control", text: "Inspect Layer" },
        { slot: "body", text: "Checks run locally before changes appear." }
      ],
      voice
    );
    expect(good.passed).toBe(true);
  });
});
