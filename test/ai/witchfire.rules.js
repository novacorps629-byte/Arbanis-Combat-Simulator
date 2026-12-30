// The tactics with Witchfire: a crowd is worth it, the larger slot is for more of them, and friends are spared.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHero } from '../../src/run/heroes.js';
import { content } from '../rules/arena.js';
import { caster } from '../rules/casters.js';
import { scene, turn } from './tactics.js';

content.characters.set('ai-firewitch', caster('AI Fire Witch', 'witch', 6, ['witchfire']));
const freely = { profiles: [{ aggression: 0.6, cunning: 0.6, spending: 0.8 }] };
const castIn = (fight) => turn(fight).done.find(({ id }) => id.startsWith('spell:witchfire'));

test('it burns a crowd, with the larger slot when they stand too far apart for the small one', () => {
  const close = castIn(scene(['ai-firewitch C5'], ['ogre I5', 'ogre I7', 'ogre K5'], freely));
  assert.ok(close);
  const wide = castIn(scene(['ai-firewitch C5'], ['ogre H2', 'ogre H8', 'ogre M2', 'ogre M8'], freely));
  assert.equal(wide?.action.slot_level, 3);
});

test('it doesn\'t put a friend in the fire for one enemy', () => {
  const cast = castIn(scene(['ai-firewitch C5', 'fighter I5', 'fighter I7'], ['ogre J5'], freely));
  assert.equal(cast, undefined);
});

test('a ready-made witch has it from level 3, in the place of Spike Growth from level 5', () => {
  for (const level of [3, 5, 11, 17]) {
    const { build } = makeHero({ class: 'witch', level, subclass: 'seer' }, content.catalog, content.coverage);
    const prepared = build.choices['class:witch#prepared'];
    assert.ok(prepared.includes('witchfire') && !prepared.includes('spike-growth'), prepared.join());
    assert.ok(level < 5 || prepared.includes('command'));
  }
});
