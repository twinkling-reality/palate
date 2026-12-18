import type { DesignIR, PaletteRole } from "./schema.js";

export interface DTCGColorToken {
  $type: "color";
  $value: {
    colorSpace: "oklch";
    components: [number, number, number];
    alpha: number;
    hex: string;
  };
  $extensions?: Record<string, unknown>;
}

export interface DTCGDimensionToken {
  $type: "dimension";
  $value: {
    value: number;
    unit: "px";
  };
}

export interface DTCGDurationToken {
  $type: "duration";
  $value: {
    value: number;
    unit: "ms";
  };
}

export interface DTCGCubicBezierToken {
  $type: "cubicBezier";
  $value: [number, number, number, number];
  $extensions?: Record<string, unknown>;
}

export interface DTCGDocument {
  $schema: "https://www.designtokens.org/schemas/2025.10/format.json";
  $extensions: {
    "com.palate": {
      schemaVersion: string;
      irId: string;
      sourceId: string;
      standing: string;
      polarity: string;
    };
  };
  color: Record<PaletteRole, DTCGColorToken>;
  spacing: Record<string, DTCGDimensionToken>;
  radius: Record<string, DTCGDimensionToken>;
  typography: {
    roles: Record<
      string,
      {
        $type: "typography";
        $value: {
          fontFamily: string[];
          fontSize: { value: number; unit: "px" };
          fontWeight: number;
          lineHeight: number;
          letterSpacing: { value: number; unit: "em" };
        };
        $extensions: Record<string, unknown>;
      }
    >;
  };
  motion: {
    duration: Record<string, DTCGDurationToken>;
    curve: Record<string, DTCGCubicBezierToken>;
  };
}

export function exportToDTCG(ir: DesignIR): DTCGDocument {
  const color = {} as Record<PaletteRole, DTCGColorToken>;
  for (const [role, token] of Object.entries(ir.visual.palette) as [
    PaletteRole,
    DesignIR["visual"]["palette"][PaletteRole]
  ][]) {
    color[role] = {
      $type: "color",
      $value: {
        colorSpace: "oklch",
        components: [...token.oklch],
        alpha: token.alpha,
        hex: token.hex
      },
      $extensions: {
        "com.palate": {
          sourceId: ir.source.id,
          epistemic: token.epistemic
        }
      }
    };
  }

  const spacing: Record<string, DTCGDimensionToken> = {};
  for (const step of ir.layout.spacingScalePx) {
    spacing[String(step)] = {
      $type: "dimension",
      $value: { value: step, unit: "px" }
    };
  }

  const radius: Record<string, DTCGDimensionToken> = {};
  for (const [role, px] of Object.entries(ir.visual.surfaceTreatment.radiiByRole)) {
    radius[role] = {
      $type: "dimension",
      $value: { value: px, unit: "px" }
    };
  }

  const roles: DTCGDocument["typography"]["roles"] = {};
  for (const [roleName, spec] of Object.entries(ir.typography.roles)) {
    const family = ir.typography.families[spec.familyRole] ?? ir.typography.families.sans;
    roles[roleName] = {
      $type: "typography",
      $value: {
        fontFamily: [family.name, ...family.fallbacks],
        fontSize: { value: spec.sizePx, unit: "px" },
        fontWeight: spec.weight,
        lineHeight: Number((spec.lineHeightPx / spec.sizePx).toFixed(3)),
        letterSpacing: { value: spec.letterSpacingEm, unit: "em" }
      },
      $extensions: {
        "com.palate": {
          epistemic: spec.epistemic,
          lineHeightPx: spec.lineHeightPx,
          textTransform: spec.textTransform ?? "none"
        }
      }
    };
  }

  const duration: Record<string, DTCGDurationToken> = {};
  for (const [name, ms] of Object.entries(ir.motion.durationsMs)) {
    duration[name] = {
      $type: "duration",
      $value: { value: ms, unit: "ms" }
    };
  }

  const curve: Record<string, DTCGCubicBezierToken> = {};
  for (const [name, entry] of Object.entries(ir.motion.curves)) {
    if (entry.kind === "cubic_bezier") {
      curve[name] = {
        $type: "cubicBezier",
        $value: [...entry.value],
        $extensions: {
          "com.palate": { epistemic: entry.epistemic }
        }
      };
    }
  }

  return {
    $schema: "https://www.designtokens.org/schemas/2025.10/format.json",
    $extensions: {
      "com.palate": {
        schemaVersion: ir.schemaVersion,
        irId: ir.id,
        sourceId: ir.source.id,
        standing: ir.source.standing,
        polarity: ir.visual.polarity
      }
    },
    color,
    spacing,
    radius,
    typography: { roles },
    motion: { duration, curve }
  };
}
