// The options of the Wizard's and Sorcerer's spells of levels 3 to 5 that need more than a target
// (Build Plan, P24). Page numbers are from the SRD 5.2.1.

import { distance } from '../core/grid.js';
import { effectOf } from './effects.js';
import { around, isDead, viewOf } from './fight.js';
import { spaceOf } from './movement.js';
import { isHiddenFrom } from './senses.js';

const nothing = { dice: 0, flat: 0, types: [] };
const feetTo = (state, one, two) => distance(around(state).map, spaceOf(state, one), spaceOf(state, two));

/** Enemies whose place is known, nearest first. */
const enemiesOf = (state, me) => state.encounter.combatants
  .filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !isHiddenFrom(state, me.id, x.id))
  .sort((a, b) => feetTo(state, me.id, a.id) - feetTo(state, me.id, b.id));

/**
 * The options of a spell that this file knows, like offerSpell in spell-options.js. Returns false
 * for any other spell.
 */
export function offerHigher(state, me, { spell, slot }, offer) {
  const m = spell.mechanics;
  if (m.forms) {
    // Fire Shield: a warm or a chill shield (page 132).
    for (const [word, modifiers] of Object.entries(m.forms)) {
      const does = { roll: 'none', damage: nothing, range: 0, level: slot, concentration: spell.concentration, lays: spell.name, modifiers };
      offer(undefined, { targets: [me.id], word }, { way: word, does });
    }
  } else return false;
  return true;
}

/** What the spells it keeps up let it do on later turns. */
export function addHigher(state, me, { add, canPay }) {
  const { encounter } = state;
  const { spells } = around(state).catalog;
  if (canPay.action && encounter.marks.some(({ on, modifier }) => on === me.id && modifier?.vapor)) {
    add({ id: 'spell:take-shape', kind: 'spell', cost: 'action', label: 'Take its own shape again', action: { type: 'take_shape', id: me.id } });
  }
  for (const { kind, by, label, kept } of encounter.marks) {
    if (kind !== 'kept' || by !== me.id) continue;
    const spell = Object.values(spells).find(({ name }) => name === label);
    const { again, attack } = spell.mechanics;
    // Vampiric Touch: "you can make the attack again on each of your turns as a Magic action" (page 171).
    if (again && attack && canPay[again.economy]) {
      const does = { ...effectOf(state, { type: 'cast', id: me.id, spell: spell.id, slot_level: kept.slot_level }), level: 0, above: 0, concentration: false, keeps: undefined };
      for (const x of enemiesOf(state, me)) {
        if (feetTo(state, me.id, x.id) > 5) continue;
        add({
          id: `spell:again:${spell.id}:${x.id}`, kind: 'spell', cost: again.economy, label: `${label} again at ${x.name}`, target: x.id, does,
          action: { type: 'again', id: me.id, spell: spell.id, target: x.id },
        });
      }
    }
  }
}
