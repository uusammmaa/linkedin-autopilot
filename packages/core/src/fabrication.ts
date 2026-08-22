/**
 * Catches invented specifics in generated posts.
 *
 * The house-style prompt tells the model that every number must trace back to
 * the brief, and hardening that instruction took the cheapest model from
 * fabricating in every draft to roughly one in twenty-four. That residual is
 * the reason this file exists. A post goes out as a first-person claim about
 * the author's own work, so "we do a 90-minute pairing session" is not a style
 * problem — it is a false statement published under their name. A one-in-
 * twenty-four chance of that is not something to leave to a prompt.
 *
 * So the last line of defence is deterministic rather than probabilistic. It
 * costs nothing, it cannot regress when a model is swapped, and it turns an
 * invisible failure into a visible flag next to the draft.
 *
 * This deliberately over-reports. It has no way to know whether "three things"
 * is a real count or an invented one, so it surfaces the sentence and lets the
 * author decide. A flag means "check this", not "this is wrong" — and the
 * quantity being wrong is far more expensive than being asked to glance at it.
 */

/**
 * Any run of digits, including decimals, thousands separators and percentages.
 * A leading currency symbol is captured too — not for matching, which is done
 * on digits alone, but so the flag shown to the author reads "$4,200" rather
 * than a bare "4,200" they then have to go find.
 */
const NUMBER = /[$£€]?\d[\d,.]*%?/g;

/**
 * Numbers that carry no factual claim on their own: small counts that are
 * almost always structural ("three reasons", "the second thing") and
 * plausible four-digit years. Flagging these would bury the real hits in noise.
 *
 * The year branch is `19xx|20xx` and not `1xxx`, which would quietly whitelist
 * every figure from 1000 to 1999 — "$1,200 a month" and "1,500 signups" are
 * exactly the inventions this is here to catch, and a whitelist that swallows
 * them is worse than no whitelist at all.
 */
const STRUCTURAL = /^(?:[0-9]|10|19\d{2}|20\d{2})$/;

export interface FabricationFlag {
  /** The numeric token as it appears in the post, e.g. "90" or "$4,200". */
  value: string;
  /** The sentence it appears in, so the author can judge it in context. */
  sentence: string;
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Everything the author actually told us, as one searchable string. */
export interface FabricationSource {
  topic?: string;
  audience?: string;
  angle?: string;
  notes?: string;
}

/**
 * Numeric claims in `body` that do not appear anywhere in the brief.
 *
 * Comparison is on the digits alone, so "$4,200" in a post matches "4200" in
 * the brief and vice versa — the author should not have to punctuate a figure
 * identically in two places to avoid a false flag.
 */
export function findFabricatedNumbers(body: string, source: FabricationSource): FabricationFlag[] {
  const supplied = new Set(
    [source.topic, source.audience, source.angle, source.notes]
      .filter((part): part is string => typeof part === "string")
      .join(" ")
      .match(NUMBER)
      ?.map(normalise) ?? [],
  );

  const flags: FabricationFlag[] = [];
  const seen = new Set<string>();

  for (const sentence of sentences(body)) {
    for (const match of sentence.match(NUMBER) ?? []) {
      const digits = normalise(match);
      if (digits === "" || STRUCTURAL.test(digits)) continue;
      if (supplied.has(digits)) continue;
      if (seen.has(digits)) continue;

      seen.add(digits);
      flags.push({ value: match, sentence });
    }
  }

  return flags;
}

/** Strips separators so "$4,200" and "4200" compare equal. */
function normalise(value: string): string {
  return value.replace(/[^\d]/g, "").replace(/^0+(?=\d)/, "");
}
