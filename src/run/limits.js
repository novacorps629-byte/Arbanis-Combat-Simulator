// The limits that Allen set for the witch before any official result (D49 in Rulings), and what the
// finished runs say about each. The runs themselves are in official.js.

import { joinTallies, tallyFight } from './tally.js';
import { damageRanking, FEW, foes, healingOf, members, ownedBy, pets, sumOf } from './report.js';
import { readFights } from './results.js';
import { limitsOf } from './totals.js';

/** "At least 5 points in 100 more of its full Hit Points left." */
const HP_POINTS = 0.05;
/** In how many of the six tests she has to be ahead of all three, or behind them. */
const ENOUGH = 4;
const WITCH = 'ailsa-kit';
const OTHERS = ['cleric', 'druid', 'wizard'];
const CONTROL_TESTS = ['the-crowd', 'two-blades', 'empty-armor'];

/**
 * The numbers that the limits need from one finished run.
 * @param {{ run: object, folder: string, summary: object }} result
 */
export async function gather({ run, folder, summary }) {
  const { totals, simulator, rules, tactics, seed, fights } = summary;
  const all = members(totals);
  const sum = (key) => all.reduce((n, [, c]) => n + c[key], 0);
  const { low, high } = limitsOf(totals.won, totals.fights);
  const turns = foes(totals).reduce((n, [, c]) => n + c.turns, 0);
  const witch = totals.creatures[WITCH];
  const healing = healingOf(totals);
  const hagstone = totals.abilities[`${WITCH}/hagstone`];
  const seat = all.find(([id]) => !['halvard', 'karzith', 'thalion'].includes(id));
  return {
    ...run,
    won: totals.won, fights, low, high,
    hp: sum('hp') / sum('max'),
    hpMargin: await hpMargin(folder, totals.side),
    rounds: totals.rounds / fights,
    fell: sum('dropped') / fights,
    died: sum('died') / fights,
    turnsLost: seat ? [seat, ...pets(totals, seat[0])].reduce((n, [id]) => n + sumOf(ownedBy(totals.turnsLost, id)), 0) / turns : 0,
    missed: seat ? [seat, ...pets(totals, seat[0])].reduce((n, [id]) => n + sumOf(ownedBy(totals.missed, id)), 0) / fights : 0,
    enemyTurns: turns,
    damage: damageRanking(totals).map(({ id, damage, own }) => ({ id, damage: damage / fights, own: own / fights })),
    healing: { brews: healing.brews / fights, others: healing.others / fights },
    hagstone: hagstone ? { uses: hagstone.uses, toMiss: hagstone.did.madeMiss ?? 0 } : { uses: 0, toMiss: 0 },
    abilities: Object.fromEntries(Object.values(totals.abilities).filter(({ who, kind }) => who === seat?.[0] && kind === 'ability').map(({ ability, uses, changed }) => [ability, { uses, changed }])),
    emptyTwice: witch ? witch.emptyTwice : null,
    versions: { simulator, rules, tactics: tactics.used, seed },
  };
}

/** How far the average share of Hit Points left could be off, at 95 percent. */
async function hpMargin(folder, side) {
  let [n, sum, squares] = [0, 0, 0];
  for await (const { parts } of readFights({ folder })) {
    const { creatures } = parts.length === 1 ? tallyFight(parts[0]) : joinTallies(parts.map(tallyFight));
    const all = Object.values(creatures).filter((c) => c.side === side && !c.owner);
    const share = all.reduce((x, { hp }) => x + hp, 0) / all.reduce((x, { max }) => x + max, 0);
    n++;
    sum += share;
    squares += share * share;
  }
  return n > 1 ? 1.96 * Math.sqrt((squares - (sum * sum) / n) / (n - 1) / n) : 1;
}

/**
 * Who does better by D49: the wins decide when they differ by more than the margin of error, and
 * otherwise the Hit Points left do, when they differ by 5 points in 100 or more.
 * @returns {{ sign: 1|0|-1, by: 'wins'|'hp'|null, wins: number, hp: number }} 1 when the first does better
 */
export function better(a, b) {
  const wins = a.won / a.fights - b.won / b.fights;
  // Newcombe's way, as "sim compare" does it.
  const down = Math.hypot(a.won / a.fights - a.low, b.high - b.won / b.fights);
  const up = Math.hypot(a.high - a.won / a.fights, b.won / b.fights - b.low);
  const hp = a.hp - b.hp;
  if (wins - down > 0) return { sign: 1, by: 'wins', wins, hp };
  if (wins + up < 0) return { sign: -1, by: 'wins', wins, hp };
  if (Math.abs(hp) >= HP_POINTS) return { sign: Math.sign(hp), by: 'hp', wins, hp };
  return { sign: 0, by: null, wins, hp };
}

/** The witch against each comparison character in each test, for one way to play her. */
function seatVerdict(of, tests) {
  const rows = tests.map((test) => {
    const mine = of('witch', test);
    const others = OTHERS.map((who) => [who, of(who, test)]);
    if (!mine || others.some(([, x]) => !x)) return { test, missing: true };
    const against = Object.fromEntries(others.map(([who, x]) => [who, better(mine, x)]));
    const signs = Object.values(against).map(({ sign }) => sign);
    return { test, against, beatsAll: signs.every((s) => s > 0), losesToAll: signs.every((s) => s < 0) };
  });
  const ahead = rows.filter(({ beatsAll }) => beatsAll).length;
  const behind = rows.filter(({ losesToAll }) => losesToAll).length;
  const complete = rows.every(({ missing }) => !missing);
  return { rows, ahead, behind, complete, verdict: !complete ? 'unfinished' : ahead >= ENOUGH ? 'too strong' : behind >= ENOUGH ? 'too weak' : 'within the limits' };
}

const sign = (id, title, shown, cases, details) => ({ id, title, shown: cases < FEW ? 'not enough to tell' : shown ? 'yes' : 'no', cases, ...details });

/** D49's signs for one way to play her, from her runs by test. */
function signsOf(runs, extras) {
  const tests = Object.keys(runs);
  const signs = [];
  const control = CONTROL_TESTS.filter((t) => runs[t]).map((t) => ({ test: t, share: runs[t].turnsLost, turns: runs[t].enemyTurns }));
  if (control.length === CONTROL_TESTS.length) signs.push(sign('control', 'Control is too strong', control.filter(({ share }) => share >= 0.5).length >= 2, Math.min(...control.map(({ turns }) => turns)), { control }));
  const day = runs['the-long-day'];
  if (day) {
    const { brews, others } = day.healing;
    signs.push(sign('draughts', 'Draughts are too strong', brews > others, day.fights, { share: brews / (brews + others || 1) }));
  }
  const top = tests.map((test) => {
    const [first] = runs[test].damage;
    const me = runs[test].damage.find(({ id }) => id === WITCH);
    const rest = runs[test].damage.filter(({ id }) => id !== WITCH).map(({ damage }) => damage);
    return { test, own: me.own, both: me.damage, best: Math.max(...rest), shown: first.id === WITCH && me.own <= Math.max(...rest) };
  });
  signs.push(sign('crann', 'Crann hits too hard', top.some(({ shown }) => shown), Math.min(...tests.map((t) => runs[t].fights)), { top }));
  const uses = tests.reduce((n, t) => n + runs[t].hagstone.uses, 0);
  const toMiss = tests.reduce((n, t) => n + runs[t].hagstone.toMiss, 0);
  signs.push(sign('hagstone', 'Hagstone is weak', toMiss / uses < 1 / 3, uses, { uses, toMiss, share: toMiss / uses }));
  const empty = tests.map((test) => ({ test, share: runs[test].emptyTwice / runs[test].fights }));
  signs.push(sign('curse-points', 'She has too few Curse Points', empty.some(({ share }) => share > 0.1), Math.min(...tests.map((t) => runs[t].fights)), { empty }));
  if (!extras) return signs;
  const cord = extras.get('cord-without');
  const goblins = runs['they-want-the-witch'];
  if (cord && goblins) {
    const compared = better(goblins, cord);
    signs.push(sign('cord', 'Knotted Cord needs a rewrite', compared.sign <= 0, Math.min(cord.fights, goblins.fights), { compared }));
  }
  const [none, captain, party] = ['smoke-none', 'smoke-captain', 'smoke-party'].map((name) => extras.get(name));
  if (none && captain && party) {
    const ways = { captain: better(captain, none), party: better(party, none) };
    signs.push(sign('smoke', 'Smoke Pot needs a rewrite', Object.values(ways).every(({ sign: s }) => s <= 0), Math.min(none.fights, captain.fights, party.fights), { ways }));
  }
  return signs;
}

/**
 * Everything D49 asks, from the runs that are finished.
 * @param {Map<string, object>} found what gather() gave for each run, by its name
 */
export function judge(found) {
  const runs = [...found.values()];
  const versions = [...new Set(runs.map(({ versions: v }) => JSON.stringify([v.simulator, v.rules && Object.entries(v.rules).filter(([name]) => !name.startsWith('map:')), v.tactics])))];
  if (versions.length > 1) throw new Error(`These runs used different versions or tactics, so they can't be compared: ${versions.join(' and ')}`);
  const tests = [...new Set(runs.filter(({ who }) => who).map(({ test }) => test))];
  const pick = (who, heal, test) => runs.find((r) => r.who === who && r.heal === heal && r.test === test);
  const seats = {};
  const signs = {};
  for (const heal of ['on', 'off']) for (const witch of ['careful', 'killer', 'controller', 'healer']) {
    const own = Object.fromEntries(tests.map((test) => [test, pick(witch, heal, test)]).filter(([, r]) => r));
    if (!Object.keys(own).length) continue;
    const name = `${witch}-${heal}`;
    seats[name] = seatVerdict((who, test) => pick(who === 'witch' ? witch : who, heal, test), tests);
    signs[name] = signsOf(own, name === 'careful-on' ? found : null);
  }
  const lines = Object.entries(seats).flatMap(([name, { verdict, ahead, behind }]) => [
    `${name}: ${verdict}. Better than all three in ${ahead} tests, worse than all three in ${behind}.`,
    ...signs[name].map(({ title, shown }) => `  ${title}: ${shown}.`),
  ]);
  return { seats, signs, lines };
}
