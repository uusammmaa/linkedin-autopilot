/**
 * The one place the client talks to the server.
 *
 * Response shapes are imported from `@autopilot/core` rather than redeclared,
 * so a change to what the API returns breaks the typecheck here instead of
 * showing up as `undefined` in the interface.
 */

import type {
  Critique,
  FabricationFlag,
  FeatureVector,
  Playbook,
  Post,
  PostMetrics,
  PostStatus,
} from "@autopilot/core";

export interface DraftVariant {
  body: string;
  hookRationale: string;
  appliedGuidance: string[];
  features: FeatureVector;
  /** What the measured playbook expects, before any model call. */
  predictedIndex: number;
  /** Numbers in the draft that cannot be traced back to the brief. */
  fabricationFlags: FabricationFlag[];
}

export interface DraftResult {
  variants: DraftVariant[];
  playbook: Playbook;
}

export interface CritiqueResult {
  critique: Critique;
  features: FeatureVector;
  predictedIndex: number;
}

export interface ScoredSummary {
  id: string;
  body: string;
  index: number;
  rate: number;
  z: number;
  metrics: PostMetrics;
}

export interface Analytics {
  playbook: Playbook;
  posts: ScoredSummary[];
  summary: {
    measured: number;
    bestIndex: number | null;
    worstIndex: number | null;
    totalImpressions: number;
  };
}

/** An error carrying the status, so callers can tell "not configured" from "broke". */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch {
    // A network-level failure here almost always means one thing. The port is
    // configurable, so it is deliberately not named — pointing someone at the
    // wrong port is worse than not naming one.
    throw new ApiError("Can't reach the API. Is the server running?", 0);
  }

  if (response.status === 204) return undefined as T;

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed with ${response.status}.`;
    throw new ApiError(message, response.status);
  }

  return payload as T;
}

const body = (value: unknown) => JSON.stringify(value);

export interface BriefInput {
  topic: string;
  audience: string;
  angle: string;
  notes?: string;
  variants?: number;
}

export const api = {
  health: () => send<{ status: string; posts: number }>("/health"),

  draft: (brief: BriefInput) => send<DraftResult>("/drafts", { method: "POST", body: body(brief) }),

  critique: (draft: string) =>
    send<CritiqueResult>("/critique", { method: "POST", body: body({ body: draft }) }),

  listPosts: (status?: PostStatus) =>
    send<{ posts: Post[] }>(`/posts${status ? `?status=${status}` : ""}`),

  createPost: (input: { body: string; topic?: string; audience?: string; angle?: string }) =>
    send<{ post: Post }>("/posts", { method: "POST", body: body(input) }),

  updatePost: (id: string, input: { body?: string; status?: "draft" | "archived" }) =>
    send<{ post: Post }>(`/posts/${id}`, { method: "PATCH", body: body(input) }),

  deletePost: (id: string) => send<void>(`/posts/${id}`, { method: "DELETE" }),

  schedulePost: (id: string, scheduledFor: string) =>
    send<{ post: Post }>(`/posts/${id}/schedule`, {
      method: "POST",
      body: body({ scheduledFor }),
    }),

  publishPost: (id: string) => send<{ post: Post }>(`/posts/${id}/publish`, { method: "POST" }),

  recordMetrics: (id: string, metrics: PostMetrics) =>
    send<{ post: Post }>(`/posts/${id}/metrics`, { method: "PUT", body: body(metrics) }),

  playbook: () => send<{ playbook: Playbook }>("/playbook"),

  analytics: () => send<Analytics>("/analytics"),
};
