// The stage 1 creatures do what their stat blocks say: gaps that a check against the SRD 5.2.1 PDF
// found on 24 December 2026, and the rules questions it raised. Page numbers are the PDF's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { calmly, changed, content, fight, onTurnOf, strike, withDice } from './arena.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const option = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  assert.ok(found, `${id} isn't an option`);
  return found;
};
const take = (state, id) => applyOption(state, option(state, id));
/** Someone's next turn, with everything ready again. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } });
    change(copy, get);
  });

// --- Spiritual Weapon (2/Day): the Cultist Fanatic, p. 278, and the spell, p. 165 --------------------

const fanatic = () => onTurnOf(fight(['cultist-fanatic C3'], ['ogre H3', 'bandit L3']), 'cultist-fanatic');
const cast = (state, target, d20 = 15) => take(withDice(state, [20, d20], [8, 5]), `spell:spiritual-weapon:Spiritual Weapon (2/Day):${target}`);

test('the Cultist Fanatic casts Spiritual Weapon as a Bonus Action, with +4 to hit and 1d8 + 2 Force', () => {
  const { state, events } = cast(fanatic(), 'ogre');
  const [roll] = only(events, 'attack');
  assert.deepEqual([roll.d20, roll.total, roll.hit], [15, 19, true]);
  assert.deepEqual(only(events, 'damage').map(({ total, parts }) => [total, parts[0].type]), [[7, 'force']]);
  const { used, concentration } = at(state, 'cultist-fanatic');
  assert.deepEqual([used.action, used.bonus_action, concentration], [false, true, 'Spiritual Weapon']);
});

test('the force attacks again as a Bonus Action, without another use of the two a day', () => {
  let { state } = cast(fanatic(), 'ogre');
  const next = later(state, 'cultist-fanatic');
  const again = legalOptions(next).find((o) => o.action.type === 'strike' && o.target === 'ogre');
  assert.ok(again);
  applyOption(withDice(next, [20, 15], [8, 5]), again);
  state = cast(next, 'ogre').state;
  assert.ok(!ids(later(state, 'cultist-fanatic')).includes('spell:spiritual-weapon:Spiritual Weapon (2/Day):ogre'), 'only twice');
});

test('Hold Person ends its Spiritual Weapon, because both need Concentration', () => {
  const { state } = cast(fanatic(), 'ogre');
  const held = take(withDice(later(state, 'cultist-fanatic'), [20, 1]), 'spell:hold-person:Spellcasting:bandit').state;
  assert.equal(at(held, 'cultist-fanatic').concentration, 'Hold Person');
  assert.deepEqual(held.encounter.zones, []);
});

test('no stage 1 creature has a spell that is only text', () => {
  const stage1 = ['tough', 'bandit', 'bandit-captain', 'bandit-captain-hand-crossbow', 'warrior-veteran', 'berserker', 'animated-armor', 'goblin-warrior', 'goblin-boss', 'cultist', 'cultist-fanatic', 'skeleton', 'zombie', 'raven'];
  for (const id of stage1) {
    const { traits, actions, bonus_actions: bonus, reactions } = content.catalog.monsters[id];
    for (const { name, text, casts } of [...traits, ...actions, ...bonus, ...reactions]) {
      assert.equal(Boolean(casts), /\bcasts?\b/.test(text), `${id}: ${name}`);
    }
  }
});

// --- Fey (Goblinoid), p. 290 --------------------------------------------------------------------------

test('Protection from Evil and Good works against goblins, which are Fey', () => {
  const start = onTurnOf(fight(['karzith C3'], ['goblin-warrior D3', 'goblin-boss C4', 'bandit D4']), 'karzith');
  const { state } = take(start, 'feature:feat:magic-initiate@background:acolyte:spell:karzith');
  const mode = (who) => only(calmly(later(state, who), legalOptions(later(state, who)).find((o) => o.action.attack === 'Scimitar' && o.target === 'karzith')).events, 'attack')[0].mode;
  assert.deepEqual([mode('goblin-warrior'), mode('goblin-boss'), mode('bandit')], ['disadvantage', 'disadvantage', undefined]);
});

test('the tactics see a goblin as Fey', () => {
  const state = onTurnOf(fight(['karzith C3'], ['goblin-warrior D3']), 'karzith');
  const seen = JSON.stringify(observe(state, 'left'));
  assert.ok(seen.includes('"kind":"fey"'));
  assert.ok(!seen.includes('goblinoid'));
});

// --- Parry "while holding a weapon", pp. 262 and 337 ------------------------------------------------------

for (const who of ['bandit-captain', 'bandit-captain-hand-crossbow', 'warrior-veteran']) {
  test(`the ${who} can't Parry after dropping its weapons, until it has one again`, () => {
    const start = onTurnOf(fight(['bandit C3', 'karzith C4'], [`${who} D3`]), 'karzith');
    const asks = (state) => Boolean(strike(withDice(onTurnOf(state, 'bandit'), [20, 15], [6, 4]), 'Scimitar', who).state.encounter.pending);
    assert.ok(asks(start));
    const told = take(withDice(start, [20, 1]), `spell:command:drop:${who}`).state;
    // The Command is carried out as its turn starts, which ends that turn.
    const before = changed(told, (copy) => { copy.encounter.order = ['karzith', who, 'bandit']; copy.encounter.turn = 0; });
    const dropped = calmly(before, option(before, 'end-turn')).state;
    assert.deepEqual(dropped.dropped, [who]);
    assert.ok(!asks(dropped));
    const round = changed(dropped, (copy) => { copy.encounter.turn = 0; });
    const armed = calmly(round, option(round, 'end-turn')).state;
    assert.deepEqual(armed.dropped, []);
    assert.ok(asks(armed));
  });
}

// --- "drops whatever it is holding", p. 116 ----------------------------------------------------------------

// The Unarmed Strike needs no weapon, so it is always left (pp. 190 and 256).
const attacksWhenEmpty = (who) => {
  const start = changed(onTurnOf(fight(['karzith C3'], [`${who} D3`]), who), (copy) => { copy.dropped = [who]; });
  return legalOptions(start).filter((o) => o.action.type === 'attack').map((o) => o.action.attack);
};

test('Command disarms the Cultist of its Ritual Sickle', () => assert.deepEqual(attacksWhenEmpty('cultist'), ['Unarmed Strike']));

// Equipment that isn't in the Gear entry is still equipment (p. 255).
test('Command disarms the Cultist Fanatic of its Pact Blade', () => assert.deepEqual(attacksWhenEmpty('cultist-fanatic'), ['Unarmed Strike']));

test('every stage 1 creature drops its weapons, and none of its natural ones', () => {
  for (const who of ['tough', 'bandit', 'bandit-captain', 'warrior-veteran', 'berserker', 'goblin-warrior', 'goblin-boss', 'skeleton']) assert.deepEqual(attacksWhenEmpty(who), ['Unarmed Strike'], who);
  assert.ok(attacksWhenEmpty('zombie').includes('Slam'));
  assert.ok(attacksWhenEmpty('animated-armor').includes('Slam'));
  assert.ok(attacksWhenEmpty('raven').includes('Beak'));
});

// --- questions the SRD settles, where the simulator was right already -----------------------------------------

test('Redirect Attack takes an ally that is Incapacitated or can\'t move, and a Boss that can\'t move (p. 290)', () => {
  const start = (change) => onTurnOf(fight(['bandit C3'], ['goblin-boss D3', 'goblin-warrior E3']), 'bandit', change);
  const swaps = (who, condition) => {
    const state = start((_, get) => { get(who).conditions = [condition]; });
    const { state: after } = take(strike(state, 'Scimitar', 'goblin-boss').state, 'use:goblin-warrior');
    return [at(after, 'goblin-boss').position, at(after, 'goblin-warrior').position];
  };
  const places = [{ x: 4, y: 2 }, { x: 3, y: 2 }];
  for (const condition of ['incapacitated', 'paralyzed', 'unconscious', 'grappled', 'restrained']) assert.deepEqual(swaps('goblin-warrior', condition), places, condition);
  for (const condition of ['grappled', 'restrained']) assert.deepEqual(swaps('goblin-boss', condition), places, condition);
});

test('a goblin keeps its AC when it shoots its Shortbow (pp. 254, 290)', () => {
  for (const [who, ac] of [['goblin-warrior', 15], ['goblin-boss', 17]]) {
    const start = onTurnOf(fight(['bandit H3'], [`${who} D3`]), who);
    const shot = calmly(start, legalOptions(start).find((o) => o.action.attack === 'Shortbow')).state;
    const [roll] = only(calmly(later(shot, 'bandit'), legalOptions(later(shot, 'bandit')).find((o) => o.action.attack === 'Light Crossbow' && o.target === who)).events, 'attack');
    assert.equal(roll.ac, ac, who);
  }
});
