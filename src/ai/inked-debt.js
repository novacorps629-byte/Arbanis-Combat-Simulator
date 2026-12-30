// The tactics of the Path of the Inked Debt, Allen's own Barbarian subclass: how many marks to spend
// on Blood, what to do with one more, whom to go after between turns, and when to call in every debt.

import { distance, parseSquare } from '../core/grid.js';
import { hitOf } from './react.js';
import { failChance, price, saveOf, shareLost, worth, worthOn } from './score.js';

const D6 = 3.5;
/** How often an enemy hits somebody before the Barbarian's next turn. */
const HITS = 0.75;
/** How often an enemy that was sent away from somebody leaves them alone on its next turn. */
const SENT = 0.4;
/** What the Reaction could still be needed for. */
const REACTION = 0.4;

/**
 * Blood: marks come back as fast as enemies hit, and those above the most are lost, so it spends what
 * it has. Nothing goes on a blow that is enough already, or much more than it takes, and from level 10
 * one mark stays for Goats or Iron on the same hit. With all the marks it can have, it goes by the most
 * that the enemy could have left, because the next mark would be lost.
 */
function bleeds({ me, foes }, { target, expects = 0, amount = 1 }, ways) {
  const foe = foes.find(({ id }) => id === target);
  const { marks, most: full, collects } = me.debts;
  // Bloodied at half: it has at most twice what it had lost by then.
  const could = foe && foe.bloodiedAt !== null ? 2 * foe.bloodiedAt - foe.damage : Infinity;
  const needed = foe ? Math.ceil(((marks >= full ? Math.max(foe.left, could) : foe.left) - expects) / (D6 * amount)) : Infinity;
  if (needed <= 0) return null;
  const most = Math.min(ways.length, needed + 1, collects && marks > 1 ? marks - 1 : marks);
  return ways.find(({ id }) => id === `use:marks-${most}`) ?? ways[0];
}

/**
 * Goats for whoever needs them most, Iron, or Service when the enemy stands beside a friend whom its next
 * hits would hurt badly: whichever keeps more of its side standing.
 */
function collects(scene, { target }, ways) {
  const { me, foes, friends } = scene;
  const foe = foes.find(({ id }) => id === target);
  const saves = (x, amount) => shareLost(amount, Math.max(1, x.left), x.max) * worth(x);
  const valued = ways.map((option) => {
    const [, who] = /^use:goats:(.+)$/.exec(option.id) ?? [];
    const friend = who && (who === me.id ? me : friends.find(({ id }) => id === who));
    if (friend) return { option, value: friend.down ? 0 : saves(friend, me.debts.level) };
    if (option.id === 'use:iron' && foe && !foe.down) return { option, value: HITS * saves(me, hitOf(foe) / 2) };
    if (option.id === 'use:service' && foe && !foe.down && foe.space) {
      const beside = friends.filter((x) => x !== me && !x.down && x.space && distance(scene.grid, x.space, foe.space) <= 5);
      const moves = failChance(me.debts.dc, saveOf(foe, 'wis'));
      return { option, value: moves * SENT * Math.max(0, ...beside.map((x) => saves(x, 2 * hitOf(foe)))) };
    }
    return { option, value: 0 };
  });
  const best = valued.reduce((a, b) => (b.value > a.value ? b : a), { value: 0 });
  return best.option ?? null;
}

/**
 * How likely it still gets at an enemy this far away on its next turn. Whoever `shoots` stays away from it,
 * and the others come closer by themselves.
 */
const catches = (feet, speed, shoots) => (feet <= 5 ? 1 : feet > 2 * speed ? 0 : feet > speed + 5 ? 0.15 : shoots && feet > speed / 2 ? 0.5 : 0.9);

/** No Debt Outrun: whether the place it would get to makes its next turn better by more than a mark is worth. */
function chases(scene, way) {
  const { me, friends, grid, standing } = scene;
  // It has done harm, and stands beside nobody.
  const shoots = (x) => x.dealt > 0 && !friends.some((y) => !y.down && y.space && distance(grid, y.space, x.space) <= 5);
  const strike = me.strikes.filter(({ melee }) => melee).sort((a, b) => b.damage - a.damage)[0];
  if (!strike || !me.space) return false;
  const does = { roll: 'attack', bonus: strike.bonus, melee: true, damage: { dice: strike.damage, flat: 0, types: strike.types ?? [] } };
  const from = (space) => Math.max(0, ...standing.map((x) => catches(distance(grid, space, x.space), me.speed, shoots(x)) * worthOn(scene, does, x, { attacks: me.attacksPerAction })));
  const mark = Math.max(0, ...standing.map((x) => worthOn(scene, { roll: 'none', damage: { dice: D6, flat: 0, types: strike.types ?? [] } }, x)));
  return from({ ...me.space, position: parseSquare(way.to) }) - from(me.space) > mark + REACTION;
}

/**
 * What to answer to a question about the subclass. Whom to name a price, and whom to strike next in a
 * Reckoning, is as the engine recommends.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function inkedDebtAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice' || !scene.me.debts) return undefined;
  if (asked.feature === 'Blood') return bleeds(scene, asked, ways);
  if (asked.feature === 'Goats, Iron and Service') return collects(scene, asked, ways);
  // Where to go, or where to send an enemy: the best places come first.
  if (asked.feature === 'Service') return asked.recommended ? ways[0] : null;
  if (asked.feature === 'No Debt Outrun') return asked.recommended || chases(scene, ways[0]) ? ways[0] : null;
  return undefined;
}

/** The Reckoning: a Bonus Action for an attack on each enemy it can get to, best with several of them. */
export function inkedDebtSteps(scene, { options, reached }) {
  const { me, standing } = scene;
  const option = options.find(({ id }) => id.endsWith(':the-reckoning'));
  if (!option || !me.debts) return [];
  const strike = me.strikes.filter(({ melee, ability }) => melee && ability === 'str').sort((a, b) => b.damage - a.damage)[0];
  if (!strike) return [];
  const does = { roll: 'attack', bonus: strike.bonus, melee: true, damage: { dice: strike.damage, flat: 0, types: strike.types ?? [] } };
  // It walks to them, so whoever flies too high for its weapon doesn't count.
  const near = standing.filter((x) => x.near <= Math.min(30, me.speed + 5) && Math.abs((x.space.altitude ?? 0) - (me.space.altitude ?? 0)) <= (strike.reach ?? 5));
  const blows = near.map((x) => worthOn(scene, does, x)).sort((a, b) => b - a).slice(0, me.debts.most);
  const value = blows.reduce((sum, blow) => sum + blow, 0) - price(scene, option.does ?? { limited: true, share: 1 });
  return value > 0 ? [{ first: !reached, value, option, why: 'to call in every debt' }] : [];
}
