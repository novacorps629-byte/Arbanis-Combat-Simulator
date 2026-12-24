// The tactics of the Cleric and the Paladin (SRD 5.2.1 pages 36 to 38 and 53 to 57): what they do
// before their attacks and spells, what their steed does for them, and whom an attack goes to
// when Sanctuary turns it away. What a use is worth on a target is in score.js.

import { distance } from '../core/grid.js';
import { dangerAt, getsThrough, harm, price, shareLost, worth, worthOn } from './score.js';

/** A Holy Nimbus lasts ten minutes, so it counts for the turns an enemy is likely to be near. */
const NIMBUS_TURNS = 2;

/** What each point of an Aura of Protection is worth, as a part of what someone will still do. */
const AURA = 0.02;

/** What a place gains from the Auras of Protection there: a friend's, or its own over its friends. */
export function auraWorth({ me, friends, grid, standing }, space) {
  if (!standing.length) return 0;
  const near = (x, at) => distance(grid, at, space) <= x.aura.feet;
  let sum = 0;
  for (const x of friends) {
    if (x === me || x.down || !x.space) continue;
    if (x.aura && near(x, x.space)) sum = Math.max(sum, AURA * x.aura.bonus * worth(me));
  }
  if (me.aura) {
    const covered = friends.filter((x) => x !== me && !x.down && x.space && near(me, x.space));
    for (const x of covered.slice(0, 3)) sum += 0.5 * AURA * me.aura.bonus * worth(x);
  }
  return sum;
}

/** Whether an attack should deal Radiant damage, with Sacred Weapon on the weapon (page 56). */
export const shinesBetter = (scene, does, x) => {
  const radiant = { ...does, damage: { ...does.damage, types: ['radiant'] } };
  return getsThrough(scene, radiant, x) > getsThrough(scene, does, x);
};

/**
 * What to do before anything else in a turn.
 * @param {object} turn as for martialSteps (martial.js), with `moves`: how much it can still move,
 *   `wants`: whether it can't get to anyone from here, and `unsafe`: whether every way provokes
 * @returns {{ first?: boolean, value: number, option: object, why: string }[]}
 */
export function holySteps(scene, { options, wants, unsafe }) {
  const { me, standing } = scene;
  const steps = [];
  if (!standing.length) return steps;

  // Freedom of Movement: 5 feet of movement, and it is out of any hold.
  const slip = options.find(({ action }) => action.slip);
  if (slip) steps.push({ first: true, value: 0.1 * worth(me) + 0.2, option: slip, why: 'to get free' });

  // Holy Nimbus: every enemy that starts its turn in the aura is burnt.
  const nimbus = options.filter(({ action }) => action.feature?.endsWith(':holy-nimbus'));
  if (nimbus.length && me.aura) {
    const near = standing.filter((x) => distance(scene.grid, me.space, x.space) <= me.aura.feet);
        const burns = near.reduce((sum, x) => {
      const dulls = getsThrough(scene, { damage: { types: ['radiant'] } }, x);
      return sum + shareLost(me.aura.burns * NIMBUS_TURNS * dulls, x.left, x.max) * worth(x);
    }, 0) * (scene.profile.priorities.kill / 3);
    const cost = price(scene, { limited: true });
    if (burns > cost) steps.push({ first: true, value: burns - cost, option: nimbus[0], why: 'to burn whoever stays near' });
  }

  // The steed has an action of its own: Disengage to get away, Dash to get there, and else Dodge.
  const steed = (does) => options.find(({ action }) => action.type === 'steed' && action.does === does);
  if (wants && steed('dash')) steps.push({ first: true, value: 0.05 * worth(me) + 0.2, option: steed('dash'), why: 'to ride there' });
  else if (unsafe && steed('disengage')) steps.push({ first: true, value: 0.3, option: steed('disengage'), why: 'to ride away safely' });
  else if (!wants && steed('dodge')) steps.push({ value: 0.06 + 0.02 * harm(scene, dangerAt(scene, me, me.space)), option: steed('dodge'), why: 'its steed has nothing better to do' });
  return steps;
}

/**
 * Whom to attack instead of someone in Sanctuary: whoever is worth the most (page 158).
 * @returns {object | null | undefined} the option, null for nobody, undefined for another question
 */
export function holyAnswer(scene, ways) {
  if (scene.view.asked?.kind !== 'new_target') return undefined;
  const best = Math.max(0, ...scene.me.strikes.map(({ damage }) => damage));
  const does = { roll: 'attack', bonus: 5, damage: { dice: best, flat: 0, types: [] } };
  let found = null;
  for (const option of ways) {
    const x = [...scene.foes, ...scene.friends].find(({ id }) => option.id === `use:${id}`);
    // A friend is never the new target.
    const value = x && !x.friend ? worthOn(scene, does, x) + 0.01 : 0;
    if (value > 0 && !(found?.value >= value)) found = { option, value };
  }
  return found?.option ?? null;
}
