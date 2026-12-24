// What an AI tool can do with the simulator: list the saved fights, run them, ask about the
// results, read one fight and compare two results. Each tool says the same as its command on the
// command line (src/run/commands.js), because it runs that command.

import { availableParallelism } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import * as z from 'zod';
import { runCommand } from '../src/run/commands.js';
import { TOPICS } from '../src/run/query.js';
import { count, thousands } from '../src/run/report.js';

/** Claude desktop gives up on a tool after about 4 minutes and Antigravity after 3, so a long run answers before that. */
const PATIENCE = 45_000;
/** How much of a log is given at once, in characters. */
const PAGE = 20_000;

export const INSTRUCTIONS = `This is Allen's Arbanis Combat Simulator. It plays Dungeons & Dragons fights on a grid under the 2024 rules (SRD 5.2.1) and answers questions about what happened.
- Every answer starts with one sentence that can be read aloud. Give that sentence first, and the details when they are asked for.
- Every number has to come from a tool. Never work one out or remember one from D&D rules. When no tool can answer, say so.
- When an answer says that it is provisional, not accurate yet or based on too few cases, say that too.
- Ask about a finished result as often as needed. Only a change to the fight, its tactics or the number of fights needs a new run.
- A result, fight or day can be called by its id, its name or a spoken name such as "fight one". "latest" is the newest result.
- A message can mention a command such as "sim run" or an option such as "--set". That is how the command line says it. Use the tool or field with the same meaning.`;

const READS = { readOnlyHint: true, openWorldHint: false };
const result = (what) => z.string().default('latest').describe(`${what}: its id, the name of its fight for the newest one of that, or "latest"`);
const whole = z.number().int().min(1);

/**
 * Every tool: what it is for, what it takes, and what it does.
 * @param {{ contentRoot?: string, root?: string, patience?: number }} [where] the folders with the content and
 *   with the results, when they aren't the simulator's own, and how long a run is waited for, in milliseconds
 */
export function createTools({ contentRoot, root, patience = PATIENCE } = {}) {
  const places = { contentRoot, root };
  const command = async (name, words, options = {}, how = {}) => say(await runCommand(name, written(words, options), { ...places, ...how }));
  let job = null; // The run that is going on, or the last one.

  /** The answer of the run, or how far it is when that takes too long. */
  async function waitForRun() {
    const { promise } = job;
    const patient = new AbortController();
    try {
      const done = await Promise.race([promise, delay(patience, null, { signal: patient.signal })]);
      if (done) {
        if (done.error) throw done.error;
        return done.text;
      }
    } finally {
      patient.abort();
    }
    return progressOf(job);
  }

  /** "Latest" isn't what someone expects while a newer one is still being made. */
  const about = (said, text) => (said === 'latest' && job?.isRunning ? `${text}\n\nThis is about an earlier result. ${progressOf(job)}` : text);

  const tools = {
    list_saved: {
      title: 'List saved fights',
      description: 'Lists the saved fights and days that run_fight can play. Also lists the results so far, the tactics profiles, maps, creatures or spells.',
      input: { what: z.enum(['setups', 'results', 'profiles', 'maps', 'creatures', 'spells']).default('setups').describe('"setups" are the saved fights and days') },
      annotations: READS,
      act: ({ what }) => command('list', [what]),
    },
    run_fight: {
      title: 'Run a saved fight',
      description: 'Plays a saved fight or a saved day many times and says how often the party won. The result is saved, so that ask_result, read_fight and compare_results can use it. '
        + 'A long run goes on by itself: the answer then says how far it is, and check_run gives the rest. The changes count for this run only, and the saved fight stays as it is.',
      input: {
        fight: z.string().describe('The id, name or spoken name of a saved fight or day, as list_saved gives them'),
        fights: whole.max(100_000).default(100).describe('How many times to play it. With 1,000 the chance of winning is known to about 3 percent'),
        seed: z.union([z.number().int().min(0), z.string()]).default(1).describe('The same seed always gives the same fights. Use the same one for results that will be compared'),
        tactics: z.enum(['fast', 'full']).optional().describe('"full" looks ahead and is several times slower. Without this, up to 100 fights use full and more use fast'),
        changes: z.array(z.string()).default([]).describe('Changes for this run, each "what=value": "fighter.profile=eager-raiders" (tactics of a creature, a kind or a side), "fighter.aggression=0.9", '
          + '"fighter.at=C5" (start), "tough.use=bandit" (who it is), "fighter.carry.potion-of-healing=2" (items), "map=stone-yard-16x12", "limits.maxRounds=10"'),
        add: z.array(z.string()).default([]).describe('Creatures to add, such as "enemies:two wolves" or "enemies:tough@Q6"'),
        without: z.array(z.string()).default([]).describe('Creatures to leave out, by id, kind or starting square, such as "tough-1", "tough" or "P3"'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      act({ fight, fights, seed, tactics, changes, add, without }) {
        if (job?.isRunning) throw new Error(`${progressOf(job)} Only one run can go on at a time.`);
        const stopper = new AbortController();
        const now = { fight, all: fights, done: 0, started: performance.now(), stopper, isRunning: true };
        // One core is left alone, so that the computer stays quick. The results are the same with any number.
        const options = { fights, seed, tactics, set: changes, add, without, cores: Math.max(1, availableParallelism() - 1) };
        now.promise = command('run', [fight], options, { signal: stopper.signal, onProgress: (done) => { now.done = done; } })
          .then((text) => ({ text }), (error) => ({ error }))
          .finally(() => { now.isRunning = false; });
        job = now;
        return waitForRun();
      },
    },
    check_run: {
      title: 'Check or stop a run',
      description: 'Waits for the run that run_fight started and gives its result, or says how far it is. Call it again until the result is there. It can also stop the run.',
      input: { stop: z.boolean().default(false).describe('Stops the run. Nothing of it is saved') },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      async act({ stop }) {
        if (!job) return 'Nothing was run since the connection started. Earlier results are still there: list_saved lists them.';
        if (!stop || !job.isRunning) return waitForRun();
        job.stopper.abort(new Error(`The run of ${job.fight} was stopped, and nothing of it was saved.`));
        const { text, error } = await job.promise;
        return text ?? error.message;
      },
    },
    ask_result: {
      title: 'Ask about a result',
      description: 'Answers a question about a finished run from its saved fights, without playing anything again. Use "about" for the usual questions, or "count" for uses of one ability or for events of one kind. '
        + `The questions are: ${Object.entries(TOPICS).map(([id, { is }]) => `${id} (${is})`).join('; ')}.`,
      input: {
        result: result('The result'),
        about: z.enum(Object.keys(TOPICS)).optional().describe('The usual question to answer. Leave it out with "count"'),
        count: z.string().optional().describe('An ability to count, such as "second-wind", or a kind of event, such as "attack"'),
        where: z.array(z.string()).default([]).describe('Only with "count": which ones to count. "changed-result", or a name and a value such as "round=1", "target=enemies", "won=no", "fight=12" or "hit=true"'),
        who: z.string().optional().describe('Only this creature, such as "fighter" or "troll-1"'),
        part: whole.optional().describe('Only this part of a day, counted from 1 with the rests'),
      },
      annotations: READS,
      async act({ result: said, ...question }) {
        if (question.about && question.count) throw new Error('Use either "about" or "count", not both.');
        return about(said, await command('ask', [said], question));
      },
    },
    read_fight: {
      title: 'Read one fight',
      description: 'Gives the turn-by-turn log of one fight or day of a result, with every roll. Use it for questions about what happened in one fight, and why. A long log comes in pages.',
      input: { result: result('The result'), fight: whole.default(1).describe('The number of the fight in the result'), page: whole.default(1) },
      annotations: READS,
      async act({ result: said, fight, page }) {
        const pages = inPages(about(said, await command('replay', [said], { fight })));
        if (page > pages.length) throw new Error(`This log has ${count(pages.length, 'page')}, so there is no page ${page}.`);
        const next = page < pages.length ? `\n\nThis was page ${page} of ${pages.length}. Ask for page ${page + 1} to read on.` : '';
        return pages[page - 1] + next;
      },
    },
    compare_results: {
      title: 'Compare two results',
      description: 'Says which of two results was won more often, and whether the difference could be chance. It also says so when they used different rules versions or tactics.',
      input: { first: result('The first result').unwrap(), second: result('The second result').unwrap() },
      annotations: READS,
      act: ({ first, second }) => command('compare', [first, second]),
    },
  };
  /** Ends a run that is still going on, when the connection closes. */
  const close = async () => {
    if (!job?.isRunning) return;
    job.stopper.abort(new Error('The connection was closed.'));
    await job.promise;
  };
  return { tools, close };
}

/** Words and options as they would be typed. "--" keeps a name that starts with a hyphen from being read as an option. */
function written(words, options) {
  const typed = Object.entries(options).flatMap(([name, value]) => [value ?? []].flat().map((one) => `--${name}=${one}`));
  return [...typed, '--', ...words];
}

/** An answer as text, without the hints on what to type next. */
function say({ sentence, lines }) {
  const kept = lines
    .filter((line) => !/^Read a (?:fight|day) with: sim /.test(line))
    .map((line) => line.replace(/ Ask more with: sim .*$/, '').replace(/^You can ask with --about:$/, 'You can ask about:'));
  return [sentence, ...(kept.length ? ['', ...kept] : [])].join('\n');
}

function progressOf({ fight, done, all, started }) {
  const seconds = (performance.now() - started) / 1000;
  const left = done ? Math.ceil((seconds * (all - done)) / done / 60) : null;
  return `The run of ${fight} is still going on: ${thousands(done)} of ${thousands(all)} are done${left ? `, and it needs about ${count(left, 'more minute')}` : ''}. Use check_run for the result.`;
}

/** Cuts a text into pages between lines. */
function inPages(text) {
  const pages = [''];
  for (const line of text.split('\n')) {
    if (pages.at(-1) && pages.at(-1).length + line.length > PAGE) pages.push(line);
    else pages[pages.length - 1] += pages.at(-1) === '' && pages.length === 1 ? line : `\n${line}`;
  }
  return pages;
}
