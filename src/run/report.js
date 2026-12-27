// Turns totals into sentences and tables. The first sentence of everything is short enough to be
// read aloud: no symbols, and rounded numbers.

import { listing, slug } from './names.js';
import { BREWS, RESTING } from './tally.js';
import { marginOf, ownedBy, sumOf } from './totals.js';

/** Below this many cases, an answer says that it can't be relied on. */
export const FEW = 30;

export const count = (n, one, many = `${one}s`) => `${thousands(n)} ${n === 1 ? one : many}`;
export const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
/** 57.6 becomes "58 percent", and a share that isn't quite nothing or everything says so. */
export function percent(part, all) {
  if (!all) return 'none';
  const share = (100 * part) / all;
  if (part > 0 && share < 1) return 'less than 1 percent';
  if (part < all && share > 99) return 'more than 99 percent';
  return `${Math.round(share)} percent`;
}
/** An average, with one decimal when it is small. */
export const average = (sum, all) => {
  if (!all) return '0';
  const value = sum / all;
  return value >= 100 ? thousands(Math.round(value)) : String(Number(value.toFixed(1)));
};
export const points = (share) => Math.max(1, Math.round(100 * share));
export const possessive = (name) => (name.endsWith('s') ? `${name}'` : `${name}'s`);
export const fewWarning = (cases, what = 'case') => (cases < FEW ? `That is only ${count(cases, what)}, too few to rely on.` : null);

/** The changes of a plan, as the end of a sentence: ", with Halvard's tactics set to ...". */
export const changesOf = ({ changes }) => (changes.length ? `, ${listing(changes.map(({ say }) => say))}` : '');

const sideName = (side) => (side === 'party' ? 'The party' : `The side called ${side}`);
export const mine = (totals) => Object.entries(totals.creatures).filter(([, c]) => c.side === totals.side);
/** Our side without familiars, for Hit Points left and who fell (D49). */
export const members = (totals) => mine(totals).filter(([, c]) => !c.owner);
export const foes = (totals) => Object.entries(totals.creatures).filter(([, c]) => c.side !== totals.side && c.side !== null);
const add = (entries, key) => entries.reduce((sum, [, c]) => sum + (typeof c[key] === 'object' ? sumOf(c[key]) : c[key]), 0);

/** The one line that every run starts with. */
export function headline(summary) {
  const { plan, totals, fights, kind } = summary;
  const who = sideName(totals.side);
  const changes = changesOf(plan);
  const few = fewWarning(fights, kind === 'day' ? 'day' : 'fight');
  if (fights === 1) {
    const how = totals.won ? `${who} won` : totals.draws ? 'Nobody won' : `${who} lost`;
    return `${kind === 'day' ? (totals.won ? `${who} got through ${plan.name}` : `${who} didn't get through ${plan.name}`) : `${how} ${plan.name} after ${count(totals.rounds, 'round')}`}${changes}.`;
  }
  const share = percent(totals.won, fights);
  const margin = points(marginOf(totals.won, fights));
  const text = kind === 'day'
    ? `${who} got through the whole of ${plan.name} in ${share} of ${thousands(fights)} tries, give or take ${margin}${changes}.`
    : `${who} won ${share} of ${thousands(fights)} fights of ${plan.name}, give or take ${margin}${changes}.`;
  return few ? `${text} ${few}` : text;
}

const TACTICS = {
  fast: 'the fast tactics, which don\'t look ahead',
  full: 'the full tactics, which look ahead',
};
/** Which tactics were used, and why: the command said so, or the number of fights did (D9). */
export function tacticsLine({ tactics: { used, asked, upTo } }) {
  const why = asked ? ' The command asked for them.' : upTo === undefined ? '' : ` Runs of up to ${thousands(upTo)} look ahead, unless the command says otherwise.`;
  return `Tactics: ${TACTICS[used]}.${why}`;
}
export const rulesLine = ({ simulator, rules }) =>
  `Simulator ${simulator}. Rules versions: ${Object.entries(rules).map(([name, version]) => `${name} ${version ?? 'without a version'}`).join(', ')}.`;

/** The details under the headline of a run. */
export function details(summary, name) {
  const { totals, plan, seed, kind, parts } = summary;
  const n = totals.fights;
  const each = kind === 'day' ? 'day' : 'fight';
  const lines = [];
  const party = mine(totals);
  const enemies = foes(totals);
  if (totals.draws) lines.push(`Draws: ${totals.draws}.`);
  if (parts) {
    lines.push('Fight by fight:');
    for (const part of parts) {
      if (!part.totals) continue;
      const { fights, won } = part.totals;
      lines.push(`  ${part.name}: reached ${thousands(fights)} times${fights ? `, won ${percent(won, fights)} of them` : ''}.`);
    }
  }
  lines.push(`Rounds: ${average(totals.rounds, n)} for each ${each}.`);
  lines.push(`Party: ${average(add(members(totals), 'hp'), n)} of ${average(add(members(totals), 'max'), n)} Hit Points left at the end${mine(totals).some(([, c]) => c.owner) ? ', not counting familiars' : ''}.`);
  for (const [, c] of party) {
    lines.push(`  ${c.name}: ${average(c.hp, c.fights)} of ${average(c.max, c.fights)} left, fell in ${percent(c.dropped, c.fights)}, died in ${percent(c.died, c.fights)}, ${average(sumOf(c.damage), n)} damage dealt, ${average(healedBy(c), n)} healed.`);
  }
  const turns = add(enemies, 'turns');
  lines.push(`Enemy turns lost: ${percent(lostBySide(totals), turns)} of ${average(turns, n)} for each ${each}.`);
  lines.push(tacticsLine(summary), `Seed ${seed}. ${rulesLine(summary)}`);
  if (plan.changes.length) lines.push(`Changes: ${plan.changes.map(({ change }) => change).join(', ')}. The saved ${each} is as it was.`);
  lines.push(`Saved as ${name}. Ask more with: sim ask ${name}`);
  return lines;
}

/** Enemy turns that this side's abilities cost. */
export const lostBySide = (totals) =>
  Object.entries(totals.turnsLost).filter(([key]) => totals.creatures[key.split('/')[0]]?.side === totals.side).reduce((sum, [, n]) => sum + n, 0);

/** What someone healed, without what a rest gave. */
export const healedBy = (c) => Object.entries(c.healing).filter(([cause]) => !RESTING.includes(cause)).reduce((sum, [, n]) => sum + n, 0);

/** Healing on our side, split as the playtest sheet asks. */
export function healingOf(totals) {
  const split = { brews: 0, others: 0, resting: 0, causes: {} };
  for (const [, c] of mine(totals)) {
    for (const [cause, amount] of Object.entries(c.healing)) {
      split.causes[cause] = (split.causes[cause] ?? 0) + amount;
      split[BREWS.includes(slug(cause)) ? 'brews' : RESTING.includes(cause) ? 'resting' : 'others'] += amount;
    }
  }
  return split;
}

/** Which creatures belong to someone, such as a familiar to its witch. */
export const pets = (totals, id) => Object.entries(totals.creatures).filter(([, c]) => c.owner === id);
/** Damage by each member of our side, familiars with their owners, most first. */
export function damageRanking(totals) {
  return mine(totals)
    .filter(([, c]) => !c.owner)
    .map(([id, c]) => {
      const own = sumOf(c.damage);
      const others = pets(totals, id).map(([, pet]) => ({ name: pet.name, damage: sumOf(pet.damage) }));
      return { id, name: c.name, damage: own + others.reduce((sum, x) => sum + x.damage, 0), own, others, by: c.damage };
    })
    .sort((a, b) => b.damage - a.damage);
}
export { ownedBy, sumOf };
