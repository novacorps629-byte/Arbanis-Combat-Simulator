// Adds up the tallies of many fights. Everything is a sum of whole numbers, so the order the
// fights were played in doesn't matter, and averages are only worked out when they are shown.

const emptyTotals = () => ({ fights: 0, won: 0, lost: 0, draws: 0, fled: 0, rounds: 0, creatures: {}, abilities: {}, missed: {}, turnsLost: {}, turnsHeld: {} });

/** @param {object} side the name of the side whose results these are */
export function createTotals(side) {
  return { side, ...emptyTotals() };
}

const bump = (table, name, amount = 1) => {
  table[name] = (table[name] ?? 0) + amount;
};

/** Adds one fight's tally (tally.js), or one day's. */
export function addTally(totals, tally) {
  totals.fights++;
  totals.rounds += tally.rounds;
  if (tally.winner === totals.side) totals.won++;
  else if (tally.winner === null) totals.draws++;
  else totals.lost++;
  if (tally.reason === 'fled') totals.fled++;

  for (const [id, c] of Object.entries(tally.creatures)) {
    const sum = totals.creatures[id] ??= {
      name: c.name, side: c.side, ...(c.owner ? { owner: c.owner } : {}),
      fights: 0, hp: 0, max: 0, dropped: 0, died: 0, turns: 0, lost: 0, held: 0, empty: 0, emptyTwice: 0,
      taken: 0, friendlyFire: 0, restored: 0, damage: {}, healing: {}, spent: {}, ranOut: {}, left: {},
    };
    sum.fights++;
    sum.dropped += c.dropped > 0 ? 1 : 0;
    sum.emptyTwice += c.emptyInARow > 1 ? 1 : 0;
    for (const key of ['hp', 'max', 'died', 'turns', 'lost', 'held', 'empty', 'taken', 'friendlyFire', 'restored']) sum[key] += c[key];
    for (const key of ['damage', 'healing', 'spent', 'left']) for (const [name, amount] of Object.entries(c[key])) bump(sum[key], name, amount);
  }
  // The first time something ran out in a fight counts, not again after a rest gave some back.
  const seen = new Set();
  for (const { who, what, round } of tally.ranOut ?? []) {
    if (seen.has(`${who}/${what}`)) continue;
    seen.add(`${who}/${what}`);
    const entry = totals.creatures[who].ranOut[what] ??= { times: 0, rounds: 0 };
    entry.times++;
    entry.rounds += round;
  }
  for (const { who, ability, name, kind, changed, did = {} } of tally.uses) {
    const entry = totals.abilities[`${who}/${ability}`] ??= { who, ability, name, kind, uses: 0, changed: 0, measured: 0, did: {} };
    entry.uses++;
    if (changed !== null) entry.measured++;
    if (changed) entry.changed++;
    for (const [what, amount] of Object.entries(did)) bump(entry.did, what, amount);
  }
  // What costs a creature its turn or its attack is somebody's doing: theirs, by ability.
  for (const [list, table] of [['missed', totals.missed], ['lost', totals.turnsLost], ['held', totals.turnsHeld]]) {
    for (const { who, by, cause } of tally[list] ?? []) {
      if (tally.creatures[by]?.side !== tally.creatures[who]?.side) bump(table, `${by}/${cause}`);
    }
  }
  return totals;
}

/** The sums that belong to one creature in a table such as `missed`, by ability. */
export const ownedBy = (table, who) =>
  Object.fromEntries(Object.entries(table).filter(([key]) => key.startsWith(`${who}/`)).map(([key, n]) => [key.slice(who.length + 1), n]));

export const sumOf = (table) => Object.values(table).reduce((sum, n) => sum + n, 0);

/** The 95 percent limits of a share, by Wilson's method, which also holds near 0 and 1. */
export function limitsOf(count, all) {
  if (!all) return { low: 0, high: 1 };
  const z = 1.96;
  const p = count / all;
  const middle = (p + (z * z) / (2 * all)) / (1 + (z * z) / all);
  const half = (z / (1 + (z * z) / all)) * Math.sqrt((p * (1 - p)) / all + (z * z) / (4 * all * all));
  return { low: middle - half, high: middle + half };
}

/** How far the limits are from the share itself, on the wider side. */
export function marginOf(count, all) {
  const { low, high } = limitsOf(count, all);
  return all ? Math.max(count / all - low, high - count / all) : 1;
}
