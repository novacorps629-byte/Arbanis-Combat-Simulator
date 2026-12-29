// The tactics of the Path of the Inked Debt, Allen's own Barbarian subclass: how many marks to spend
// on Blood, what to do with one more, whom to go after between turns, and when to call in every debt.

import { hitOf } from './react.js';
import { price, shareLost, worth, worthOn } from './score.js';

const D6 = 3.5;
/** How often an enemy hits somebody before the Barbarian's next turn. */
const HITS = 0.75;

/**
 * Blood: marks come back as fast as enemies hit, and those above the most are lost, so it spends what
 * it has. Nothing goes on a blow that is enough already, or much more than it takes, and from level 10
 * one mark stays for Goats or Iron on the same hit.
 */
function bleeds({ me, foes }, { target, expects = 0, amount = 1 }, ways) {
  const foe = foes.find(({ id }) => id === target);
  const needed = foe ? Math.ceil((foe.left - expects) / (D6 * amount)) : Infinity;
  if (needed <= 0) return null;
  const { marks, collects } = me.debts;
  const most = Math.min(ways.length, needed + 1, collects && marks > 1 ? marks - 1 : marks);
  return ways.find(({ id }) => id === `use:marks-${most}`) ?? ways[0];
}

/** Goats for whoever needs them most, or Iron: whichever keeps more of its side standing. */
function collects(scene, { target }, ways) {
  const { me, foes, friends } = scene;
  const foe = foes.find(({ id }) => id === target);
  const saves = (x, amount) => shareLost(amount, Math.max(1, x.left), x.max) * worth(x);
  const valued = ways.map((option) => {
    const [, who] = /^use:goats:(.+)$/.exec(option.id) ?? [];
    const friend = who && (who === me.id ? me : friends.find(({ id }) => id === who));
    if (friend) return { option, value: friend.down ? 0 : saves(friend, me.debts.level) };
    if (option.id === 'use:iron' && foe && !foe.down) return { option, value: HITS * saves(me, hitOf(foe) / 2) };
    return { option, value: 0 };
  });
  const best = valued.reduce((a, b) => (b.value > a.value ? b : a), { value: 0 });
  return best.option ?? null;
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
  if (['No Debt Outrun', 'Service'].includes(asked.feature)) return asked.recommended ? ways[0] : null;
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
  const near = standing.filter((x) => x.near <= Math.min(30, me.speed + 5));
  const blows = near.map((x) => worthOn(scene, does, x)).sort((a, b) => b - a).slice(0, me.debts.most);
  const value = blows.reduce((sum, blow) => sum + blow, 0) - price(scene, option.does ?? { limited: true, share: 1 });
  return value > 0 ? [{ first: !reached, value, option, why: 'to call in every debt' }] : [];
}
