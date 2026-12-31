// The forms of a witch's familiar (witch_build_kit_rules.md V4, part 5) and its own name. The base of
// each is its SRD 5.2.1 stat block, and the Familiar Bond goes on top.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { content, fight, play, withDice } from './arena.js';
import { hero } from './heroes.js';
import { at, commanded, FAIL, later, only, take } from './spell-scenes.js';

const { catalog } = content;
const FORMS = ['cat', 'crab', 'frog', 'rat', 'raven', 'spider'];
const mod = (score) => Math.floor((score - 10) / 2);
/** A witch at C3 with this familiar, and a Tough at H3. */
const withFamiliar = (familiar, { level = 3, enemy = 'tough' } = {}) =>
  fight([], [], { sides: [{ name: 'left', members: [{ use: hero('witch', level), at: 'C3', familiar }] }, { name: 'right', members: [{ use: enemy, at: 'H3' }] }] });
const blockOf = (state, id) => engine.monsterDef({ catalog, characters: state.characters }, at(state, id));

test('each form is its SRD creature with the Familiar Bond on top, at every level of the witch', () => {
  for (const form of FORMS) for (const level of [1, 5, 11, 17]) {
    const state = withFamiliar({ form }, { level });
    const id = `familiar-${form}`;
    const base = catalog.monsters[form];
    const view = viewOf(state, id);
    const block = blockOf(state, id);
    const { modifiers: { wis }, proficiency_bonus: pb } = viewOf(state, hero('witch', level));
    const said = `${form}, level ${level}`;
    assert.equal(at(state, id).name, base.name, said);
    assert.equal(view.max_hp, 2 + wis + 2 * level, said);
    assert.equal(view.armor_class, base.armor_class + 1, said);
    assert.deepEqual([block.speed, block.abilities, block.size], [base.speed, base.abilities, 'Tiny'], said);
    for (const [ability, score] of Object.entries(base.abilities)) assert.equal(block.saving_throws[ability], mod(score) + pb, `${said}, ${ability}`);
    assert.deepEqual(block.skills, { perception: mod(base.abilities.wis) + pb, stealth: mod(base.abilities.dex) + pb }, said);
    assert.equal(block.passive_perception, 10 + mod(base.abilities.wis) + pb, said);
    assert.deepEqual([block.immunities, block.condition_immunities, block.creature_type], [['poison'], ['poisoned'], 'Fey'], said);
    assert.match(block.senses, /Darkvision 60 ft\./, said);
    assert.deepEqual(block.traits, base.traits, `${said}: the traits of the animal`);
    assert.deepEqual(block.actions.find(({ name }) => name === base.actions[0].name).attack, base.actions[0].attack, `${said}: the attack of the animal`);
    const line = view.attacks.find(({ name }) => name === 'Ill-Wishing');
    assert.deepEqual([line.attack_bonus, line.damage_parts[0].dice], [pb + wis, `${{ 1: 1, 5: 2, 11: 3, 17: 4 }[level]}d6`], said);
  }
});

test('what the witch gives is the same for every form as for Crann', () => {
  const given = (id) => catalog.summons[id].stat_block.actions.filter(({ name }) => /Ill-Wishing|Conduit/.test(name));
  for (const form of FORMS) assert.deepEqual(given(`familiar-${form}`), given('crann'), form);
  const { id, name, description, ...raven } = catalog.summons['familiar-raven'];
  const { id: _, name: __, description: ___, ...crann } = catalog.summons.crann;
  assert.deepEqual(raven, crann);
});

test('every form acts right after her, with Crann\'s tactics, and hunts the cursed', () => {
  for (const form of FORMS) {
    const who = hero('witch', 3);
    const id = `familiar-${form}`;
    const state = withFamiliar({ form, at: 'G3' });
    const { order } = state.encounter;
    assert.equal(order.indexOf(id), order.indexOf(who) + 1, form);
    assert.equal(state.profiles[id], 'crann', form);
    const cursed = take(later(state, who), 'feature:witch:evil-eye:tough', { dice: [FAIL] }).state;
    const { events } = take(withDice(commanded(cursed, who, id), [20, 3], [20, 15], [6, 4], [4, 2]), 'attack:Ill-Wishing:tough');
    assert.equal(only(events, 'attack')[0].mode, 'advantage', form);
    assert.deepEqual(only(events, 'damage')[0].parts.map(({ type }) => type), ['necrotic', 'necrotic'], form);
  }
});

test('below level 5 a familiar attacks and casts only when she spends her Bonus Action, and from level 5 freely (Allen, 31 December 2026)', () => {
  const COMMAND = 'feature:witch:command-familiar:familiar-raven';
  const fights = (state) => legalOptions(state).filter(({ action: { type } }) => ['attack', 'cast', 'ready'].includes(type)).length;
  const others = (state) => legalOptions(state).map(({ action: { type } }) => type);
  for (const level of [1, 2, 3, 4, 5, 11, 17]) {
    const who = hero('witch', level);
    const state = withFamiliar({ form: 'raven', at: 'G3' }, { level });
    const early = level < 5;
    const hers = later(state, who);
    assert.equal(legalOptions(hers).some(({ id }) => id === COMMAND), early, `level ${level}`);
    const its = later(state, 'familiar-raven');
    assert.equal(fights(its) > 0, !early, `level ${level}, without a command`);
    for (const type of ['move', 'dodge', 'help']) assert.ok(others(its).includes(type), `level ${level}, ${type}`);
    if (!early) continue;
    const { state: told } = take(hers, COMMAND);
    assert.equal(at(told, who).used.bonus_action, true);
    assert.ok(!legalOptions(told).some(({ id }) => id === COMMAND), 'only once');
    const heeding = take(told, 'end-turn').state;
    assert.equal(legalOptions(heeding)[0].action.id, 'familiar-raven', 'right after her');
    assert.ok(fights(heeding) > 0, `level ${level}, commanded`);
    // The command is over with its turn.
    const over = take(heeding, 'end-turn').state;
    assert.equal(fights(later(over, 'familiar-raven')), 0, `level ${level}, a round later`);
  }
});

test('the crab keeps its Blindsight, and the rat slips away without an Opportunity Attack', () => {
  assert.match(blockOf(withFamiliar({ form: 'crab' }), 'familiar-crab').senses, /Blindsight 30 ft\./);
  const askedWhenLeaving = (form) => {
    const id = `familiar-${form}`;
    const state = later(withFamiliar({ form, at: 'G3' }), id);
    const { state: after } = applyOption(state, { action: { type: 'move', id, path: [{ x: 5, y: 2 }] } });
    return legalOptions(after).some((option) => option.id.startsWith('opportunity'));
  };
  assert.deepEqual([askedWhenLeaving('rat'), askedWhenLeaving('cat')], [false, true]);
});

test('a familiar goes by its own name, in the log too, and Crann stays Crann without one', () => {
  for (const familiar of [{ form: 'cat', called: 'Pip' }, { called: 'Pip' }]) {
    const state = withFamiliar(familiar);
    const pet = state.encounter.combatants.find(({ summon }) => summon);
    assert.equal(pet.name, 'Pip');
    assert.ok(state.opening[0].creatures.some(({ id, name }) => id === pet.id && name === 'Pip'));
    const log = readableLog(state.opening);
    assert.match(log, /Pip/);
    assert.doesNotMatch(log, /Crann|Cat\b/);
  }
  assert.equal(at(withFamiliar(undefined), 'crann').name, 'Crann');
});

test('a form that a witch\'s familiar can\'t have is refused, with those that it can', () => {
  assert.throws(() => withFamiliar({ form: 'owl' }), /can't be a "owl"\. It can be crann, raven, cat, crab, frog, rat or spider\./);
});

test('the tactics play each form to the end, with every die explained', () => {
  const used = new Set();
  for (const form of FORMS) for (const enemy of ['tough', 'ogre']) {
    const { state, events } = play(withFamiliar({ form, called: 'Pip' }, { enemy, level: 5 }), (_, now) => decide(now, content.profiles));
    assert.ok(state.over, form);
    assert.deepEqual(only(events, 'unexplained-dice'), [], form);
    assert.doesNotMatch(readableLog(events), /undefined|\[object/, form);
    if (events.some(({ who, with: name }) => who === `familiar-${form}` && ['Ill-Wishing', 'Inflict Wounds'].includes(name))) used.add(form);
  }
  assert.deepEqual([...used].sort(), FORMS);
});
