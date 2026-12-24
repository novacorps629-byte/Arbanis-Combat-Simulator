// A witch's familiar, such as Crann: a creature of its own on the map, there before the fight
// starts. The class feature that gives it has the economy "before_fight" and says what it is; its
// numbers come from the witch's level and Wisdom.
//
// It acts on its own turn, right after hers (D22), unless the setting "familiar.initiative" gives
// it an Initiative of its own. At 0 Hit Points it is out of the fight, like any other creature.

import * as engine from '../../engine/dist/index.js';
import { parseSquare } from '../core/grid.js';
import { around, context, memberOf } from './fight.js';

/**
 * Brings the familiar of everyone who has one.
 * @param {{ id: string, familiar?: { at?: string, profile?: string } }[]} keepers the characters,
 *   with what the setup says about the familiar of each. Without a square it starts beside them,
 *   and without a profile it has the one with its own name, such as "crann", if there is one
 * @param {(action: object) => void} act runs an action that rolls nothing
 */
export function bringFamiliars(state, keepers, act) {
  const { catalog, content } = around(state);
  const turn = state.settings['familiar.initiative'] === 'own' ? 'own' : 'after_caster';
  for (const { id, familiar = {} } of keepers) {
    const { build, state: now } = state.characters[id];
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
