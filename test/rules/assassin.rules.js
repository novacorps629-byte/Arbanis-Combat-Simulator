// The Assassin (P51), from the sheet Allen checked against the 2024 Player's Handbook on 25 December
// 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { attack, changed, content, fight, onTurnOf, withDice } from './arena.js';
import { hero } from './heroes.js';

const assassin = (level) => hero('rogue', level, { wanted: ['assassin', 'dagger', 'shortbow', 'shortsword'], name: `assassin-${level}` });
const thief = (level) => hero('rogue', level, { wanted: ['thief', 'dagger', 'shortbow', 'shortsword'], name: `thief-${level}` });
const only = (events, type) => events.filter((event) => event.type === type);
const hp = (state, id) => viewOf(state, id).hp;
const sneak = { riders: [{ rider: 'sneak-attack' }] };

/**
 * Its turn in `round`, with `first` everyone who has had a turn already, and Hit Points enough for
 * any hit. Nobody has Heroic Inspiration.
 */
const scene = (me, foes, { round = 1, first = [], change = () => {} } = {}) => {
  const start = fight([`${me} C3`, 'guard D2'], foes);
  return changed(start, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    const { encounter } = copy;
    const rest = encounter.combatants.map(({ id }) => id).filter((id) => id !== me && !first.includes(id));
    // The order goes by Initiative.
    [...first, me, ...rest].forEach((id, i) => { get(id).initiative = 30 - i; });
    encounter.order = [...first, me, ...rest];
    encounter.turn = first.length;
    encounter.round = round;
    for (const c of encounter.combatants) if (c.monster && c.id !== 'guard') { c.hp = 500; c.max_hp = 500; }
    change(copy, get);
  });
};
const strike = (state, target, dice, change = {}, name = 'Dagger') => {
  const option = structuredClone(attack(state, name, target));
  Object.assign(option.action, change);
  const done = applyOption(withDice(state, ...dice), option);
  assert.deepEqual(only(done.events, 'unexplained-dice'), []);
  return done;
};
const attackOf = ({ events }) => only(events, 'attack')[0];
const lost = (before, { state }, id) => hp(before, id) - hp(state, id);
const endTurn = (state, dice = []) => applyOption(dice.length ? withDice(state, ...dice) : state, legalOptions(state, { moves: false }).find((o) => o.id === 'end-turn'));

test('Assassinate: Advantage on Initiative', () => {
  const rolls = (me) => only(fight([`${me} C3`], ['ogre M9']).opening, 'initiative').find(({ who }) => who === me);
  assert.equal(rolls(assassin(3)).mode, 'advantage');
  assert.notEqual(rolls(thief(3)).mode, 'advantage');
});

test('Assassinate: Advantage only in the first round, and only on whoever has not had a turn', () => {
  const me = assassin(3);
  const mode = (who, setup) => attackOf(strike(scene(who, ['ogre D3'], setup), 'ogre', [[20, 15]])).mode;
  assert.equal(mode(me), 'advantage');
  assert.equal(mode(me, { first: ['ogre'] }), undefined);
  assert.equal(mode(me, { round: 2 }), undefined);
  assert.equal(mode(thief(3)), undefined);
});

test('Assassinate: a Sneak Attack of the first round adds the Rogue level, also on someone who has had a turn', () => {
  const dealt = (who, setup, change = sneak, d20 = 15) => {
    const before = scene(who, ['ogre D3'], setup);
    const done = strike(before, 'ogre', [[20, d20], ...(d20 === 20 ? [[4, 2], [4, 2]] : [[4, 2]]), [6, 3], [6, 3], ...(d20 === 20 ? [[6, 3], [6, 3]] : [])], change);
    return lost(before, done, 'ogre');
  };
  const dex = viewOf(scene(assassin(3), ['ogre D3']), assassin(3)).modifiers.dex;
  const had = { first: ['ogre'] };
  assert.equal(dealt(assassin(3), had), 2 + dex + 6 + 3);
  assert.equal(dealt(thief(3), had), 2 + dex + 6);
  assert.equal(dealt(assassin(3), { ...had, round: 2 }), 2 + dex + 6, 'not in round 2');
  assert.equal(dealt(assassin(3), had, {}), 2 + dex, 'not without a Sneak Attack');
  assert.equal(dealt(assassin(3), had, sneak, 20), 4 + dex + 12 + 3, 'a Critical Hit doubles dice, not the level');
});

test('Assassin’s Tools: both kits and proficiency with them', () => {
  const me = assassin(3);
  const state = scene(me, ['ogre D3']);
  const { build, state: now } = state.characters[me];
  for (const kit of ['disguise-kit', 'poisoners-kit']) {
    assert.ok(now.inventory.some(({ item }) => item === kit), kit);
    assert.ok(JSON.stringify(engine.computePlaySheet(build, now, content.catalog).tools).includes(kit), kit);
  }
});

test('Infiltration Expertise: it can still move after Steady Aim, from level 9', () => {
  const aims = (level) => {
    const start = scene(assassin(level), ['ogre M9'], { first: ['ogre'] });
    return applyOption(start, legalOptions(start).find(({ label }) => label === 'Steady Aim')).state;
  };
  assert.ok(!legalOptions(aims(8)).some(({ to }) => to));
  const aimed = aims(9);
  const moved = applyOption(aimed, legalOptions(aimed).find(({ to }) => to === 'C5')).state;
  assert.equal(attackOf(strike(moved, 'ogre', [[20, 15]], {}, 'Shortbow')).mode, 'advantage', 'the Advantage waits for the attack');
});

const poison = { ...sneak, cunning: ['poison'] };
// A creature with Resistance to Poison.
const RESISTS = 'giant-badger';
const any = (count, sides = 6) => Array(count).fill([sides, null]);
/** A hit with the poison: the dagger, a die less for the poison, the save, and the poison's own dice. */
const poisons = (level, save, foe = 'ogre', own = []) => {
  const before = scene(assassin(level), [`${foe} D3`], { round: 2 });
  const done = strike(before, foe, [[20, 15], [4, null], ...any(Math.ceil(level / 2) - 1), [20, save], ...own], poison);
  const venom = only(done.events, 'hp').filter(({ who }) => who === foe).flatMap(({ parts }) => parts).filter(({ type }) => type === 'poison');
  assert.equal(only(done.events, 'save').length, 1);
  return { ...done, venom: venom.map(({ taken }) => taken) };
};

test('Envenom Weapons: 2d6 Poison with a failed save from level 13, and none with a successful one', () => {
  assert.deepEqual(poisons(13, 1, 'ogre', [[6, 4], [6, 5]]).venom, [9]);
  assert.deepEqual(poisons(13, 20).venom, []);
  assert.deepEqual(poisons(12, 1).venom, []);
});

test('Envenom Weapons: Resistance doesn’t help, Immunity does', () => {
  const { monsters } = content.catalog;
  assert.ok(monsters[RESISTS].resistances.includes('poison'));
  assert.ok(monsters.zombie.immunities.includes('poison'));
  assert.deepEqual(poisons(13, 1, RESISTS, [[6, 4], [6, 5]]).venom, [9]);
  assert.equal(poisons(13, 1, 'zombie', [[6, 4], [6, 5]]).venom.reduce((sum, x) => sum + x, 0), 0);
});

test('Envenom Weapons: again with each failed save at the end of its turns', () => {
  const its = onTurnOf(poisons(13, 1, 'ogre', any(2)).state, 'ogre');
  const fails = endTurn(its, [[20, 1], [6, 2], [6, 3]]);
  assert.equal(lost(its, fails, 'ogre'), 5);
  assert.ok(viewOf(fails.state, 'ogre').conditions.includes('poisoned'));
  const saves = endTurn(its, [[20, 20]]);
  assert.equal(lost(its, saves, 'ogre'), 0);
  assert.ok(!viewOf(saves.state, 'ogre').conditions.includes('poisoned'));
});

test('Envenom Weapons: nothing more for a creature that something else finishes at the end of its turn', () => {
  const me = assassin(13);
  const its = changed(onTurnOf(scene(me, ['ogre D3'], { round: 2 }), 'ogre'), ({ encounter }, get) => {
    get('ogre').hp = 1;
    encounter.effects.push({
      id: 'venom', target: 'ogre', condition: 'poisoned', label: 'Cunning Strike', source: me, concentration: false, ends: { at: 'start', of: me, count: 9, skip_current: false }, escape_dc: null, escape_skill: null, ends_on: [],
      repeat_save: { ability: 'con', dc: 30, hurts: { dice: '2d6', type: 'poison' } },
    });
    encounter.zones.push({
      id: 'spirits', spell: 'spirit-guardians', label: 'Spirit Guardians', by: me, area: { shape: 'emanation', size: 15, width: 5 }, point: null, save: { ability: 'wis', on_success: 'half', dc: 30 }, damage: [{ dice: '4d8', bonus: 0, type: 'radiant' }], conditions: [], escape_dc: null, escape_skill: null, until: null, triggers: ['end_turn'], once_per_turn: true, optional: false, space: 1, difficult: false, squares: null, segments: [], wall_squares: [], cover: null, cost: 1, speed_halved: false, no_save: false, ram: false, on_fail: [], unaffected: [me], concentration: false, level: 3, ends: { at: 'start', of: me, count: 99, skip_current: false }, saved: [],
    });
  });
  const done = endTurn(its);
  assert.equal(hp(done.state, 'ogre'), 0);
  assert.ok(!done.events.some((event) => JSON.stringify(event).includes('Envenom')));
});

test('Death Strike: a failed save doubles all of the attack’s damage, only in the first round and with a Sneak Attack', () => {
  const run = (level, save, { round = 1, change = sneak } = {}) => {
    const me = assassin(level);
    const before = scene(me, ['ogre D3'], { round, first: ['ogre'] });
    const done = strike(before, 'ogre', [[20, 15], [4, null], ...(change === sneak ? any(Math.ceil(level / 2)) : []), ...(save ? [[20, save]] : [])], change);
    const { modifiers, proficiency_bonus: bonus } = viewOf(before, me);
    return { loss: lost(before, done, 'ogre'), rolled: only(done.events, 'damage')[0].total, saves: only(done.events, 'save'), dc: 8 + modifiers.dex + bonus };
  };
  const failed = run(17, 1);
  assert.equal(failed.loss, 2 * failed.rolled);
  assert.equal(failed.saves[0].dc, failed.dc);
  const made = run(17, 20);
  assert.equal(made.loss, made.rolled);
  assert.equal(run(17, null, { round: 2 }).saves.length, 0);
  assert.equal(run(17, null, { change: {} }).saves.length, 0);
  assert.equal(run(16, null).saves.length, 0);
});
