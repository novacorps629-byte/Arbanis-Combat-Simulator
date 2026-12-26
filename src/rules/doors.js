// Opening doors during a fight.
//
// "You can interact with one object or feature of the environment for free, during either your move
// or action. For example, you could open a door during your move as you stride toward a foe" (SRD
// 5.2.1 page 13). A second one in the same turn takes the Utilize action. Drawing or stowing a weapon
// is that same free interaction, so hands.js is asked whether it is still there.
//
// A closed door opens for whoever stands beside it, with nothing in between. A locked one doesn't
// open at all. Who has the body and the wits for it is the setting "doors.who", because the SRD
// doesn't say. `state.map.doors` holds the doors that are no longer as the map has them.

import { besideDoor, doorName, doorState } from '../core/doors.js';
import { around, blockOf, engineCheck, memberOf, viewOf } from './fight.js';
import { freeHand, useFreeHand } from './hands.js';
import { spaceOf } from './movement.js';
import { kindOf } from './effects.js';

/** Beasts with hands. */
const APES = /\b(ape|baboon)\b/i;

const mapOf = (state) => around(state).content.maps.get(state.map.id);

/** Whether a creature could open a door at all, wherever it stands. */
export function opensDoors(state, id) {
  const c = memberOf(state, id);
  // Mist can't handle objects (Gaseous Form, page 135), nor can someone on the Ethereal Plane.
  if (c.ethereal || state.encounter.marks.some(({ on, modifier }) => on === id && modifier?.vapor)) return false;
  if (state.settings['doors.who'] === 'anyone') return true;
  const kind = kindOf(state, id);
  const def = blockOf(state, c);
  if (kind.startsWith('beast')) return APES.test(def?.name ?? '');
  // A character in its own form.
  if (!def) return true;
  if (kind.includes('ooze') || kind.includes('swarm') || /^swarm\b/i.test(def.name)) return false;
  if (def.abilities.int >= 5) return true;
  // Zombies, golems and animated armor have hands and do as they are told.
  return /undead|construct/.test(kind) && def.actions.some(({ name }) => name === 'Slam' || name === 'Bladed Arm');
}

/** The numbers of the doors that are closed and not locked, for the tactics. */
export const hasShutDoors = (state) => (mapOf(state).doors ?? []).some((door, i) => doorState(door, state.map.doors[i]) === 'closed');

/** Why a creature can't open this door now, or null. Without `free` it takes the Utilize action. */
export function openRefusal(state, me, { door: number, free }) {
  const door = mapOf(state).doors?.[number];
  if (!door) return `There is no door number ${number}.`;
  const now = doorState(door, state.map.doors[number]);
  if (now === 'open') return 'That door is open already.';
  if (now === 'locked') return 'That door is locked.';
  if (!me.position || viewOf(state, me.id).conditions.includes('incapacitated')) return `${me.name} can't do anything now.`;
  if (!opensDoors(state, me.id)) return `${me.name} can't open doors.`;
  if (state.encounter.effects.some(({ target, place }) => target === me.id && place === 'inside')) return `${me.name} can't get at the door.`;
  if (!besideDoor(around(state).map, door, spaceOf(state, me.id))) return `${me.name} isn't beside that door.`;
  if (free) return freeHand(state, me.id) ? null : `${me.name} has used its free interaction this turn.`;
  return engineCheck(state, { type: 'utilize', id: me.id })[0] ?? null;
}

/** The doors a creature can open from where it stands. */
export function addDoors(state, me, { add, canPay }) {
  const { doors = [] } = mapOf(state);
  if (!doors.length || !me.position) return;
  const free = freeHand(state, me.id);
  if (!free && !canPay.utilize) return;
  doors.forEach((door, number) => {
    if (doorState(door, state.map.doors[number]) !== 'closed') return;
    const { size } = mapOf(state);
    add({
      id: `open:door-${number + 1}`,
      kind: 'door',
      cost: free ? 'free' : 'action',
      label: `Open the door ${doorName(door, size)}${free ? '' : ' (Utilize action)'}`,
      door: number,
      action: { type: 'open', id: me.id, door: number, ...(free ? { free: true } : {}) },
    });
  });
}

/** Opens a door. `redraw` puts the changed map in the state's place (fight.js). */
export function openDoor(work, { id, door: number, free }, redraw) {
  const { state } = work;
  if (free) useFreeHand(state, id);
  else work.act({ type: 'utilize', id });
  state.map = { ...state.map, doors: { ...state.map.doors, [number]: 'open' } };
  redraw(state);
  work.events.push({ type: 'door', who: id, door: number, state: 'open', where: doorName(mapOf(state).doors[number], mapOf(state).size) });
}
