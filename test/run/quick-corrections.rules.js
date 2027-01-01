// What the review of the quick fights found (24 December 2026), and what turned up next to it.
// Needs the engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, createFight, legalOptions } from '../../src/rules/fight.js';
import { withGear } from '../../src/rules/gear.js';
import { loadContent } from '../../src/run/content.js';
import { HERO_CLASSES, makeHero } from '../../src/run/heroes.js';
import { choices, makeFight } from '../../src/run/quick.js';
import { readRequest } from '../../src/run/request.js';
import { onTurnOf, withDiceIn } from '../rules/arena.js';

const content = await loadContent();
const { catalog, coverage } = content;

/** The fight of a request on this creature's turn, and the content with its characters. */
function start(said, id, change = () => {}) {
  const { setup } = makeFight(said, content);
  const from = { ...content, characters: new Map([...content.characters, ...Object.entries(setup.characters).map(([key, { build }]) => [key, build])]) };
  return { setup, from, state: onTurnOf(createFight(setup, from, 1), id, change, from) };
}
const heroOf = (said) => readRequest(said, content).sides[0];
const viewOf = (build, carry) => {
  const state = withGear(build, engine.createState(build, catalog), catalog, carry);
  return { sheet: engine.computePlaySheet(build, state, catalog), view: engine.combatantFromCharacter(build, state, catalog) };
};

// --- Agonizing Blast (SRD page 72) ------------------------------------------------------------

test('a ready-made Warlock takes Agonizing Blast once for Eldritch Blast, at every level', () => {
  for (let level = 2; level <= 20; level++) {
    const { build } = makeHero({ class: 'warlock', level }, catalog, coverage);
    const cantrips = Object.entries(build.choices).filter(([key]) => /^feature:agonizing-blast@.*#cantrip$/.test(key)).flatMap(([, picked]) => picked);
    assert.deepEqual(cantrips, ['eldritch-blast'], `level ${level}`);
  }
});

test('Eldritch Blast adds Charisma once to each beam', () => {
  const { state, from } = start('a level 20 warlock against an ogre', 'warlock');
  const blast = legalOptions(state).find(({ kind, action }) => kind === 'spell' && action.spell === 'eldritch-blast');
  const { events } = applyOption(withDiceIn(from, state, [20, 19], [20, 19]), blast);
  const hits = events.filter(({ type }) => type === 'damage');
  assert.ok(hits.length > 0);
  for (const { parts } of hits) assert.deepEqual(parts[0].mods.map(({ value }) => value), [5]);
});

test('a second Agonizing Blast needs another cantrip, and a build that ignores that gains nothing', () => {
  const { build } = makeHero({ class: 'warlock', level: 5 }, catalog, coverage);
  const twice = structuredClone(build);
  twice.choices['class:warlock:5#invocations'] = ['agonizing-blast', 'gaze-of-two-minds'];
  const key = 'feature:agonizing-blast@class:warlock:5#invocations#cantrip';
  const found = engine.resolve(twice, catalog);
  const open = found.choices.find((c) => c.key === key);
  assert.ok(open);
  assert.ok(found.options(open).find(({ id }) => id === 'eldritch-blast').unavailable);
  twice.choices[key] = ['eldritch-blast'];
  assert.equal(engine.computeSheet(twice, catalog).spell_damage.filter(({ spell }) => spell === 'eldritch-blast').length, 1);
});

// --- Magic Initiate (page 87) -----------------------------------------------------------------

test('Magic Initiate casts with the best mental score of its class', () => {
  const best = { bard: 'cha', cleric: 'wis', druid: 'wis', sorcerer: 'cha', warlock: 'cha', wizard: 'int' };
  for (const [id, ability] of Object.entries(best)) {
    for (const level of [1, 5, 20]) {
      const { build } = makeHero({ class: id, level }, catalog, coverage);
      const line = engine.computeSheet(build, catalog).spellcasting.find(({ source }) => source === 'Magic Initiate');
      assert.equal(line.ability, ability, `${id} ${level}`);
    }
  }
});

// --- armor without training (pages 92 and 177) ------------------------------------------------

test('armor without training takes the spells and hinders every Strength and Dexterity test', () => {
  const { build } = makeHero({ class: 'wizard', level: 1 }, catalog, coverage);
  const { sheet, view } = viewOf(build, { 'plate-armor': 1 });
  assert.equal(sheet.armor_class.total, 18);
  assert.equal(view.untrained_armor, 'Plate Armor');
  for (const [ability, why] of [['str', ["Disadvantage: Wizard isn't trained with Plate Armor"]], ['dex', ["Disadvantage: Wizard isn't trained with Plate Armor"]], ['con', []], ['wis', []]]) {
    assert.deepEqual(engine.rollSavingThrow(view, ability, 10).reasons, why, `${ability} save`);
    assert.deepEqual(engine.rollAbilityCheck(view, { ability }, 10).reasons, why, `${ability} check`);
  }
});

test('in a fight it can cast nothing, and its attacks and Initiative have Disadvantage', () => {
  const said = 'a level 1 wizard with plate armor against a goblin';
  const { setup, from, state } = start(said, 'wizard', (e, find) => {
    find('wizard').position = { ...find('goblin-warrior').position, x: find('goblin-warrior').position.x - 1 };
  });
  assert.equal(legalOptions(state).filter(({ kind }) => kind === 'spell').length, 0);
  const hit = legalOptions(state).find(({ kind }) => kind === 'attack');
  const { events } = applyOption(withDiceIn(from, state, [20, 19], [20, 18]), hit);
  assert.equal(events.find(({ type }) => type === 'attack').mode, 'disadvantage');
  const opening = createFight(setup, from, 1).opening;
  assert.match(JSON.stringify(opening), /isn't trained with Plate Armor/);
  assert.ok(choices(setup, from).some((line) => /Isn't trained with Plate Armor, so it can't cast spells/.test(line)));
});

test('a trained character has no such trouble', () => {
  const { build } = makeHero({ class: 'cleric', level: 5, subclass: 'life-domain', wants: ['protector'] }, catalog, coverage);
  const { view } = viewOf(build, { 'plate-armor': 1 });
  assert.equal(view.untrained_armor, null);
  assert.equal(view.no_spells, false);
});

test('a Shield helps only someone trained with it', () => {
  for (const [id, more] of [['cleric', 0], ['wizard', 0], ['rogue', 0]]) {
    const { build } = makeHero({ class: id, level: 1 }, catalog, coverage);
    const isTrained = engine.computeSheet(build, catalog).armor_training.includes('shield');
    assert.equal(isTrained, id === 'cleric');
    let state = engine.createState(build, catalog);
    const before = engine.computePlaySheet(build, state, catalog);
    const had = before.armor_class.parts.some(({ source }) => source === 'Shield');
    state = engine.applyAction(build, state, catalog, { type: 'add_item', item: 'shield', qty: 1 }).state;
    if (!had) state = engine.applyAction(build, state, catalog, { type: 'equip', id: state.inventory.at(-1).id, equipped: true }).state;
    const after = engine.computePlaySheet(build, state, catalog).armor_class.total;
    assert.equal(after - before.armor_class.total, isTrained && !had ? 2 : more, id);
  }
});

// --- reading the request ----------------------------------------------------------------------

test('a class right after "a", "the" or "one" is read whole', () => {
  for (const id of HERO_CLASSES) {
    for (const word of ['a', 'the', 'one', 'test a', 'run a fight between a']) {
      const between = word.includes('between') ? 'and' : 'against';
      const [[first], [second]] = readRequest(`${word} ${id} ${between} a goblin`, content).sides;
      assert.equal(first.hero.class, id, `${word} ${id}`);
      assert.equal(second.use, 'goblin-warrior');
    }
  }
});

test('"Witch 2.0" is the new witch, with or without a tradition, and "witch" stays the current one', () => {
  const read = (said) => {
    const [[{ hero }]] = readRequest(`${said} against an ogre`, content).sides;
    return [hero.class, hero.subclass, hero.level];
  };
  assert.deepEqual(read('a level 5 witch 2.0'), ['witch-2', undefined, 5]);
  assert.deepEqual(read('a level 5 cauldron witch 2.0'), ['witch-2', 'cauldron-witch-2', 5]);
  assert.deepEqual(read('a level 5 seer 2.0'), ['witch-2', 'seer-2', 5]);
  assert.deepEqual(read('a level 5 malefic witch'), ['witch', 'malefic-witch', 5]);
  assert.deepEqual(read('a level 5 seer'), ['witch', 'seer', 5]);
});

test('"with mace and shield" gives a Shield, and calls no Shield Guardian', () => {
  for (const said of ['a cleric with mace and shield', 'a cleric with a mace and a shield', 'a cleric with shield and mace']) {
    const members = heroOf(`${said} against a goblin`);
    assert.equal(members.length, 1, said);
    assert.deepEqual(members[0].hero.gear, { mace: 1, shield: 1 }, said);
  }
  assert.deepEqual(heroOf('a paladin with longsword and shield and javelin against an ogre')[0].hero.gear, { longsword: 1, shield: 1, javelin: 1 });
  // Someone who is named in full still joins.
  assert.deepEqual(heroOf('a cleric with a mace and a shield guardian against an ogre').map(({ use, hero }) => use ?? hero.class), ['cleric', 'shield-guardian']);
  assert.deepEqual(heroOf('a wizard with fireball and two wolves against an ogre').map(({ use, hero }) => use ?? hero.class), ['wizard', 'wolf', 'wolf']);
});

test('a Wizard who asks for a shield means the spell', () => {
  const [{ hero }] = heroOf('a level 5 wizard with fireball and shield against an ogre');
  assert.deepEqual([hero.wants, hero.gear], [['fireball', 'shield'], {}]);
});

test('levels and numbers that can\'t be are refused', () => {
  for (const said of ['a level -3 fighter against a goblin', 'a level 0 fighter against a goblin', 'a level 21 fighter against a goblin', 'a level 2.5 fighter against a goblin']) {
    assert.throws(() => readRequest(said, content), /level from 1 to 20/, said);
  }
  assert.throws(() => readRequest('a fighter against -2 goblins', content), /"-2"/);
  // A hyphen is no minus.
  assert.equal(heroOf('a level-3 fighter against a goblin')[0].hero.level, 3);
  assert.equal(heroOf('a 5th-level fighter against a goblin')[0].hero.level, 5);
});
