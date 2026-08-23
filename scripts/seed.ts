/**
 * Fills the database with a plausible history so the playbook has something to
 * show.
 *
 * Run with: npm run seed
 *
 * Every post here is invented, and so are the numbers attached to them. This
 * exists so the interface can be explored and the learning loop demonstrated
 * without waiting weeks for real engagement. Nothing in the app treats seeded
 * posts differently, and no test depends on them.
 *
 * The corpus is deliberately lopsided: short, question-led, broken-up posts do
 * well and long unbroken ones do badly. That is not a claim about LinkedIn —
 * it is a signal strong enough to be visible at this sample size, so the
 * shrinkage is easy to watch as posts accumulate.
 */

import { loadConfig } from "../server/src/config";
import { openDatabase } from "../server/src/db";
import { PostRepository } from "../server/src/repository";
import { buildPlaybook, scoreCorpus } from "../packages/core/src";

interface Seed {
  body: string;
  impressions: number;
  reactions: number;
  comments: number;
  reshares: number;
  clicks: number;
  daysAgo: number;
}

const WINNERS: string[] = [
  `Why did our staging environment survive four years?

Nobody ever asked what it caught.

We asked. The answer was: not much. It caught config drift we would have caught in review, and it cost a person a week every month to keep alive.

We deleted it.

What is still running in your stack because nobody has asked?`,

  `What are your sprint estimates actually used for?

I asked that after a quarter of estimating everything. Nobody could name a decision the numbers changed.

They went into the tracker. They came out of nowhere.

We plan by scope and risk now, and talk openly about what feels uncertain.

Estimation stopped being useful the moment it stopped feeding a decision.`,

  `Take-home tests filter for free time, not skill.

The engineer with kids and a commute does not have a spare weekend. The one who does is not better — just less busy.

We replaced ours with a paid live session. Same signal, far less of a tax on the people we most wanted to hire.

Who is your process quietly screening out?`,

  `Our on-call rota stopped burning people out.

We did not hire anyone.

We deleted alerts. Most fired on things that resolved themselves before anyone opened a laptop, and every one of them taught the team that pages do not matter.

Fewer, louder alerts. That was the whole fix.`,

  `I stopped writing weekly status updates.

Nobody noticed for a month.

When someone finally did, it was to ask a question the update would never have answered, because a status update is written to be skimmed rather than read.

Now I write a paragraph when something changes. Fewer words, more replies.`,
];

const LOSERS: string[] = [
  `We have been thinking a great deal recently about the ways in which modern engineering organisations approach the question of environment parity, and it seems to us that there is a considerable amount of received wisdom in this space which does not necessarily hold up to scrutiny when examined in the context of the actual costs involved in maintaining infrastructure that exists primarily in order to replicate other infrastructure. There are of course many considerations at play, and it would be reductive to suggest that any single approach is universally correct across every organisational context, but our experience suggests that the default assumption in favour of maintaining a full staging environment deserves rather more interrogation than it typically receives from teams who have inherited it as a practice rather than chosen it deliberately.`,

  `Estimation practices in software delivery have long been a subject of considerable debate within the industry, and there are a great many perspectives on the question of whether story points, ideal days, t-shirt sizing, or any of the numerous other approaches represent the most effective means of forecasting delivery timelines in a context characterised by significant and largely irreducible uncertainty. Our own journey through these questions has taken us through several iterations of practice, each of which has taught us something about the relationship between the effort invested in producing estimates and the value ultimately derived from them by the various stakeholders who consume that information.`,

  `The question of how best to assess technical capability during a hiring process is one that continues to generate substantial discussion, and reasonable people disagree considerably about the relative merits of the various approaches available to hiring teams today. Take-home exercises, live coding sessions, system design discussions, and portfolio reviews all have their advocates and their detractors, and it would be difficult to argue that any one of them represents a complete solution to the fundamental problem of predicting future performance on the basis of a necessarily limited sample of behaviour observed under artificial conditions.`,

  `Incident response and on-call practices represent an area where the gap between stated organisational values and lived engineering experience is often at its most visible, and there is a considerable body of writing on the subject which addresses the structural and cultural factors contributing to sustainable versus unsustainable operational burdens over the long term. In reflecting on our own practices in this area, we have found it useful to consider not only the raw volume of alerts generated by our monitoring systems but also the more qualitative question of what those alerts communicate to the people receiving them.`,
];

/**
 * Enough spread that the corpus has a real standard deviation, without the
 * tidy identical numbers that would make the playbook look fabricated.
 */
function toSeed(body: string, strong: boolean, daysAgo: number): Seed {
  const jitter = (base: number) => Math.round(base * (0.75 + ((daysAgo * 37) % 50) / 100));

  return strong
    ? {
        body,
        impressions: jitter(4200),
        reactions: jitter(180),
        comments: jitter(22),
        reshares: jitter(9),
        clicks: jitter(40),
        daysAgo,
      }
    : {
        body,
        impressions: jitter(3100),
        reactions: jitter(19),
        comments: jitter(1),
        reshares: 0,
        clicks: jitter(6),
        daysAgo,
      };
}

function main(): void {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  const repository = new PostRepository(db);

  const existing = repository.count();
  if (existing > 0) {
    console.error(
      `${config.databasePath} already holds ${existing} post(s).\n` +
        "Seeding would mix invented numbers into real ones, so nothing was written.\n" +
        "Delete the database file first if that is what you want.",
    );
    process.exitCode = 1;
    db.close();
    return;
  }

  const seeds = [
    ...WINNERS.map((body, i) => toSeed(body, true, 40 - i * 4)),
    ...LOSERS.map((body, i) => toSeed(body, false, 38 - i * 4)),
  ];

  for (const seed of seeds) {
    const published = new Date(Date.now() - seed.daysAgo * 24 * 60 * 60 * 1000);
    const post = repository.create({ body: seed.body }, published);

    repository.update(
      post.id,
      { status: "published", publishedAt: published.toISOString() },
      published,
    );
    repository.recordMetrics(
      post.id,
      {
        impressions: seed.impressions,
        reactions: seed.reactions,
        comments: seed.comments,
        reshares: seed.reshares,
        clicks: seed.clicks,
      },
      published,
    );
  }

  // One draft and one queued post, so the queue is not entirely history.
  repository.create({ body: "A draft waiting for a better opening line." });
  repository.create({
    body: "Queued for tomorrow morning.",
    status: "scheduled",
    scheduledFor: new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString(),
  });

  const playbook = buildPlaybook(scoreCorpus(repository.measured()));
  const signals = playbook.entries.filter((entry) => Math.abs(entry.adjustedLift) >= 2);

  console.log(`Seeded ${seeds.length} published posts, 1 draft, 1 queued.`);
  console.log(
    `Playbook: ${playbook.sampleSize} measured, ${signals.length} signal(s) above threshold` +
      `${playbook.provisional ? ", still provisional" : ""}.`,
  );

  for (const entry of signals.slice(0, 5)) {
    const believed = `${entry.adjustedLift > 0 ? "+" : "−"}${Math.abs(entry.adjustedLift).toFixed(1)}`;
    const measured = `${entry.lift > 0 ? "+" : "−"}${Math.abs(entry.lift).toFixed(1)}`;
    console.log(
      `  ${believed.padStart(6)}  ${entry.label.padEnd(38)}` +
        `measured ${measured}, ${Math.round(entry.confidence * 100)}% believed`,
    );
  }

  db.close();
}

main();
