import type { Brief, Critique, DraftResponse, Playbook } from "@autopilot/core";
import { openDatabase } from "./db";
import { PostRepository } from "./repository";
import type { Generator, GeneratorError } from "./generator";

/** A fresh in-memory database, migrated and ready. */
export function testRepository(): PostRepository {
  return new PostRepository(openDatabase(":memory:"));
}

/**
 * A deterministic stand-in for the model.
 *
 * It records the playbook it was handed on every call, which is what lets the
 * tests assert that measured performance actually reaches the prompt layer
 * rather than merely being computed and discarded.
 */
export class FakeGenerator implements Generator {
  readonly draftCalls: Array<{ brief: Brief; playbook: Playbook }> = [];
  readonly critiqueCalls: Array<{ body: string; playbook: Playbook }> = [];

  /** Set to make the next call fail, for testing error propagation. */
  failWith: GeneratorError | null = null;

  constructor(private readonly bodies: string[] = ["Why did this fail?\n\nBecause it did."]) {}

  draft(brief: Brief, playbook: Playbook): Promise<DraftResponse> {
    if (this.failWith) throw this.failWith;
    this.draftCalls.push({ brief, playbook });

    const count = brief.variants ?? 3;
    return Promise.resolve({
      variants: Array.from({ length: count }, (_, i) => ({
        body: this.bodies[i % this.bodies.length] ?? "A draft.",
        hookRationale: `rationale ${i}`,
        appliedGuidance: [],
      })),
    });
  }

  critique(body: string, playbook: Playbook): Promise<Critique> {
    if (this.failWith) throw this.failWith;
    this.critiqueCalls.push({ body, playbook });

    return Promise.resolve({
      predictedIndex: 60,
      verdict: "ship",
      strengths: ["clear"],
      risks: [],
      rewriteSuggestion: "Keep it.",
    });
  }
}
