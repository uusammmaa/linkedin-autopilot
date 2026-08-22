import Anthropic from "@anthropic-ai/sdk";
import {
  APIConnectionError,
  APIError,
  AuthenticationError,
  RateLimitError,
} from "@anthropic-ai/sdk/core/error";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import {
  buildCritiquePrompt,
  buildDraftPrompt,
  CritiqueSchema,
  DraftResponseSchema,
  type AssembledPrompt,
  type Brief,
  type Critique,
  type DraftResponse,
  type Playbook,
} from "@autopilot/core";

/**
 * The model-facing surface, behind an interface so routes can be tested
 * without a network or an API key. The fake below is not a mock of
 * convenience — it is what the whole test suite and CI run against.
 */
export interface Generator {
  draft(brief: Brief, playbook: Playbook): Promise<DraftResponse>;
  critique(body: string, playbook: Playbook): Promise<Critique>;
}

/**
 * Two system blocks with a cache breakpoint on each, rather than one block
 * covering the whole turn.
 *
 * Caching is a prefix match, so where the breakpoint sits decides what
 * survives a change. With a single block the entry ends *after* the playbook,
 * which means every recorded metric invalidates the house style too — and
 * drafting and critique never share an entry despite the house style being
 * byte-identical between them. Splitting them lets the frozen half stay cached
 * across both operations and across every metric you record.
 *
 * The minimum cacheable prefix is model-dependent (512 tokens on Opus 5, 1024
 * on Sonnet 5, 4096 on Haiku 4.5). Below it the marker is simply ignored — no
 * error, no charge, just no cache entry — so this is safe to send always, and
 * on the default model it does nothing at all. See the README.
 */
export function buildSystemBlocks(prompt: AssembledPrompt) {
  return [
    { type: "text" as const, text: prompt.stable, cache_control: { type: "ephemeral" as const } },
    { type: "text" as const, text: prompt.volatile, cache_control: { type: "ephemeral" as const } },
  ];
}

/** Raised when the model is unreachable or returns something unusable. */
export class GeneratorError extends Error {
  constructor(
    message: string,
    readonly status = 502,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "GeneratorError";
  }
}

export interface ClaudeGeneratorOptions {
  apiKey: string;
  model: string;
  /** Injectable for tests. Defaults to a real client. */
  client?: Anthropic;
  /**
   * Called with the token usage of every request. The model evaluation uses
   * it to price each candidate, and it is the hook to build a running spend
   * readout on if that is ever wanted.
   */
  onUsage?: (usage: Anthropic.Messages.Usage) => void;
}

export class ClaudeGenerator implements Generator {
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly onUsage: ((usage: Anthropic.Messages.Usage) => void) | undefined;

  constructor(options: ClaudeGeneratorOptions) {
    this.client = options.client ?? new Anthropic({ apiKey: options.apiKey });
    this.model = options.model;
    this.onUsage = options.onUsage;
  }

  async draft(brief: Brief, playbook: Playbook): Promise<DraftResponse> {
    const prompt = buildDraftPrompt(brief, playbook);

    const response = await this.call(prompt, DraftResponseSchema, 8000);
    if (response.variants.length === 0) {
      throw new GeneratorError("The model returned no variants.");
    }
    return response;
  }

  async critique(body: string, playbook: Playbook): Promise<Critique> {
    const critique = await this.call(buildCritiquePrompt(body, playbook), CritiqueSchema, 2000);

    // The model is asked for a 0-100 index but is not constrained to one, and
    // a score outside the scale would quietly corrupt every comparison the UI
    // makes against measured posts.
    return {
      ...critique,
      predictedIndex: Math.round(Math.min(100, Math.max(0, critique.predictedIndex))),
    };
  }

  private async call<S extends z.ZodType>(
    prompt: AssembledPrompt,
    schema: S,
    maxTokens: number,
  ): Promise<z.infer<S>> {
    try {
      const response = await this.client.messages.parse({
        model: this.model,
        max_tokens: maxTokens,
        system: buildSystemBlocks(prompt),
        messages: [{ role: "user", content: prompt.user }],
        output_config: { format: zodOutputFormat(schema) },
      });

      this.onUsage?.(response.usage);

      if (response.parsed_output === null || response.parsed_output === undefined) {
        throw new GeneratorError("The model's reply did not match the expected shape.");
      }
      return response.parsed_output;
    } catch (error) {
      throw asGeneratorError(error);
    }
  }
}

/**
 * Translates SDK failures into something a route can turn into an honest HTTP
 * status. A rate limit is the caller's problem to retry; a bad key is the
 * operator's problem to fix; both are currently indistinguishable to the user
 * if everything collapses into a generic 500.
 */
function asGeneratorError(error: unknown): GeneratorError {
  if (error instanceof GeneratorError) return error;

  if (error instanceof AuthenticationError) {
    return new GeneratorError(
      "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env.",
      502,
      { cause: error },
    );
  }
  if (error instanceof RateLimitError) {
    return new GeneratorError("Rate limited by the Anthropic API. Try again shortly.", 429, {
      cause: error,
    });
  }
  if (error instanceof APIConnectionError) {
    return new GeneratorError("Could not reach the Anthropic API.", 504, { cause: error });
  }
  if (error instanceof APIError) {
    return new GeneratorError(`The Anthropic API returned ${error.status ?? "an error"}.`, 502, {
      cause: error,
    });
  }
  return new GeneratorError("Generation failed.", 500, { cause: error });
}

/**
 * Stands in for the model when no API key is configured. Every drafting and
 * critique route stays reachable, and the failure is a legible message in the
 * UI rather than a 500 from deep inside the SDK.
 */
export class UnconfiguredGenerator implements Generator {
  private fail(): never {
    throw new GeneratorError(
      "No ANTHROPIC_API_KEY is configured, so drafting and critique are unavailable. " +
        "Copy .env.example to .env and add a key.",
      503,
    );
  }

  draft(): Promise<DraftResponse> {
    this.fail();
  }

  critique(): Promise<Critique> {
    this.fail();
  }
}
