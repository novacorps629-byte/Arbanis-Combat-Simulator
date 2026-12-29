// The tactics of the Warrior of the Blood Hawk, Allen's own Monk subclass: whether to take a hit that
// was meant for a friend, and when to come down on an enemy from afar. Its Answer in Kind and Talon
// Strike cost nothing, so it does as the engine recommends.

import { hitOf } from './react.js';
import { failChance, price, shareLost, worth, worthOn } from './score.js';

/** What the Advantage against whoever it took a hit from is worth, for each point of its own damage. */
const ANSWERS = 0.1;
/** A hit can be a light one or a Critical Hit, and what is left of it after the reduction differs a lot. */
const BLOWS = [0.5, 1, 1.5, 2];
/** What keeping up a spell is worth, as in price(). */
const HELD = 8;
/** The chance that a hit ends a creature's Concentration. */
const breaks = (x, damage) => (x.concentrating && damage > 0 ? failChance(Math.min(30, Math.max(10, Math.floor(damage / 2))), 2) : 0);

/**
 * Into the Wind: worth it when the friend loses more by the hit than the monk does by what is left
 * of it, with the spell that either of them keeps up. A friend who is hardly hurt can take a scratch, and a
 * monk near its end stays out of it. `expects` is what such a hit does: everyone sees which attack it is.
 */
function takesIt(scene, { target, aims = [], amount = 0, expects }) {
  const { me, foes, friends, profile } = scene;
  const friend = friends.find(({ id }) => id === target);
  const enemy = foes.find(({ id }) => id === aims[0]);
  if (!friend || friend.down || !enemy) return false;
  const damage = expects ?? hitOf(enemy);
  const care = 0.5 + 0.5 * profile.teamwork;
  const saved = (shareLost(damage, Math.max(1, friend.left), friend.max) * worth(friend) + HELD * breaks(friend, damage)) * care;
  const loses = (blow) => shareLost(Math.max(0, blow - amount), Math.max(1, me.left), me.max) * worth(me) + HELD * breaks(me, blow - amount);
  const lost = BLOWS.reduce((sum, share) => sum + loses(share * damage), 0) / BLOWS.length;
  return saved + ANSWERS * me.power > lost;
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function bloodHawkAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice' || asked.feature !== 'Into the Wind') return undefined;
  return takesIt(scene, asked) ? ways[0] : null;
}

/**
 * Step of the Wind for a Stoop: only for somebody it couldn't walk to, because a Flurry of Blows is
 * more strikes for the same Focus Point. The run and the strike after it are in monsters.js.
 */
export function bloodHawkSteps(scene, { options, acted }) {
  const { me, standing } = scene;
  const step = options.find(({ stoops }) => stoops);
  if (!step || acted || !me.rules?.includes('stoop') || me.moved > 0) return [];
  const { feet, attack } = step.stoops;
  if (standing.some(({ near }) => near <= me.speed + 5)) return [];
  const strike = me.strikes.find(({ name }) => name === attack);
  const prey = standing.filter(({ near }) => near >= feet + 5 && near <= 2 * me.speed + 5);
  if (!strike || !prey.length) return [];
  const does = { roll: 'attack', bonus: strike.bonus, melee: true, damage: { dice: strike.damage, flat: 0, types: strike.types ?? [] } };
  const best = Math.max(...prey.map((x) => worthOn(scene, does, x)));
  const value = best * (1 + me.attacksPerAction) - price(scene, { limited: true, share: 1 / Math.max(1, me.focus?.left) });
  return value > 0 ? [{ first: true, value, option: step, why: 'to come down on someone from afar' }] : [];
}
