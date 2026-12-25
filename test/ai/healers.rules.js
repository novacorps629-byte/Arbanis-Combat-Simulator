// A healer that has done what it can this turn stays near enough to help a hurt friend on the next.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed } from '../rules/arena.js';
import { scene, turn } from './tactics.js';

/** Where someone ends the rest of its turn, with its actions spent and Halvard badly hurt far away. */
function endsAt(who, profile, { potions = 0 } = {}) {
  const made = scene([`${who} C5`, 'halvard L5'], ['ogre G4', 'berserker H7'], { profiles: [profile, {}], map: 'stone-yard-16x12' });
  const state = changed(made.state, (copy, get) => {
    const { state: mine } = copy.characters[who];
    copy.characters.halvard.state.hp.current = 6;
    mine.inventory = potions ? [{ id: 'given', item: 'potion-of-healing', qty: potions, equipped: false, attuned: false }] : [];
    Object.assign(get(who).used, { action: true, bonus_action: true });
  }, made.from);
  const { state: after } = turn({ ...made, state }, 'fast');
  const at = (id) => after.encounter.combatants.find((x) => x.id === id).position;
  return 5 * Math.max(Math.abs(at(who).x - at('halvard').x), Math.abs(at(who).y - at('halvard').y));
}

test('with only a potion left, it goes toward a badly hurt friend', () => {
  const without = endsAt('ailsa-kit', 'careful-ailsa');
  const carrying = endsAt('ailsa-kit', 'careful-ailsa', { potions: 1 });
  assert.ok(carrying < without && carrying <= 20, `${carrying} feet with a potion, ${without} without`);
});

test('a potion does not draw it near when a healing spell reaches far enough next turn', () => {
  for (const [who, profile] of [['comparison-cleric', 'careful-comparison-cleric'], ['comparison-druid', 'careful-comparison-druid']]) {
    const carrying = endsAt(who, profile, { potions: 1 });
    assert.equal(carrying, endsAt(who, profile), who);
    assert.ok(carrying > 30 && carrying <= 60, `${who} ends ${carrying} feet away, within reach of Healing Word`);
  }
});
