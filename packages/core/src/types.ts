/** Lifecycle of a post as it moves from idea to measured result. */
export type PostStatus = "draft" | "scheduled" | "published" | "archived";

/** Raw counters copied off LinkedIn for a published post. */
export interface PostMetrics {
  impressions: number;
  reactions: number;
  comments: number;
  reshares: number;
  clicks: number;
}

/** A post at any point in its lifecycle. */
export interface Post {
  id: string;
  body: string;
  /** What the post is about, as given in the brief. */
  topic: string;
  /** Who it is written for. */
  audience: string;
  /** The take or framing requested. */
  angle: string;
  status: PostStatus;
  /** ISO 8601. Set when status is `scheduled`. */
  scheduledFor: string | null;
  /** ISO 8601. Set when status is `published`. */
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Present once real numbers have been recorded. */
  metrics: PostMetrics | null;
}

/** A post that has been published and measured — the input to learning. */
export interface MeasuredPost extends Post {
  metrics: PostMetrics;
  publishedAt: string;
}

/** The brief a draft is generated from. */
export interface Brief {
  topic: string;
  audience: string;
  angle: string;
  /** Optional extra constraints, verbatim from the user. */
  notes?: string;
  /** How many alternative drafts to produce. */
  variants?: number;
}
