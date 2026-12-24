// The areas and ranges of the saves that stat blocks force, against their own text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, whyNot } from '../../src/rules/fight.js';
import { calmly, content, fight, onTurnOf } from './arena.js';

const SECTIONS = ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions'];

test('every save has the area and the range that its text gives', () => {
  const without = [];
  const anywhere = [];
  for (const monster of Object.values(content.catalog.monsters)) {
    for (const { name, text, save } of SECTIONS.flatMap((section) => monster[section])) {
      if (!save) continue;
      const [, feet, shape] = /(\d+)-foot(?:-radius|-long)?(?:, \d+-foot-(?:high|wide))? (Sphere|Cylinder|Cone|Cube|Line|Emanation)/.exec(text) ?? [];
      if (shape && !save.area) without.push(`${monster.id}: ${name}`);
      else if (shape) assert.deepEqual([save.area.shape, save.area.size], [shape.toLowerCase(), Number(feet)], `${monster.id}: ${name}`);
      if (['sphere', 'cylinder'].includes(save.area?.shape) && !save.range) anywhere.push(`${monster.id}: ${name}`);
    }
  }
  // These two last, so an area alone wouldn't make them work.
  assert.deepEqual(without.toSorted(), ['djinni: Create Whirlwind', 'pit-fiend: Fear Aura']);
  assert.deepEqual(anywhere, []);
});

test('Lightning Storm is a 10-foot-radius Cylinder, 40 feet high (page 331)', () => {
  const state = onTurnOf(fight(['storm-giant A3'], ['zombie N4', 'zombie N5', 'zombie S11']), 'storm-giant');
  const option = legalOptions(state).find(({ id }) => id.startsWith('ability:Lightning Storm'));
  assert.deepEqual(option.choose.area, { shape: 'cylinder', size: 10, width: 5, height: 40 });
  const { events } = calmly(state, { ...option, action: { ...option.action, area: { point: { x: 13.5, y: 4 } } } });
  const saved = new Set(JSON.stringify(events).match(/zombie-\d/g));
  assert.deepEqual([...saved].toSorted(), ['zombie-1', 'zombie-2']);
});

test('Boulder Toss reaches 90 feet (page 349)', () => {
  const maps = new Map(content.maps).set('long-field', { ...content.maps.get('open-field-20x12'), id: 'long-field', width: 26 });
  const from = { ...content, maps };
  const state = onTurnOf(fight(['giant-ape A3'], ['zombie S4'], { map: 'long-field', from }), 'giant-ape', () => {}, from);
  const { action } = legalOptions(state).find(({ id }) => id.startsWith('ability:Boulder Toss'));
  const at = (x) => whyNot(state, { action: { ...action, area: { point: { x, y: 3 } } } });
  assert.deepEqual(at(20), []);
  assert.match(at(23)[0] ?? 'allowed', /range|away/);
});
