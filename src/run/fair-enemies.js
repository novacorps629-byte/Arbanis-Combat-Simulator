// The enemies of the fairer subclass tests (balance-fair.js; Allen, 30 December 2026). Forty groups for each level are
// drawn by chance from the SRD's monsters, before any of the characters under test has met them. Only their number is
// then fitted, so that two standard parties win about half of their fights.

import { randomFrom } from './fair-dice.js';
import { rating } from './balance.js';

export const LEVELS = [3, 5, 11, 17];
export const KINDS = ['boss', 'group', 'crowd', 'mixed'];
export const PER_KIND = 10;
/** Challenge Ratings by part: who leads, who comes in small groups, and who comes in numbers. */
const RATINGS = {
  3: { lead: [4, 8], group: [1, 3], many: [0.125, 0.5] },
  5: { lead: [7, 12], group: [2, 5], many: [0.5, 2] },
  11: { lead: [12, 18], group: [6, 9], many: [3, 5] },
  17: { lead: [16, 24], group: [9, 14], many: [5, 8] },
};
/** The fewest and the most of the kind whose number is fitted. */
export const NUMBERS = { boss: [0, 10], group: [2, 6], crowd: [7, 20], mixed: [1, 10] };
const MAPS = ['open-field-20x12', 'light-woodland-16x12', 'stone-yard-16x12'];

/** SRD monsters that can fight on land and whose abilities all work, without trolls (Allen, 30 December 2026). */
export function pool({ catalog, coverage }) {
  const known = new Set(Object.entries(coverage.monsters).filter(([, { mark }]) => !['works', 'simplified', 'no combat use'].includes(mark)).map(([key]) => key.split(':')[0]));
  return Object.values(catalog.monsters).filter(({ id, source, speed, actions }) => source !== 'arbanis' && !known.has(id) && !/troll/.test(id)
    && ((speed.walk ?? 0) >= 20 || speed.fly) && actions.length).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The nth try at one of the forty places: who comes, without how many. No two places start with the same creature. */
export function candidate(content, level, kind, place, attempt) {
  const all = pool(content);
  const within = (part) => all.filter((monster) => rating(monster) >= RATINGS[level][part][0] && rating(monster) <= RATINGS[level][part][1]).map(({ id }) => id);
  const main = randomFrom(`${level}-${kind}`).shuffled(within({ boss: 'lead', group: 'group', crowd: 'many', mixed: 'group' }[kind]));
  const first = main[(place + attempt * PER_KIND) % main.length];
  const { pick } = randomFrom(`${level}-${kind}-${place}-${attempt}`);
  const map = pick(MAPS);
  const other = (part, ...not) => pick(within(part).filter((id) => !not.includes(id)));
  if (kind === 'boss') return { map, fixed: { [first]: 1 }, many: other('many', first) };
  if (kind === 'mixed') {
    const second = other('group', first);
    return { map, fixed: { [first]: 1, [second]: 1 }, many: other('many', first, second) };
  }
  return { map, fixed: {}, many: first };
}

export const enemiesOf = ({ fixed, many }, count) => ({ ...fixed, ...(count ? { [many]: (fixed[many] ?? 0) + count } : {}) });

const LOOK = 12;
const SURE = 40;
const FAIR = [0.35, 0.65];
const TRIES = 12;
/**
 * Fits one place. `play(enemies, map, from, to)` gives how many of those fights standard parties won, or null when
 * the enemies can't be placed.
 */
export function fit(content, level, kind, place, play, first = 0) {
  const tried = [];
  for (let attempt = first; attempt < first + TRIES; attempt++) {
    const who = candidate(content, level, kind, place, attempt);
    let [low, high] = NUMBERS[kind];
    while (low <= high) {
      const count = Math.floor((low + high) / 2);
      const enemies = enemiesOf(who, count);
      let won = play(enemies, who.map, 1, LOOK);
      if (won === null) {
        high = count - 1;
        continue;
      }
      let fights = LOOK;
      if (won >= 3 && won <= LOOK - 3) {
        won += play(enemies, who.map, LOOK + 1, SURE);
        fights = SURE;
      }
      const share = won / fights;
      tried.push({ enemies, map: who.map, won, fights });
      if (fights === SURE && share >= FAIR[0] && share <= FAIR[1]) return { id: `${level}-${kind}-${place + 1}`, level, kind, map: who.map, enemies, won, fights, tried };
      if (share > 0.5) low = count + 1;
      else high = count - 1;
    }
  }
  return { id: `${level}-${kind}-${place + 1}`, level, kind, tried };
}
