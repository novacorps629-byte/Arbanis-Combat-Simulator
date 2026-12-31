// Whole parties: four classes with the SRD's subclasses, beside the same four with Allen's own.
// Allen asked for these four pairs on 29 December 2026. In the second, a witch takes the Sorcerer's
// place in the Arbanis party, once for each tradition.
//
//   node src/run/balance-parties.js                    plays every run that isn't finished yet
//   node src/run/balance-parties.js --srd              only the classic parties
//   node src/run/balance-parties.js --pair martial     one pair, and --level 5 one level
//   node src/run/balance-parties.js --swaps            also the classic parties with one of Allen's subclasses at a time
//   node src/run/balance-parties.js --singles          each of Allen's subclasses alone in one classic party, without trolls
//   node src/run/balance-parties.js --mastery          the Weird Sisterhood at level 17 with and without Mass Suggestion
//   node src/run/balance-parties.js --sizes 0.7,1,1.4  only the classic parties against the other enemies, to choose how many
//   node src/run/balance-parties.js --fights 40        how often each fight is played, 100 unless told otherwise
//   node src/run/balance-parties.js --minutes 9        starts no new run after 9 minutes
//   node src/run/balance-parties.js --only party-wild-seer-3,party-wild-classic-3    only runs whose names start so
//   node src/run/balance-parties.js --part 3/18        one of 18 shares of about the same length, for several computers
//   node src/run/balance-parties.js --report           says what the finished runs came to, without playing
//   node src/run/balance-parties.js --print            also prints each result in full, to collect them from a log
//
// Both parties of a pair meet the same enemies on the same map, with ready-made characters, the tactics
// of their class and the fast setting. The fights are PARTY_FIGHTS of balance-fights.js. As in D247, the crowd,
// the group and the boss count together, and `better` of limits.js says who did better. The fight against
// spellcasters is reported beside them. Each run is a file in results/balance-parties. Runs of different
// versions are never compared: empty that folder after a change to the rules or the tactics.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { play } from './balance.js';
import { OTHER_SIZES, OTHERS, otherFight, PARTY_FIGHTS, SINGLE_FIGHTS } from './balance-fights.js';
import { pool } from './balance-limits.js';
import { loadContent } from './content.js';
import { better } from './limits.js';
import { RESULTS } from './results.js';

/** Each pair: the classic four, and who has each of those places among Allen's. */
export const PAIRS = {
  martial: {
    classic: ['fighter/champion', 'rogue/thief', 'cleric/life-domain', 'wizard/evoker'],
    arbanis: { arbanis: ['fighter/wyrmguard', 'rogue/stillhand', 'cleric/wild-night-domain', 'wizard/inquisitor'] },
  },
  wild: {
    classic: ['barbarian/path-of-the-berserker', 'monk/warrior-of-the-open-hand', 'druid/circle-of-the-land', 'sorcerer/draconic-sorcery'],
    arbanis: Object.fromEntries(['seer', 'cauldron-witch', 'malefic-witch'].map((tradition) => [tradition,
      ['barbarian/path-of-the-inked-debt', 'monk/warrior-of-the-blood-hawk', 'druid/circle-of-the-first-song', `witch/${tradition}`]])),
  },
  sworn: {
    classic: ['bard/college-of-lore', 'paladin/oath-of-devotion', 'ranger/hunter', 'warlock/fiend-patron'],
    // Arbanis has no warlock subclass (Allen, 29 December 2026), so the warlock stays the classic one.
    arbanis: { 'arbanis-fiend': ['bard/college-of-the-cant', 'paladin/oath-of-the-fallen-spire', 'ranger/mirage-walker', 'warlock/fiend-patron'] },
  },
  hunters: {
    classic: ['fighter/champion', 'ranger/hunter', 'wizard/evoker', 'cleric/life-domain'],
    // The Spellwise is for Ravenguard NPCs only (Allen, 29 December 2026), so the Wyrmguard is here too.
    arbanis: { 'arbanis-wyrmguard': ['fighter/wyrmguard', 'ranger/lampbearer', 'wizard/inquisitor', 'cleric/wild-night-domain'] },
  },
};
const LEVELS = [3, 5, 11, 17];
const COUNTED = ['crowd', 'group', 'boss'];

/** Each of Allen's own subclasses to try alone, in the classic party of the first pair that has its class. The
 * Lampbearer names its pair, because the third pair has a ranger too. A witch takes the Sorcerer's place. The
 * Ledger-Keeper and the Spellwise are left out (Allen, 30 December 2026). */
export const SINGLES = [
  { words: 'fighter/wyrmguard' }, { words: 'rogue/stillhand' }, { words: 'cleric/wild-night-domain' }, { words: 'wizard/inquisitor' },
  { words: 'barbarian/path-of-the-inked-debt' }, { words: 'monk/warrior-of-the-blood-hawk' }, { words: 'monk/warrior-of-the-weird-sisterhood' }, { words: 'druid/circle-of-the-first-song' },
  { words: 'bard/college-of-the-cant' }, { words: 'paladin/oath-of-the-fallen-spire' }, { words: 'ranger/mirage-walker' }, { words: 'ranger/lampbearer', pair: 'hunters' },
  { words: 'witch/seer' }, { words: 'witch/cauldron-witch' }, { words: 'witch/malefic-witch' },
];
const SISTERHOOD = 'monk/warrior-of-the-weird-sisterhood';
/** Whose place it takes. */
const classOf = (words) => words.split('/')[0].replace('witch', 'sorcerer');

/** The parties of a pair by name: the classic one first, then Allen's, and with `swaps` the classic one with a single change. */
export function partiesOf({ classic, arbanis }, { swaps = false, singles = false, mastery = false } = {}) {
  if (mastery) {
    const place = classic.findIndex((words) => classOf(words) === 'monk');
    return place < 0 ? {} : { classic, 'with-warrior-of-the-weird-sisterhood': classic.with(place, SISTERHOOD), 'without-mass-suggestion': classic.with(place, `${SISTERHOOD}:used>weird-mastery-mass-suggestion`) };
  }
  if (singles) {
    const own = SINGLES.filter(({ words, pair }) => classic === (pair ? PAIRS[pair] : Object.values(PAIRS).find((one) => one.classic.some((other) => classOf(other) === classOf(words)))).classic);
    return { classic, ...Object.fromEntries(own.map(({ words }) => [`with-${words.split('/')[1]}`, classic.with(classic.findIndex((other) => classOf(other) === classOf(words)), words)])) };
  }
  if (!swaps) return { classic, ...arbanis };
  const changed = Object.values(arbanis).flatMap((party) => party.map((words, i) => [`with-${words.split('/')[1]}`, classic.with(i, words)]))
    .filter(([, party]) => party.some((words, i) => words !== classic[i]));
  return { classic, ...arbanis, ...Object.fromEntries(changed) };
}

/** How long a run takes beside the others, roughly, from the trial fights. */
const LENGTH = { 3: 1, 5: 1.2, 11: 2, 17: 4 };
const lengthOf = ({ level, fight }) => LENGTH[level] * (fight === 'crowd' ? 1.8 : fight === 'group' ? 1.3 : 1);

/** One of several shares of the runs, such as "3/18": the longest first, each to the share with the least to do. */
export function shareOf(runs, part) {
  const [, which, count] = /^(\d+)\/(\d+)$/.exec(part)?.map(Number) ?? [];
  if (!(which >= 1 && which <= count)) throw new Error(`A part is written like "3/18", not "${part}".`);
  const shares = Array.from({ length: count }, () => ({ total: 0, runs: [] }));
  for (const run of runs.toSorted((a, b) => lengthOf(b) - lengthOf(a))) {
    const least = shares.reduce((a, b) => (b.total < a.total ? b : a));
    least.total += lengthOf(run);
    least.runs.push(run);
  }
  return shares[which - 1].runs;
}

/** The fights without trolls, and those against the other kinds of enemies. */
const singleFights = (pair) => Object.fromEntries(Object.entries(SINGLE_FIGHTS[pair]).map(([level, kinds]) => [level,
  { ...kinds, ...Object.fromEntries(Object.entries(OTHER_SIZES[pair]?.[level] ?? {}).map(([kind, size]) => [kind, otherFight(level, kind, size)])) }]));

/** Every run by name. */
export function runsOf({ swaps, singles, mastery, srd, pair, level, sizes, fights = 100 } = {}) {
  const runs = [];
  // Only the classic parties against the other enemies in several numbers, to choose fair ones.
  if (sizes) {
    for (const [id, { classic: party }] of Object.entries(PAIRS)) for (const at of LEVELS) for (const kind of OTHERS) for (const size of sizes.split(',')) {
      runs.push({ name: `sizes-${id}-${at}-${kind}-x${size.replace('.', '-')}`, pair: id, who: 'classic', party, level: at, fight: `${kind} x${size}`, enemies: otherFight(at, kind, Number(size)), fights });
    }
    return runs;
  }
  for (const [id, both] of Object.entries(PAIRS)) for (const [who, party] of Object.entries(partiesOf(both, { swaps, singles, mastery }))) {
    for (const [at, kinds] of Object.entries(singles || mastery ? singleFights(id) : PARTY_FIGHTS[id])) for (const [fight, enemies] of Object.entries(kinds)) {
      // She has Weird Mastery from level 17.
      if (mastery && at !== '17') continue;
      if ((pair && pair !== id) || (level && String(level) !== at) || (srd && who !== 'classic')) continue;
      runs.push({ name: `party-${id}-${who}-${at}-${fight}`, pair: id, who, party, level: Number(at), fight, enemies, fights });
    }
  }
  return runs;
}


/** Each of Allen's parties beside the classic one of its pair, level by level, from the runs that are finished. */
export function comparisons(results) {
  const good = results.filter(({ totals }) => totals);
  const versions = new Set(good.map(({ simulator, tactics, seed }) => JSON.stringify([simulator, tactics, seed])));
  if (versions.size > 1) throw new Error(`These runs can't be compared, because they used different versions: ${[...versions].join(' and ')}.`);
  const found = (pair, who, level, fights) => {
    const own = good.filter((run) => run.pair === pair && run.who === who && run.level === level && fights.includes(run.fight));
    return own.length === fights.length ? pool(own) : null;
  };
  const rows = [];
  for (const { pair, who, level } of new Map(good.map((run) => [`${run.pair} ${run.who} ${run.level}`, run])).values()) {
    if (who === 'classic') continue;
    for (const [part, fights] of [['all three', COUNTED], ['the other enemies', OTHERS], ...[...COUNTED, 'casters', ...OTHERS].map((fight) => [fight, [fight]])]) {
      const mine = found(pair, who, level, fights);
      const classic = found(pair, 'classic', level, fights);
      if (mine && classic) rows.push({ pair, who, level, part, mine, classic, ...better(mine, classic) });
    }
  }
  // And everything that counts at all four levels together.
  for (const { pair, who } of new Map(good.map((run) => [`${run.pair} ${run.who}`, run])).values()) {
    if (who === 'classic') continue;
    const [mine, classic] = [who, 'classic'].map((id) => good.filter((run) => run.pair === pair && run.who === id && COUNTED.includes(run.fight)));
    if ([mine, classic].some((own) => own.length < LEVELS.length * COUNTED.length)) continue;
    const [a, b] = [pool(mine), pool(classic)];
    rows.push({ pair, who, level: LEVELS.join(', '), part: 'all three', mine: a, classic: b, ...better(a, b) });
  }
  return rows;
}

const percent = (share) => `${Math.round(100 * share)}%`;
const shown = ({ won, fights, hp }) => `won ${percent(won / fights)} with ${percent(hp)} of its Hit Points left`;

async function main() {
  const { values } = parseArgs({ options: {
    srd: { type: 'boolean' }, swaps: { type: 'boolean' }, singles: { type: 'boolean' }, mastery: { type: 'boolean' }, sizes: { type: 'string' }, report: { type: 'boolean' }, print: { type: 'boolean' }, pair: { type: 'string' }, level: { type: 'string' },
    fights: { type: 'string', default: '100' }, minutes: { type: 'string' }, part: { type: 'string' }, only: { type: 'string', default: '' }, results: { type: 'string', default: join(RESULTS, 'balance-parties') },
  } });
  const all = runsOf({ ...values, fights: Number(values.fights) }).filter(({ name }) => values.only.split(',').some((start) => name.startsWith(start)));
  const runs = values.part ? shareOf(all, values.part) : all;
  mkdirSync(values.results, { recursive: true });
  const file = ({ name }) => join(values.results, `${name}.json`);
  const read = (run) => (existsSync(file(run)) ? JSON.parse(readFileSync(file(run), 'utf8')) : undefined);
  if (!values.report) {
    const content = await loadContent();
    if (content.problems.length) throw new Error('Some content has problems. Run "sim check" to see them.');
    const missing = [...new Set(runs.flatMap(({ party }) => party))].filter((words) => !content.catalog.subclasses[words.split(':')[0].split('/')[1]]);
    if (missing.length) throw new Error(`This version doesn't have ${missing.join(', ')} yet.`);
    const wanted = runs.map((run) => ({ ...run, upTo: run.fights, before: read(run) })).filter(({ before, fights }) => !before?.problem && (before?.totals.fights ?? 0) < fights);
    await play(wanted, content, (result) => {
      writeFileSync(file(result), `${JSON.stringify(result)}\n`);
      console.log(`${result.name}: ${result.problem ? result.problem.split('\n')[0] : `won ${result.totals.won} of ${result.totals.fights}`}, ${Math.round(result.seconds)} seconds`);
    }, { until: values.minutes ? performance.now() + Number(values.minutes) * 60_000 : Infinity });
  }
  const results = runs.map(read).filter(Boolean);
  // Without the plan, which "party-fights.json" and the code already say.
  if (values.print) for (const { plan, ...result } of results) console.log(`RESULT ${JSON.stringify(result)}`);
  for (const { name, problem } of results) if (problem) console.log(`${name} stopped: ${problem.split('\n')[0]}`);
  for (const { pair, who, level, part, mine, classic, sign, by } of comparisons(results)) {
    const verdict = sign ? `${sign > 0 ? 'better' : 'worse'} by ${by === 'hp' ? 'Hit Points' : 'wins'}` : 'too close to call';
    console.log(`${pair} ${who}, level ${level}, ${part}: ${verdict}. It ${shown(mine)}, the classic party ${shown(classic)}.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
