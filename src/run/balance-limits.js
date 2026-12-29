// The limits that Allen set for the balance report before any result (D247 in Rulings), and what the
// finished runs say about each. The runs themselves are in balance.js.

import { better } from './limits.js';
import { members } from './report.js';
import { limitsOf } from './totals.js';

/** At how many of the four levels a class has to be beyond all six SRD classes. */
const LEVELS = 2;
/** Beyond how many of the SRD monsters a creature has to be. */
const MOST = 0.9;
/** With fewer SRD monsters than this there is no verdict. */
const FEWEST = 10;

/** Several runs of the same party as one: its wins, and the average share of Hit Points it had left. */
export function pool(runs) {
  const won = runs.reduce((sum, { totals }) => sum + totals.won, 0);
  const fights = runs.reduce((sum, { totals }) => sum + totals.fights, 0);
  const hp = runs.reduce((sum, { totals }) => {
    const all = members(totals);
    return sum + all.reduce((n, [, c]) => n + c.hp, 0) / all.reduce((n, [, c]) => n + c.max, 0);
  }, 0) / runs.length;
  return { won, fights, hp, ...limitsOf(won, fights) };
}

const shown = ({ won, fights, low, high, hp }) => ({ won: won / fights, low, high, hp, fights });

/** Each Arbanis class at each level, beside the SRD classes it is compared with. */
export function judgeClasses(runs) {
  const levels = [...new Set(runs.map(({ level }) => level))].sort((a, b) => a - b);
  const count = new Set(runs.map(({ level, fight }) => `${level} ${fight}`)).size / levels.length;
  const at = (seat, level) => {
    const own = runs.filter((run) => run.seat === seat && run.level === level && run.totals);
    return own.length === count ? pool(own) : null;
  };
  const seats = (kind, isArbanis) => [...new Set(runs.filter((run) => run.kind === kind && run.isArbanis === isArbanis).map(({ seat }) => seat))];
  return runs.map(({ kind }) => kind).filter((kind, i, all) => all.indexOf(kind) === i).flatMap((kind) => seats(kind, true).map((seat) => {
    const rows = levels.map((level) => {
      const mine = at(seat, level);
      const others = seats(kind, false).map((id) => [id, at(id, level)]);
      if (!mine || others.some(([, x]) => !x)) return { level, missing: true };
      const against = Object.fromEntries(others.map(([id, x]) => [id, better(mine, x)]));
      const isFull = runs.every((run) => run.seat !== seat || run.level !== level || run.totals.fights >= run.fights);
      const signs = Object.values(against).map(({ sign }) => sign);
      return {
        level, ...shown(mine), others: Object.fromEntries(others.map(([id, x]) => [id, shown(x)])), against,
        // One that stopped early did so because neither can come out any more (balance-early.js).
        beatsAll: isFull && signs.every((s) => s > 0), losesToAll: isFull && signs.every((s) => s < 0),
      };
    });
    const ahead = rows.filter(({ beatsAll }) => beatsAll).length;
    const behind = rows.filter(({ losesToAll }) => losesToAll).length;
    const isWhole = rows.every(({ missing }) => !missing);
    return { seat, rows, ahead, behind, verdict: !isWhole ? 'unfinished' : ahead >= LEVELS ? 'too strong' : behind >= LEVELS ? 'too weak' : 'within the limits' };
  }));
}

/** Each creature beside the SRD monsters it is compared with. The harder one is the one the party does worse against. */
export function judgeCreatures(runs) {
  return runs.filter(({ isArbanis }) => isArbanis).map((run) => {
    const all = runs.filter((other) => !other.isArbanis && other.cr === run.cr);
    const base = { creature: run.creature, cr: run.cr, level: run.level, count: run.enemies[run.creature] };
    if (!run.totals || !all.length) return { ...base, problem: run.problem, verdict: 'unfinished' };
    const mine = pool([run]);
    const peers = all.filter(({ totals }) => totals).map((peer) => ({ creature: peer.creature, ...pool([peer]) }));
    const signs = peers.map((peer) => better(mine, peer).sign);
    const harder = signs.filter((s) => s < 0).length;
    const easier = signs.filter((s) => s > 0).length;
    const verdict = peers.length < FEWEST ? 'too few to compare' : harder >= MOST * peers.length ? 'too strong' : easier >= MOST * peers.length ? 'too weak' : 'within the limits';
    return { ...base, ...shown(mine), peers: peers.map((peer) => ({ creature: peer.creature, ...shown(peer) })), harder, easier, verdict };
  });
}

const percent = (share) => Math.round(100 * share);

/** Everything D247 asks, from the runs that are finished. */
export function judge(runs) {
  // Only runs of one level, or of one Challenge Rating, are ever compared with each other.
  const versions = {};
  for (const [group, own] of Map.groupBy(runs, ({ part, level, cr }) => (part === 'class' ? `level ${level}` : `Challenge Rating ${cr}`))) {
    const found = {};
    for (const { simulator, tactics, seed, rules = {} } of own) {
      for (const [name, value] of Object.entries({ simulator, tactics, seed, ...rules })) (found[name] ??= new Set()).add(value);
    }
    const mixed = Object.entries(found).filter(([, values]) => values.size > 1);
    if (mixed.length) throw new Error(`The runs of ${group} can't be compared, because they differ in ${mixed.map(([name, values]) => `${name} (${[...values].join(' and ')})`).join(', ')}.`);
    versions[group] = Object.fromEntries(Object.entries(found).map(([name, [value]]) => [name, value]));
  }
  const classes = judgeClasses(runs.filter(({ part }) => part === 'class'));
  const creatures = judgeCreatures(runs.filter(({ part }) => part === 'creature'));
  const problems = runs.filter(({ problem }) => problem).map(({ name, problem }) => ({ name, problem }));
  const lines = [
    ...classes.map(({ seat, verdict, ahead, behind, rows }) => `${seat}: ${verdict}. Better than all six at ${ahead} levels, worse than all six at ${behind}. Won ${rows.map(({ level, won, missing }) => (missing ? `? at ${level}` : `${percent(won)} at ${level}`)).join(', ')}.`),
    ...creatures.map(({ creature, cr, verdict, won, harder, easier, peers }) => `${creature} (${cr}): ${verdict}.${peers ? ` The party won ${percent(won)}. Harder than ${harder} and easier than ${easier} of ${peers.length}.` : ''}`),
    ...problems.map(({ name, problem }) => `${name} stopped: ${problem.split('\n')[0]}`),
  ];
  return { versions, classes, creatures, problems, lines };
}
