/**
 * The shapes the model is asked to return, and the shapes the API accepts.
 *
 * These live in `core` rather than in the server so the client can import the
 * same schemas it will be rendering, and so a change to what the model returns
 * breaks the typecheck on both sides at once.
 *
 * Kept deliberately flat: these are handed to `zodOutputFormat`, and the
 * closer a schema stays to plain objects, strings, numbers and enums, the less
 * there is for structured-output constraint translation to get wrong.
 */

import { z } from "zod";

/** One generated draft. */
export const DraftVariantSchema = z.object({
  /** The post itself, ready to paste into LinkedIn. */
  body: z.string(),
  /** Why the opening line was written the way it was. */
  hookRationale: z.string(),
  /** Which pieces of playbook guidance this variant deliberately applied. */
  appliedGuidance: z.array(z.string()),
});
export type DraftVariant = z.infer<typeof DraftVariantSchema>;

export const DraftResponseSchema = z.object({
  // At least one, so an empty reply is a parse failure the caller can retry
  // rather than an empty draft list rendered as if it were a result.
  variants: z.array(DraftVariantSchema).min(1),
});
export type DraftResponse = z.infer<typeof DraftResponseSchema>;

/** The model's opinion on a draft, before it is published. */
export const CritiqueSchema = z.object({
  /**
   * Predicted 0-100 index, on the same scale as measured posts. Bounded here
   * rather than only documented: structured outputs constrain generation, so
   * stating the range makes the model produce a value in it, and an
   * out-of-range score would otherwise flow straight into comparisons against
   * `toIndex()` output, which is clamped.
   */
  predictedIndex: z.number().int().min(0).max(100),
  verdict: z.enum(["ship", "revise", "rework"]),
  strengths: z.array(z.string()),
  risks: z.array(z.string()),
  /** A concrete rewrite of the weakest part, usually the hook. */
  rewriteSuggestion: z.string(),
});
export type Critique = z.infer<typeof CritiqueSchema>;

/** Request body for generating drafts. */
export const BriefSchema = z.object({
  topic: z.string().min(1, "topic is required"),
  audience: z.string().min(1, "audience is required"),
  angle: z.string().min(1, "angle is required"),
  notes: z.string().optional(),
  variants: z.number().int().min(1).max(5).optional(),
});

/** Request body for recording real performance against a published post. */
export const MetricsSchema = z.object({
  impressions: z.number().int().min(0),
  reactions: z.number().int().min(0),
  comments: z.number().int().min(0),
  reshares: z.number().int().min(0),
  clicks: z.number().int().min(0),
});
