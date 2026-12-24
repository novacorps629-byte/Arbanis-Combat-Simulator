// How many spells each class prepares, and the ones its subclass always has ready, against the
// class tables of the SRD 5.2.1. The numbers here are the tables' own.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSheet, resolve } from '../../engine/dist/node.js';
import { makeHero } from '../../src/run/heroes.js';
import { content } from './arena.js';

const { catalog, coverage } = content;
const FULL = [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22];
const HALF = [2, 3, 4, 5, 6, 6, 7, 7, 9, 9, 10, 10, 11, 11, 12, 12, 14, 14, 15, 15];
/** The Prepared Spells column, levels 1 to 20. */
const PREPARED = {
  bard: FULL, // page 31
  cleric: FULL, // page 36
  druid: FULL, // page 41
  paladin: HALF, // page 53
  ranger: HALF, // page 58
  sorcerer: [2, 4, ...FULL.slice(2)], // page 65
  warlock: [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15], // page 71
  wizard: [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 18, 19, 21, 22, 23, 24, 25], // page 77
};

for (const [classId, numbers] of Object.entries(PREPARED)) {
  test(`a ${classId} prepares as many spells as the class table says, at every level`, () => {
    const found = numbers.map((_, i) => {
      const { build } = makeHero({ class: classId, level: i + 1 }, catalog, coverage);
      const resolved = resolve(build, catalog);
      const choices = resolved.choices.filter(({ key }) => key.startsWith(`class:${classId}`) && key.endsWith('#prepared'));
      for (const choice of choices) assert.equal(resolved.selected(choice).length, resolved.required(choice));
      return choices.reduce((sum, choice) => sum + resolved.selected(choice).length, 0);
    });
    assert.deepEqual(found, numbers);
  });
}

/** Spells that are always ready, by the level they come at. The Circle's depend on the land. */
const ALWAYS = [
  ['cleric', [], { 3: 'aid bless cure-wounds lesser-restoration', 5: 'mass-healing-word revivify', 7: 'aura-of-life death-ward', 9: 'greater-restoration mass-cure-wounds' }],
  ['druid', ['arid'], { 3: 'blur burning-hands fire-bolt', 5: 'fireball', 7: 'blight', 9: 'wall-of-stone' }],
  ['druid', ['polar'], { 3: 'fog-cloud hold-person ray-of-frost', 5: 'sleet-storm', 7: 'ice-storm', 9: 'cone-of-cold' }],
  ['druid', ['temperate'], { 3: 'misty-step shocking-grasp sleep', 5: 'lightning-bolt', 7: 'freedom-of-movement', 9: 'tree-stride' }],
  ['druid', ['tropical'], { 3: 'acid-splash ray-of-sickness web', 5: 'stinking-cloud', 7: 'polymorph', 9: 'insect-plague' }],
  ['paladin', [], { 3: 'protection-from-evil-and-good shield-of-faith', 5: 'aid zone-of-truth', 9: 'beacon-of-hope dispel-magic', 13: 'freedom-of-movement guardian-of-faith', 17: 'commune flame-strike' }],
  ['sorcerer', [], { 3: 'alter-self chromatic-orb command dragons-breath', 5: 'fear fly', 7: 'arcane-eye charm-monster', 9: 'legend-lore summon-dragon' }],
  ['warlock', [], { 3: 'burning-hands command scorching-ray suggestion', 5: 'fireball stinking-cloud', 7: 'fire-shield wall-of-fire', 9: 'geas insect-plague' }],
];
test('the spells a subclass always has prepared come at the levels of its table, and are on the sheet', () => {
  for (const [classId, wants, table] of ALWAYS) {
    const granted = (level) => {
      const { build, recipe } = makeHero({ class: classId, level, wants }, catalog, coverage);
      const sources = resolve(build, catalog).sources.filter((source) => JSON.stringify([source.id, source.key]).includes(recipe.subclass) || wants.some((land) => JSON.stringify([source.id, source.key]).includes(land)));
      const ids = sources.flatMap(({ grants }) => [...grants.spells, ...grants.cantrips]).map((x) => x.id ?? x.spell ?? x);
      const sheet = computeSheet(build, catalog).spells.map(({ id }) => id);
      for (const id of ids) assert.ok(sheet.includes(id), `${classId} ${level}: ${id}`);
      return [...new Set(ids)].sort();
    };
    const soFar = [];
    for (const [level, spells] of Object.entries(table)) {
      soFar.push(...spells.split(' '));
      assert.deepEqual(granted(Number(level)), soFar.toSorted(), `${classId} ${wants} level ${level}`);
    }
  }
});
