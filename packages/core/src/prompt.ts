/**
 * Prompt assembly.
 *
 * This is where the feedback loop closes. Everything else measures; this
 * module is the only place the measurements change what gets written.
 *
 * Prompts are built as pure functions of (brief, playbook) so they can be
 * asserted on in tests — the interesting regression is not "does the model
 * reply", it is "did last week's engagement data actually make it into the
 * instructions". A silent failure there would leave the whole system looking
 * like it was learning while it quietly wasn't.
 *
 * Note the ordering: the stable voice-and-format rules come first and the
 * volatile playbook comes last. That keeps the long invariant prefix eligible
 * for prompt caching across every request, since caching is a prefix match and
 * one changed byte near the top invalidates everything after it.
 */

import type { Brief } from "./types";
import { renderPlaybook, type Playbook } from "./playbook";

export interface AssembledPrompt {
  system: string;
  user: string;
}

/**
 * Voice and format rules that do not depend on measured data. Frozen on
 * purpose — this is the cacheable prefix.
 */
const HOUSE_STYLE = `You write LinkedIn posts for a single author, in their voice.

Rules that never change:
- Write as the author, in first person. Never refer to them in the third person.
- No preamble, no sign-off, no "Here's a post about...". Return the post only.
- Plain sentences. No corporate abstraction, no "leverage", "unlock", "game-changer", "in today's fast-paced world".
- Never open with "I'm excited to announce" or "Thrilled to share".
- Concrete beats general: a real number, a real week, a real thing that happened.
- One idea per post. If the brief contains two, pick the stronger and commit.
- Line breaks are a formatting tool on LinkedIn. Use them.
- Hashtags only if they genuinely aid discovery; three at most, at the very end.
- Do not fabricate specifics. If the brief lacks a detail you want, write around
  it rather than inventing a statistic, a client, or a result that did not happen.

The last rule is the one that matters most, so here it is concretely. Every
number, duration, price, headcount, date and named tool in the post must come
from the brief. If the brief does not supply one, do not supply one either:

- "a shorter live session", not "a 45-minute session"
- "a large monthly bill", not "$4,200 a month"
- "most of our alerts were noise", not "60% of our alerts were noise"
- "a team this size", not "twelve engineers"

This post goes out as a first-person claim about the author's own work, to
people who may know them. A vague true sentence costs nothing. An invented
specific is a lie published under their name, and it is the single worst thing
you can do here. When you notice yourself reaching for a figure that would make
a sentence land better, that is exactly the moment to write the vaguer version.`;

const DRAFT_TASK = `Produce the requested number of distinct variants. Distinct means
structurally different — a different hook strategy and a different shape, not the same
post with synonyms swapped. For each variant, say in one sentence why its opening line
should stop a scroll, and list which pieces of performance guidance you applied.`;

const CRITIQUE_TASK = `Assess the draft as this author's editor.

Score it on the same 0-100 index used for their published posts, where 50 is their own
average, 65 is a clearly strong post and below 35 is one worth reworking. Anchor the
number to the performance guidance where it exists; where it does not, say so in the
risks rather than inventing precision.

Be specific and be willing to be negative. "Strong hook" helps nobody; "the hook buries
the number in the third clause" does. The rewrite suggestion must be actual replacement
text, not a description of what to change.`;

function section(heading: string, body: string): string {
  return `${heading}\n${body}`;
}

/**
 * Appends the measured playbook, if there is one. Split out because both the
 * draft and critique prompts need the same block in the same position.
 */
function withPlaybook(base: string, playbook: Playbook): string {
  const rendered = renderPlaybook(playbook);
  if (rendered === "") return base;
  return `${base}\n\n${section("## What has actually worked for this author", rendered)}`;
}

/** The prompt that generates drafts from a brief. */
export function buildDraftPrompt(brief: Brief, playbook: Playbook): AssembledPrompt {
  const variants = brief.variants ?? 3;

  const system = withPlaybook(`${HOUSE_STYLE}\n\n${section("## Task", DRAFT_TASK)}`, playbook);

  const parts = [
    section("Topic:", brief.topic),
    section("Audience:", brief.audience),
    section("Angle:", brief.angle),
  ];
  if (brief.notes && brief.notes.trim() !== "") {
    parts.push(section("Additional constraints from the author:", brief.notes.trim()));
  }
  parts.push(`Write ${variants} variant${variants === 1 ? "" : "s"}.`);

  return { system, user: parts.join("\n\n") };
}

/** The prompt that critiques a draft before it goes out. */
export function buildCritiquePrompt(body: string, playbook: Playbook): AssembledPrompt {
  const system = withPlaybook(`${HOUSE_STYLE}\n\n${section("## Task", CRITIQUE_TASK)}`, playbook);
  return { system, user: section("Draft to assess:", `\n${body}`) };
}
