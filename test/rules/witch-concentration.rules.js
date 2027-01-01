// A test rule (Allen, 1 January 2027: "Let's test a version of witch 2.0 where curses need concentration", and "Also
// test the v4 witch in the same conditions"). No class has it: `--without free-curses` of balance-fair.js gives it to
// both witches, and this file plays with that content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions as optionsOf, observe } from '../../src/rules/fight.js';
import { effectOf } from '../../src/rules/effects.js';
import { curseCost } from '../../src/ai/score.js';
import { cursesHeld } from '../../src/run/balance-fair.js';
import { content } from './arena.js';
import { hero } from './heroes.js';
import { at, FAIL, find, has, later, MAKE, scene, take, tough, until } from './spell-scenes.js';

// Every test file is played by itself, so this changes no other one.
content.catalog = cursesHeld(content, ['free-curses']).catalog;

const KINDS = [['witch', 'seer', 'malefic-witch'], ['witch-2', 'seer-2', 'malefic-witch-2']];
const SPELLS = ['bane', 'web', 'hold-person', 'faerie-fire', 'hypnotic-pattern'];
const witch = (kind, tradition, level, ...wanted) => hero(kind, level, { wanted: [tradition, 'evil-eye', ...wanted, 'heavy-limbs', ...SPELLS], name: ['held', tradition, level, ...wanted].join('-') });
const facing = (who, enemies, change = () => {}) => scene([`${who} C3`], enemies, who, (copy, get) => {
  copy.encounter.combatants.find(({ summon }) => summon?.by === who).position = { x: 0, y: 11 };
  tough(...enemies.map((x) => x.split(' ')[0]))(copy, get);
  change(copy, get);
});
const curse = (state, who, kind, name, target, dice = [FAIL, FAIL]) => take(later(state, who), `feature:${kind}:${name}:${target}`, { dice }).state;
/** Her Concentration is lost, whatever it was that broke it. */
const breaks = (state, who) => take(later(state, who, (copy) => { copy.characters[who].state.concentration = null; }), 'action:dodge').state;
const on = (state, who) => state.characters[who].state.concentration;

for (const [kind, plain, malefic] of KINDS) {
  test(`${kind}: a curse that takes hold is concentrated on, one that is resisted or Ill Omen is not`, () => {
    const who = witch(kind, plain, 3);
    const start = facing(who, ['tough H3']);
    assert.equal(on(curse(start, who, kind, 'evil-eye', 'tough'), who), 'Curses');
    assert.equal(on(curse(start, who, kind, 'evil-eye', 'tough', [MAKE]), who), null);
    const other = witch(kind, plain, 5, 'ill-omen');
    const omen = curse(facing(other, ['tough H3']), other, kind, 'ill-omen', 'tough');
    assert.ok(has(omen, 'tough', 'ill-omen'));
    assert.equal(on(omen, other), null);
  });

  test(`${kind}: it ends with the curse, and the curse ends with it`, () => {
    const who = witch(kind, plain, 3);
    const cursed = curse(facing(who, ['tough H3']), who, kind, 'evil-eye', 'tough');
    // The save at the end of the second of its turns.
    const freed = until(until(cursed, who, { dice: Array(6).fill(MAKE) }).state, who, { dice: Array(6).fill(MAKE) }).state;
    assert.ok(!has(freed, 'tough', 'evil-eye'));
    assert.equal(on(freed, who), null);
    const gone = breaks(cursed, who);
    assert.ok(!has(gone, 'tough', 'evil-eye'));
    const dead = later(cursed, 'tough', (copy, get) => { Object.assign(get('tough'), { hp: 0, defeated: true }); });
    assert.equal(on(take(dead, 'end-turn').state, who), null, 'nobody is left to curse');
  });

  test(`${kind}: damage can break it`, () => {
    const who = witch(kind, plain, 3);
    const cursed = curse(facing(who, ['tough D3']), who, kind, 'evil-eye', 'tough');
    const hit = (save) => take(later(cursed, 'tough', (copy, get) => { get('tough').conditions = ['evil-eye']; }), `attack:Mace:${who}`, { dice: [[20, 19], [20, 19], [6, 1], save] }).state;
    assert.ok(!has(hit(FAIL), 'tough', 'evil-eye'));
    assert.ok(has(hit(MAKE), 'tough', 'evil-eye'));
  });

  test(`${kind}: a curse on someone else ends the first`, () => {
    const who = witch(kind, plain, 3);
    const first = curse(facing(who, ['tough H3', 'ogre H6']), who, kind, 'evil-eye', 'tough');
    const second = curse(first, who, kind, 'heavy-limbs', 'ogre');
    assert.deepEqual([has(second, 'tough', 'evil-eye'), has(second, 'ogre', 'heavy-limbs'), on(second, who)], [false, true, 'Curses']);
    const resisted = curse(first, who, kind, 'heavy-limbs', 'ogre', [MAKE]);
    assert.deepEqual([has(resisted, 'tough', 'evil-eye'), on(resisted, who)], [true, 'Curses']);
  });

  test(`${kind}: it can't go together with a Concentration spell, whichever comes first`, () => {
    const who = witch(kind, plain, 3);
    const start = facing(who, ['tough H3']);
    const spell = (state) => {
      const legal = SPELLS.map((id) => `spell:${id}`);
      const { id } = optionsOf(state).find((x) => legal.some((y) => x.id.startsWith(y)) && x.id.includes('tough'));
      return take(state, id, { dice: [FAIL, FAIL] }).state;
    };
    const cast = spell(later(start, who));
    const name = on(cast, who);
    assert.ok(name && name !== 'Curses', name);
    assert.equal(on(curse(cast, who, kind, 'evil-eye', 'tough'), who), 'Curses');
    const other = spell(later(curse(start, who, kind, 'evil-eye', 'tough'), who));
    assert.equal(on(other, who), name);
    assert.ok(!has(other, 'tough', 'evil-eye'));
  });

  test(`${kind}: with Layered Hex, one Concentration covers every curse on the same creature`, () => {
    const who = witch(kind, malefic, 4);
    const one = curse(facing(who, ['tough H3', 'ogre H6']), who, kind, 'evil-eye', 'tough');
    const two = curse(one, who, kind, 'heavy-limbs', 'tough');
    assert.ok(has(two, 'tough', 'evil-eye') && has(two, 'tough', 'heavy-limbs'));
    const gone = breaks(two, who);
    assert.ok(!has(gone, 'tough', 'evil-eye') && !has(gone, 'tough', 'heavy-limbs'));
    const moved = curse(two, who, kind, 'evil-eye', 'ogre');
    assert.ok(!has(moved, 'tough', 'evil-eye') && !has(moved, 'tough', 'heavy-limbs') && has(moved, 'ogre', 'evil-eye'));
  });

  test(`${kind}: the curse of a Blackthorn needs it too`, () => {
    const who = witch(kind, plain, 20, 'blackthorn');
    const start = later(facing(who, ['tough D3']), 'tough');
    let done = false;
    const yes = (option, { encounter: { pending } }) => !done && pending?.about?.feature?.startsWith('Blackthorn') && option.id === 'use:reaction:evil-eye' && (done = true);
    const { state } = take(start, `attack:Mace:${who}`, { dice: [[20, 19], [20, 19], [6, 1], MAKE, [8, 1], [8, 1], FAIL], yes });
    assert.deepEqual([has(state, 'tough', 'evil-eye'), on(state, who)], [true, 'Curses']);
  });

  test(`${kind}: the tactics count what a curse would end, but not on whom she curses already`, () => {
    const who = witch(kind, malefic, 4);
    const first = later(curse(facing(who, ['tough H3', 'ogre H6']), who, kind, 'evil-eye', 'tough'), who);
    const does = effectOf(first, find(first, `feature:${kind}:heavy-limbs:ogre`).action);
    assert.equal(does.holdsCurse, true);
    const { keeps, concentrating } = observe(first, at(first, who).side).creatures.find(({ id }) => id === who);
    assert.equal(concentrating, 'Curses');
    assert.deepEqual(keeps.map(({ on: x, condition, curse: is }) => [x, condition, is]), [['tough', 'evil-eye', true]]);
    const me = { id: who, concentrating, keeps };
    const x = (id, cursedBy) => ({ id, cursedBy, power: 10, left: 50, max: 50, save: 1 });
    const game = { me, foes: [x('tough', [who]), x('ogre', [])], friends: [], held: 5, kept: 5 };
    assert.equal(curseCost(game, does, game.foes[0]), 0);
    assert.ok(curseCost(game, does, game.foes[1]) > 0 && curseCost(game, does, game.foes[1]) < 5);
  });
}
