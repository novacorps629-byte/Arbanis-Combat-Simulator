// The tactics of a boss (P34): which failed saves are worth a use of Legendary Resistance.
//
// It has only a few uses a day. Spent on every scratch, they are gone before the first Hold Monster
// comes. So it lets small damage through, and what hardly hinders it, and stops what would take its
// turns, end its spell or drop it.

import { heldWorth, shareLost, wanted, worth, worthOn } from './score.js';

/** The part of its worth for the rest of the fight that failing has to cost before it spends a use. */
const MATTERS = 0.15;
/** Its Concentration can break again on the next blow, so it has to be worth more. */
const KEEPS = 2;
/** The last use is for something worse. */
const LAST = 2;
/** When it has lost most of its Hit Points there may be no later, and unused uses are worth nothing. */
const HURT = 0.35;
const LATE = 0.4;
/** What takes it out of the fight: Banishment, and a sphere or a cage of force. */
const AWAY = ['gone', 'enclosed', 'caged'];
/** Its own priorities don't change what a failed save does to it. */
const EVEN = { priorities: { kill: 3, control: 3, heal: 3, protect: 3, survive: 3 }, focusFire: 0.5, target: [] };

/**
 * Whether to succeed instead on a save that has failed.
 * @param {object} scene from lookAt()
 * @param {{ feature?: string, amount?: number, stake?: object }} asked what the save is for, how many
 *   uses are left, and what failing it would do, as far as that is known
 */
export function worthResisting(scene, { feature, amount: left = 1, stake }) {
  const { me } = scene;
  const own = worth({ power: Math.max(me.power, 4) });
  const hurt = me.left <= HURT * me.max;
  // Some pay for it with their Hit Points (the Dying Elder Dragon).
  const pays = me.resistCost ? shareLost(me.resistCost, me.left, me.max) : 0;
  const least = pays + MATTERS * (hurt ? LATE : left <= 1 ? LAST : 1);
  // The last use isn't for a spell of its own, as long as something worse can still come.
  if (feature === 'Concentration') return me.concentrating !== null && (left > 1 || hurt) && heldWorth(scene) / own > KEEPS * least;
  // What isn't known could be anything.
  if (!stake) return true;
  const { damage, slays } = stake;
  if (slays) return true;
  const brings = (stake.conditions ?? []).map(({ condition }) => condition);
  // Alone, it loses the fight's best turns while the others heal and get ready, and may never come back.
  if (brings.some((x) => AWAY.includes(x))) return true;
  const safe = damage.types?.length > 0 && damage.types.every((type) => me.immunities?.includes(type));
  const does = { ...stake, roll: 'save', dc: 99, works: 1, damage: safe ? { ...damage, dice: 0, flat: 0 } : damage };
  const full = does.damage.dice + does.damage.flat;
  if (full >= me.left && !(stake.half && full / 2 >= me.left)) return true;
  // What a new save would end is on it already.
  const judge = { ...scene, profile: { ...scene.profile, ...EVEN } };
  const self = { ...me, friend: false, damage: me.max - me.left, save: 0, saves: undefined, conditions: me.conditions.filter((x) => x !== 'incapacitated' && !brings.includes(x)), power: Math.max(me.power, 4) };
  const cost = (dc) => worthOn(judge, { ...does, dc }, self) / wanted(judge, self);
  return (cost(99) - cost(-99)) / own > least;
}
