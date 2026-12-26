// The illusion of Invoke Duplicity (Trickery Domain, trickery-domain.json): "You can cast spells as
// though you were in the illusion's space, but you must use your own senses."

import * as engine from '../../engine/dist/index.js';
import { around, context, follow } from './fight.js';

const zoneOf = (state, me) => state.encounter.zones.find(({ double, by }) => double && by === me.id);

/** The state with the caster where its illusion is, or null without one. */
export function fromDouble(state, me) {
  const zone = zoneOf(state, me);
  if (!zone || !me.position) return null;
  const there = { ...me, position: { ...zone.point }, altitude: zone.double.altitude };
  const combatants = state.encounter.combatants.map((x) => (x.id === me.id ? there : x));
  return follow({ ...state, encounter: { ...state.encounter, combatants, zones: state.encounter.zones.filter((x) => x !== zone) } }, state);
}

/**
 * Which of the options that a caster would have in its illusion's place are worth listing: spells
 * at someone it can't reach from where it is, and those whose area starts from the caster.
 */
export function onlyFromDouble(state, me, own, theirs) {
  const had = new Set(own.map(({ id }) => id));
  const { spells } = around(state).catalog;
  const sees = (id) => id === me.id || engine.canSee(state.encounter, context(state), me, state.encounter.combatants.find((x) => x.id === id));
  return theirs.filter(({ kind, action, id }) => {
    if (kind !== 'spell' || action.type !== 'cast') return false;
    const { mechanics: m, range } = spells[action.spell];
    if (!m || m.teleports || m.arrives || m.brings || m.summon) return false;
    if (range.startsWith('Self') ? !m.area || m.zone : had.has(id)) return false;
    return (action.targets ?? []).every(sees);
  }).map((option) => ({ ...option, id: `${option.id}:from-illusion`, label: `${option.label}, from the illusion`, action: { ...option.action, from_double: true } }));
}
