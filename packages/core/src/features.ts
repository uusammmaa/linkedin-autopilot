/**
 * Turns the text of a post into a small, interpretable feature vector.
 *
 * Every feature is scored in [0, 1] and every feature carries a plain-English
 * label, because those labels are what eventually get written back into the
 * generation prompt. A feature nobody can read is a feature nobody can act on,
 * so nothing here is a learned embedding — it is all countable surface
 * structure that a writer could deliberately change in the next draft.
 */

const EMOJI = /\p{Extended_Pictographic}/gu;
const URL = /https?:\/\/\S+/g;
const HASHTAG = /(?:^|\s)#[\p{L}\d_]+/gu;
const NUMBER_GROUP = /\d[\d,.]*/g;
const BULLET_LINE = /^\s*(?:[-*•·▪→>]|\d+[.)]|\p{Extended_Pictographic})\s+\S/u;
const FIRST_PERSON = /\b(?:i|i'm|i've|i'd|i'll|me|my|mine|we|we're|we've|our|ours)\b/gi;
const CONTRARIAN =
  /\b(?:stop|don't|doesn't|isn't|aren't|won't|never|nobody|no one|nothing|wrong|myth|unpopular|forget|quit|overrated|lie|lied|lying|not)\b/i;
const CTA =
  /\b(?:what(?:'s| is| are| do| would)|how do you|comment|share (?:this|your)|repost|tell me|let me know|drop a|curious|agree|thoughts|dm me|follow (?:me|for)|sign up|subscribe|link in)\b/i;

/** The post text, pre-chewed into the shapes every extractor wants. */
interface Parsed {
  body: string;
  /** Non-empty, trimmed lines. */
  contentLines: string[];
  /** Blocks separated by one or more blank lines. */
  paragraphs: string[];
  /** First non-empty line — what shows above LinkedIn's "…see more". */
  hook: string;
  /** Last couple of prose lines, with trailing hashtag/link lines skipped. */
  closing: string;
  words: number;
  chars: number;
}

/**
 * Typographic apostrophes and quotes, folded to ASCII before matching.
 *
 * LinkedIn's own composer, Word, Google Docs and most model output all emit
 * U+2019 rather than U+0027. Without this fold, "Don't" and "Don’t" score
 * differently, which means the historical corpus gets labelled according to
 * where each post happened to be typed — and lift is then computed from
 * features that are partly an artefact of the author's text editor.
 */
function foldPunctuation(text: string): string {
  return text.replace(/[‘’ʼʹ′]/g, "'").replace(/[“”]/g, '"');
}

/** A line carrying no prose — only hashtags, a bare URL, or both. */
function isTrailingChrome(line: string): boolean {
  return /^(?:#[\p{L}\d_]+|https?:\/\/\S+|[|·—–-])+$/u.test(line.replace(/\s+/g, ""));
}

function parse(body: string): Parsed {
  const normalised = foldPunctuation(body.replace(/\r\n/g, "\n"));
  const contentLines = normalised
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const paragraphs = normalised
    .split(/\n\s*\n/)
    .map((para) => para.trim())
    .filter((para) => para.length > 0);
  const trimmed = normalised.trim();

  // The closing window skips trailing hashtag and link lines. The house style
  // tells the generator to put hashtags at the very end, so without this a
  // post that ends "What do you think?\n\n#hiring\n#remote" would read as
  // having no call to action at all.
  const closing = [...contentLines];
  while (closing.length > 0 && isTrailingChrome(closing[closing.length - 1]!)) {
    closing.pop();
  }

  return {
    body: normalised,
    contentLines,
    paragraphs,
    hook: contentLines[0] ?? "",
    closing: closing.slice(-2).join(" "),
    words: trimmed === "" ? 0 : trimmed.split(/\s+/).length,
    chars: trimmed.length,
  };
}

/**
 * Counts matches of a global regex. Global regexes carry `lastIndex` state
 * between calls, so `match` is used rather than `test` — every call here must
 * start from the beginning of the string.
 */
function count(haystack: string, needle: RegExp): number {
  return haystack.match(needle)?.length ?? 0;
}

function contains(haystack: string, needle: RegExp): boolean {
  return count(haystack, needle) > 0;
}

/** Linear ramp: `low` and below scores 0, `high` and above scores 1. */
function ramp(value: number, low: number, high: number): number {
  if (high === low) return value >= high ? 1 : 0;
  return Math.min(1, Math.max(0, (value - low) / (high - low)));
}

/** Per 100 words, so long and short posts stay comparable. */
function density(occurrences: number, words: number): number {
  return words === 0 ? 0 : (occurrences / words) * 100;
}

export interface FeatureDefinition {
  key: string;
  /** Used in the UI and in the prompt. Reads as something the writer did. */
  label: string;
  /** One line of "here is what this measures", for the playbook. */
  description: string;
  extract: (parsed: Parsed) => number;
}

/**
 * Order matters only for display. Adding a feature is safe; renaming a key is
 * not, because keys are persisted alongside historical scores.
 */
export const FEATURES = [
  {
    key: "hook_question",
    label: "opens with a question",
    description: "The first line asks the reader something.",
    extract: (p) => (p.hook.includes("?") ? 1 : 0),
  },
  {
    key: "hook_number",
    label: "opens with a number",
    description: "The first line contains a figure, count or percentage.",
    extract: (p) => (contains(p.hook, NUMBER_GROUP) ? 1 : 0),
  },
  {
    key: "hook_personal",
    label: "opens in first person",
    description: "The first line is about the writer rather than the topic.",
    extract: (p) => (contains(p.hook, FIRST_PERSON) ? 1 : 0),
  },
  {
    key: "hook_contrarian",
    label: "opens against the grain",
    description: "The first line negates, contradicts, or tells the reader to stop.",
    extract: (p) => (CONTRARIAN.test(p.hook) ? 1 : 0),
  },
  {
    key: "length_short",
    label: "runs short (under 600 characters)",
    description: "Short enough to read without expanding the post.",
    extract: (p) => (p.chars > 0 && p.chars < 600 ? 1 : 0),
  },
  {
    key: "length_medium",
    label: "runs medium (600–1400 characters)",
    description: "One expand click, still one sitting.",
    extract: (p) => (p.chars >= 600 && p.chars <= 1400 ? 1 : 0),
  },
  {
    key: "length_long",
    label: "runs long (over 1400 characters)",
    description: "A full essay in the feed.",
    extract: (p) => (p.chars > 1400 ? 1 : 0),
  },
  {
    key: "list_structure",
    label: "uses a list",
    description: "Proportion of lines that are bulleted or numbered.",
    extract: (p) => {
      if (p.contentLines.length === 0) return 0;
      const bullets = p.contentLines.filter((line) => BULLET_LINE.test(line)).length;
      return ramp(bullets / p.contentLines.length, 0.15, 0.5);
    },
  },
  {
    key: "airy_formatting",
    label: "breaks into short paragraphs",
    description: "Whether the post is broken up, and how short the blocks are.",
    extract: (p) => {
      // A post with a single block was not broken up at all, however short it
      // is. Scoring it 1.0 would make this feature a near-duplicate of
      // length_short, and correlated features double-count in predictIndex.
      if (p.paragraphs.length < 2) return 0;
      const total = p.paragraphs.reduce((sum, para) => sum + para.length, 0);
      return 1 - ramp(total / p.paragraphs.length, 120, 400);
    },
  },
  {
    key: "call_to_action",
    label: "ends with a call to action",
    description: "The closing lines invite a reply, share or click.",
    extract: (p) => (CTA.test(p.closing) ? 1 : 0),
  },
  {
    key: "external_link",
    label: "includes a link",
    description: "Contains at least one outbound URL.",
    extract: (p) => (contains(p.body, URL) ? 1 : 0),
  },
  {
    key: "emoji_density",
    label: "uses emoji",
    description: "Emoji per 100 words.",
    extract: (p) => ramp(density(count(p.body, EMOJI), p.words), 0, 3),
  },
  {
    key: "hashtags",
    label: "uses hashtags",
    description: "Hashtag count, saturating at three.",
    extract: (p) => ramp(count(p.body, HASHTAG), 0, 3),
  },
  {
    key: "concrete_numbers",
    label: "cites concrete numbers",
    description: "Figures per 100 words across the whole post.",
    extract: (p) => ramp(density(count(p.body, NUMBER_GROUP), p.words), 0, 4),
  },
  {
    key: "personal_voice",
    label: "written in first person throughout",
    description: "First-person pronouns per 100 words.",
    extract: (p) => ramp(density(count(p.body, FIRST_PERSON), p.words), 0.5, 5),
  },
] as const satisfies readonly FeatureDefinition[];

export type FeatureKey = (typeof FEATURES)[number]["key"];

/** Every feature scored in [0, 1]. */
export type FeatureVector = Record<FeatureKey, number>;

export const FEATURE_KEYS: readonly FeatureKey[] = FEATURES.map((feature) => feature.key);

const BY_KEY = new Map<string, FeatureDefinition>(
  FEATURES.map((feature) => [feature.key, feature]),
);

export function featureDefinition(key: FeatureKey): FeatureDefinition {
  const definition = BY_KEY.get(key);
  if (!definition) throw new Error(`Unknown feature: ${key}`);
  return definition;
}

/** Score the text of a post across every known feature. */
export function extractFeatures(body: string): FeatureVector {
  const parsed = parse(body);
  const vector: Record<string, number> = {};
  for (const feature of FEATURES) {
    vector[feature.key] = feature.extract(parsed);
  }
  return vector as FeatureVector;
}

/**
 * A feature counts as "present" at or above this value. Graded features
 * (emoji density, list structure) are split here too, which keeps the lift
 * maths in `playbook.ts` uniform across binary and graded features alike.
 */
export const PRESENCE_THRESHOLD = 0.5;

export function isPresent(value: number): boolean {
  return value >= PRESENCE_THRESHOLD;
}
