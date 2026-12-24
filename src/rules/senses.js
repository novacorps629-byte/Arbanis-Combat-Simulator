// Who can see whom, and who can take a Reaction, in a fight.

import * as engine from '../../engine/dist/index.js';
import { around, context, isDown, memberOf, viewOf } from './fight.js';
import { feetBetween, spaceOf } from './movement.js';

/**
 * Whether one creature can see another: past walls, smoke and darkness, not Blinded, and through
 * the Invisible condition only with Blindsight or Truesight (pages 177, 184 and 190).
 */
export function canSee(state, viewer, target) {
  const [from, to] = [viewer, target].map((id) => memberOf(state, id));
  if (!engine.seesSpace(state.encounter, context(state), from, to)) return false;
  const blinded = viewOf(state, viewer).conditions.includes('blinded');
  const invisible = viewOf(state, target).conditions.includes('invisible');
  if (!blinded && !invisible) return true;
  const senses = from.monster === null ? '' : around(state).catalog.monsters[from.monster].senses;
  const feet = feetBetween(state, spaceOf(state, viewer), spaceOf(state, target));
  const within = (sense) => feet <= Number(new RegExp(`${sense} (\\d+) ft`, 'i').exec(senses)?.[1] ?? -1);
  return within('Blindsight') || (!blinded && within('Truesight'));
}

/** Whether a creature could take a Reaction now: it has one left, and isn't Incapacitated or dead. */
export function canReact(state, id) {
  const c = memberOf(state, id);
  return !c.used.reaction && !isDown(state, c) && !viewOf(state, id).conditions.includes('incapacitated');
}
