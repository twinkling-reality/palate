import { z } from "zod";

export const TASTE_AXIS_IDS = [
  "surfaceSeparation",
  "spatialDensity",
  "chromaticRestraint",
  "typographicContrast",
  "cornerGeometry",
  "hierarchySharpness",
  "motionPhysics",
  "voiceTerseness"
] as const;

export const TasteAxisIdSchema = z.enum(TASTE_AXIS_IDS);
export type TasteAxisId = z.infer<typeof TasteAxisIdSchema>;

export const TasteAxisPosteriorSchema = z.object({
  axis: TasteAxisIdSchema,
  mean: z.number().min(0).max(1),
  variance: z.number().positive(),
  comparisons: z.number().int().nonnegative(),
  updatedAt: z.string().min(1)
});
export type TasteAxisPosterior = z.infer<typeof TasteAxisPosteriorSchema>;

export interface TastePosteriorState {
  axes: Record<TasteAxisId, TasteAxisPosterior>;
  totalComparisons: number;
  updatedAt: string;
}
