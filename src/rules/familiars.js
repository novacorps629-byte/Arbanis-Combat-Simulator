// A witch's familiar, such as Crann: a creature of its own on the map, there before the fight
// starts. The class feature that gives it has the economy "before_fight" and says what it is; its
// numbers come from the witch's level and Wisdom.
//
// It acts on its own turn, right after hers (D22), unless the setting "familiar.initiative" gives
// it an Initiative of its own. At 0 Hit Points it is out of the fight, like any other creature.
//
// Whoever has the Find Familiar spell can start a fight with one too, when the setup says which form
// it has. It was cast as a Ritual on an earlier day, so it takes no spell slot. It rolls its own
// Initiative and can't attack (page 130). So can a Druid of level 2 or higher, with Wild Companion.

import * as engine from '../../engine/dist/index.js';
import { parseSquare } from '../core/grid.js';
import { around, context, memberOf } from './fight.js';

/**
 * Brings the familiar of everyone who has one.
 * @param {{ id: string, familiar?: { form?: string, type?: string, at?: string, profile?: string } }[]} keepers the characters,
 *   with what the setup says about the familiar of each. Without a square it starts beside them,
 *   and without a profile it has the one with its own name, such as "crann", if there is one
 * @param {(action: object) => void} act runs an action that rolls nothing
 */
export function bringFamiliars(state, keepers, act) {
  const { catalog, content } = around(state);
  const turn = state.settings['familiar.initiative'] === 'own' ? 'own' : 'after_caster';
  for (const { id, familiar = {} } of keepers) {
    const { build, state: now } = state.characters[id];
    if (familiar.form !== undefined) {
      callFamiliar(state, id, familiar, act);
      continue;
    }
    for (const { key, economy, summon } of engine.computePlaySheet(build, now, catalog).actions) {
      if (economy !== 'before_fight' || !summon) continue;
      const [{ id: form, summon: template }] = summon.spec.forms;
      act({ type: 'feature', id, feature: key, summon: { forms: [form], turn } });
      const { id: who } = state.encounter.combatants.at(-1);
      act({ type: 'place', id: who, ...(familiar.at ? parseSquare(familiar.at) : beside(state, id)) });
      const profile = familiar.profile ?? (content.profiles?.has(template) ? template : undefined);
      if (profile !== undefined) state.profiles[who] = profile;
    }
  }
}

/** The familiar of someone who knows Find Familiar. */
function callFamiliar(state, id, { form, at, type = 'fey', profile }, act) {
  const { catalog } = around(state);
  const { build, state: now } = state.characters[id];
  const { name } = memberOf(state, id);
  const spell = engine.computePlaySheet(build, now, catalog).spells
    .find((line) => catalog.spells[line.id].mechanics?.summon?.delivers);
  const companion = 'druid:wild-companion';
  const druid = !spell && engine.computePlaySheet(build, now, catalog).actions.some(({ key }) => key === companion);
  if (!spell && !druid) throw new Error(`${name} doesn't know Find Familiar, so it can't start with a familiar.`);
  const { forms } = catalog.spells[druid ? 'find-familiar' : spell.id].mechanics.summon;
  if (!forms.some((x) => x.id === form)) throw new Error(`A familiar can't be a "${form}". It can be a ${forms.map((x) => x.id).join(', ')}.`);
  if (druid) {
    // Wild Companion (page 42): always Fey. It was called before the last Short Rest, which gave the
    // use of Wild Shape back.
    act({ type: 'feature', id, feature: companion, summon: { forms: [form] } });
    state.characters[id] = { build, state: { ...state.characters[id].state, uses_spent: now.uses_spent } };
  } else act({ type: 'cast', id, spell: spell.id, targets: [], summon: { forms: [form], creature_type: type } });
  const { id: who } = state.encounter.combatants.at(-1);
  act({ type: 'place', id: who, ...(at ? parseSquare(at) : beside(state, id)) });
  if (profile !== undefined) state.profiles[who] = profile;
}

/** The nearest free square to someone. Of two as near, the one further up and to the left. */
function beside(state, id) {
  const { map } = around(state);
  const { position: from } = memberOf(state, id);
  const taken = (at) => engine.spaceTakenBy(state.encounter, context(state), memberOf(state, id), at);
  for (let far = 1; far < Math.max(map.width, map.height); far++) {
    for (let y = from.y - far; y <= from.y + far; y++) {
      for (let x = from.x - far; x <= from.x + far; x++) {
        if (Math.max(Math.abs(x - from.x), Math.abs(y - from.y)) !== far) continue;
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        if (map.wallSquares.has(`${x},${y}`) || taken({ x, y })) continue;
        return { x, y };
      }
    }
  }
  throw new Error(`There is no room on the map for the familiar of ${memberOf(state, id).name}.`);
}
