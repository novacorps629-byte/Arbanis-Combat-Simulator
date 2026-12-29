// The tactics of the Oath of the Fallen Spire, Allen's own Paladin subclass: where to draw a
// Threshold, when to be the Last of the Guard, and whom to stand in for. The Guard's Blow is a free
// strike, so it does as the engine recommends.

import { distance } from '../core/grid.js';
import { failChance, price, saveOf, worth, worthOn } from './score.js';

/** Many enemies find a way around a line, or have something else to do than to walk over it. */
const WALKS = 0.5;
/** A line lasts longer than the one turn it is judged by. */
const LASTS = 1.4;
/** The additional Reaction, as a part of one strike in each of the turns to come. */
const RELIEF = 1;

const HELPLESS = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated'];

/** What its best strike does to someone, as a Reaction. */
const blowOn = (scene, x) => Math.max(0, ...scene.me.strikes.filter(({ melee }) => melee).map((s) =>
  worthOn(scene, { roll: 'attack', bonus: s.bonus, melee: true, damage: { dice: s.damage, flat: 0, types: s.types ?? [] } }, x)));

/** What a Threshold there is worth: the turns that enemies lose at it, and one strike at whoever faces it. */
function lineWorth(scene, { keeps, dc }) {
  const { profile } = scene;
  const care = 0.5 + 0.5 * profile.teamwork;
  let lost = 0;
  let blow = 0;
  for (const { id, struck, short } of keeps) {
    const x = scene.standing.find((y) => y.id === id);
    if (!x || x.conditions.some((y) => HELPLESS.includes(y))) continue;
    // A turn of what it does, for those who fail and stand where they reach nobody.
    if (short) lost += failChance(dc, saveOf(x, 'wis')) * x.power * care;
    if (struck) blow = Math.max(blow, blowOn(scene, x));
  }
  return WALKS * LASTS * (lost + blow);
}

/** How likely an enemy is to teleport away when it is pressed: one that has done so, and any spellcaster. */
const SLIPS = { hops: 0.6, spells: 0.25 };

/**
 * What a ring is worth for the enemies in it (Seal the Passage): when one can't slip away, everyone
 * beside it goes on striking it, and the paladin may strike it as it tries.
 */
function sealWorth(scene, { caught = [], dc }) {
  const { friends, standing, grid, profile, me } = scene;
  let kept = 0;
  let blow = 0;
  for (const id of caught) {
    const x = standing.find((y) => y.id === id);
    const slips = x?.hops ? SLIPS.hops : x?.spells ? SLIPS.spells : 0;
    if (!slips || x.conditions.some((y) => HELPLESS.includes(y))) continue;
    const beside = friends.filter((y) => y !== me && !y.down && y.space && distance(grid, x.space, y.space) <= 5);
    // Nobody does more to it than it has left.
    const harm = Math.min(x.left, blowOn(scene, x) * (x.near <= 5 ? 1 : 0) + beside.reduce((sum, y) => sum + y.power, 0) * (0.5 + 0.5 * profile.teamwork));
    kept += slips * failChance(dc, saveOf(x, 'wis')) * harm;
    if (x.near <= 5) blow = Math.max(blow, slips * blowOn(scene, x));
  }
  return LASTS * (kept + blow);
}

/** After moving and striking, because it can be moved only once in a turn. */
const LATER = 0.2;

/** A Threshold as a Bonus Action, or for nothing when it only moves, wherever it does more than the one that is there already. */
export function fallenSpireSteps(scene, { options }) {
  const { me, standing } = scene;
  const steps = [];
  const canMove = options.some(({ action, threshold }) => threshold && action.feature?.endsWith(':move-the-line'));
  for (const option of options) {
    const { feature } = option.action;
    const last = feature?.endsWith(':last-of-the-guard');
    const moves = feature?.endsWith(':move-the-line');
    if (option.action.type !== 'feature' || (!option.threshold && !last)) continue;
    const { threshold } = option;
    // A line that can go where it is needed isn't worth another use of Channel Divinity.
    if (feature.endsWith(':hold-the-threshold') && (canMove || threshold.fresh)) continue;
    // Worth as much as it does beyond what the one that is there does, and not for next to nothing.
    const whole = threshold ? lineWorth(scene, threshold) + sealWorth(scene, threshold) : 0;
    const gain = threshold ? whole - lineWorth(scene, { ...threshold, keeps: threshold.now }) : 0;
    const better = gain > 0.1 * whole;
    let value = better ? gain : 0;
    if (last) {
      // Worth it as soon as there is somebody to stand against.
      const near = standing.filter((x) => x.near <= 60 && !x.conditions.some((y) => HELPLESS.includes(y)));
      if (near.length > 1 || near.some((x) => x.power >= me.power)) value += RELIEF * Math.max(0, ...near.map((x) => blowOn(scene, x)));
    }
    if (value <= 0) continue;
    if (moves) value *= LATER;
    // One more line of the Last of the Guard costs nothing.
    if (!moves && !feature.endsWith(':every-door-is-yours')) value -= price(scene, { limited: true, share: last ? 1 : 0.4 });
    // It lasts ten minutes, so it comes before what helps in this turn, while there is somebody to keep off.
    const first = last && better;
    if (value > 0) steps.push({ ...(first ? { first } : {}), value, option, why: last ? 'to be everywhere at once' : 'to hold them off' });
  }
  return steps;
}

/**
 * Stand Between: for a friend who has something to lose. Whether the paladin is likely to shake it
 * off is what the engine recommends by.
 * @returns {object | null | undefined} the option, null for no, undefined for another question
 */
export function fallenSpireAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice' || asked.feature !== 'Stand Between') return undefined;
  const friend = scene.friends.find(({ id }) => id === asked.target);
  if (!friend || friend.down || friend.conditions.some((x) => HELPLESS.includes(x))) return null;
  // With an even chance or better it comes to nothing. Else only for whoever matters much more.
  const matters = worth(friend) * (0.5 + scene.profile.teamwork) > 1.5 * worth(scene.me);
  return asked.recommended !== false || matters ? ways[0] : null;
}
