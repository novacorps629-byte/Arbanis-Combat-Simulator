// Getting a weapon back after dropping it (SRD 5.2.1). What a creature holds isn't followed
// otherwise: any weapon it has is taken to be in hand when it is needed.
//
// Picking up a weapon, or drawing another one, is one of these:
//
//   - the one free interaction with an object on its own turn, as part of its move or action
//     (pages 12 and 14)
//   - for an attack of the Attack action, one weapon with each attack (page 177). A stat block's
//     Multiattack is another action, so a monster has only the free interaction
//
// `state.dropped` lists who has empty hands. From the start of its next turn a creature is in
// `state.regained` instead, with the weapons it has got back and whether its free interaction is
// left. That lasts until the turn after, so that it counts for Opportunity Attacks too.

import { around, memberOf, viewOf } from './fight.js';

export function dropWeapons(state, who) {
  forget(state, who);
  state.dropped = [...(state.dropped ?? []), who];
}

/** At the start of its turn. Without a move or an action (`acts`), it picks nothing up. */
export function reachForWeapons(state, who, acts) {
  const empty = state.dropped?.includes(who);
  if (state.regained?.[who]) forget(state, who);
  if (!empty || !acts) return;
  forget(state, who);
  state.regained = { ...state.regained, [who]: { weapons: [], free: true } };
}

function forget(state, who) {
  if (state.dropped) state.dropped = state.dropped.filter((id) => id !== who);
  if (state.regained) state.regained = Object.fromEntries(Object.entries(state.regained).filter(([id]) => id !== who));
}

/** Whether a creature has the weapon of an attack in hand, or can still take it up for the attack. */
export function holdsWeapon(state, who, action) {
  const empty = state.dropped?.includes(who);
  const regained = state.regained?.[who];
  if (!(empty || regained) || !isWeapon(state, who, action.attack)) return true;
  if (empty) return false;
  return regained.free || regained.weapons.includes(action.attack) || equips(state, who, action);
}

/** Remembers the weapon an attack was made with, and whether it took the free interaction. */
export function useWeapon(state, action) {
  const regained = action.type === 'attack' && state.regained?.[action.id];
  if (!regained || regained.weapons.includes(action.attack) || !isWeapon(state, action.id, action.attack)) return;
  const free = regained.free && equips(state, action.id, action);
  state.regained = { ...state.regained, [action.id]: { weapons: [...regained.weapons, action.attack], free } };
}

/** Whether the attack is part of the Attack action, which lets a creature equip a weapon with it. */
const equips = (state, who, { opportunity, granted, cleave, light_extra: light }) =>
  memberOf(state, who).monster === null && !opportunity && !granted && !cleave && !light;

/**
 * A stat block names a weapon it holds after one in the weapons table ("Ritual Sickle"), or calls
 * it a Blade (the Cultist Fanatic's Pact Blade). Claws and teeth are neither. The Gear entry can't
 * tell, because it leaves out equipment that is supernatural or highly specialized (page 255).
 */
function isWeapon(state, who, attack) {
  if (memberOf(state, who).monster === null) return viewOf(state, who).attacks.some(({ name, weapon }) => name === attack && weapon);
  const names = Object.values(around(state).catalog.weapons).map(({ name }) => name);
  return [...names, 'Blade'].some((name) => ` ${attack} `.includes(` ${name} `));
}
