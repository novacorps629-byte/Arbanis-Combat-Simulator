// Corrections to P06 after an independent review (24 December 2026): Concentration and grapples of
// the dead, Dodge, Charmed, Frightened, Petrified and Redirect Attack. Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, context, legalOptions, whyNot } from '../../src/rules/fight.js';
import { question } from '../../src/rules/moments.js';
import { canSee } from '../../src/rules/senses.js';
import { changed, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const has = (id, ...conditions) => (_, get) => get(id).conditions.push(...conditions);
const plain = (state) => changed(state, (copy) => { for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false; });
/** The state after an action of the engine that no option gives, such as an effect. */
const act = (state, action) =>
  changed(state, (copy) => {
    const next = engine.applyEncounterAction(state.encounter, action, { ...context(state), rng: { int: (min) => min } });
    copy.encounter = next.encounter;
    for (const id in next.states) copy.characters[id].state = next.states[id];
  });
const under = (state, id, condition, source) =>
  act(state, { type: 'effects', id, source, label: condition, actions: [{ type: 'add_condition', condition }] });
const roll = (state, name, target) => only(strike(state, name, target).events, 'attack')[0];

// --- the dead let go ------------------------------------------------------------------------------

test('a monster that is killed rolls no Concentration save, and its spell ends (p. 179)', () => {
  const start = onTurnOf(plain(fight(['cultist-fanatic C3', 'bandit H8'], ['fighter D3', 'cleric C4'])), 'cultist-fanatic');
  const hold = legalOptions(start).find(({ action, target }) => action.spell === 'hold-person' && target === 'fighter');
  const held = applyOption(withDice(start, [20, 1]), hold).state;
  const low = onTurnOf(held, 'cleric', (_, get) => { get('cultist-fanatic').hp = 1; });
  // The last die would make the save.
  const { state, events } = strike(withDice(low, [20, 15], [6, 4], [20, 20]), 'Mace', 'cultist-fanatic');
  assert.equal(at(state, 'cultist-fanatic').defeated, true);
  assert.deepEqual(only(events, 'save'), []);
  assert.equal(at(state, 'cultist-fanatic').concentration, null);
  assert.ok(!state.characters.fighter.state.conditions.includes('paralyzed'));
});

test('a monster that is hurt but stands still makes its Concentration save', () => {
  const start = onTurnOf(fight(['cultist-fanatic C3'], ['cleric C4']), 'cleric', (_, get) => { get('cultist-fanatic').concentration = 'Hold Person'; });
  assert.equal(only(strike(withDice(start, [20, 15], [6, 4]), 'Mace', 'cultist-fanatic').events, 'save').length, 1);
});

test('a grapple ends when the grappler dies (p. 182)', () => {
  const start = onTurnOf(plain(fight(['bandit C3', 'bandit H8'], ['fighter D3', 'cleric C4'])), 'bandit-1');
  const grab = legalOptions(start).find(({ action, target }) => action.option === 'grapple' && target === 'fighter');
  const grappled = applyOption(withDice(start, [20, 1]), grab).state;
  assert.ok(grappled.characters.fighter.state.conditions.includes('grappled'));
  const swing = onTurnOf(grappled, 'cleric', (_, get) => { get('bandit-1').hp = 1; });
  const { state } = strike(withDice(swing, [20, 15], [6, 4]), 'Mace', 'bandit-1');
  assert.equal(at(state, 'bandit-1').defeated, true);
  assert.ok(!state.characters.fighter.state.conditions.includes('grappled'));
});

// --- Dodge ----------------------------------------------------------------------------------------

test('Dodge helps only against an attacker one can see (p. 181)', () => {
  const dodging = (...conditions) => onTurnOf(fight(['bandit C3'], ['berserker D3']), 'berserker', (_, get) => {
    get('bandit').dodging = true;
    get('berserker').conditions.push(...conditions);
  });
  assert.equal(roll(dodging(), 'Greataxe', 'bandit').mode, 'disadvantage');
  const unseen = dodging('invisible');
  assert.equal(canSee(unseen, 'bandit', 'berserker'), false);
  assert.equal(roll(unseen, 'Greataxe', 'bandit').mode, 'advantage');
  // Animated Armor's Blindsight sees an Invisible attacker, so its Dodge counts.
  const armor = onTurnOf(fight(['animated-armor C3'], ['berserker D3']), 'berserker', (_, get) => {
    get('animated-armor').dodging = true;
    get('berserker').conditions.push('invisible');
  });
  assert.equal(roll(armor, 'Greataxe', 'animated-armor').mode, 'disadvantage');
});

// --- Charmed (p. 178) -----------------------------------------------------------------------------

test("someone Charmed can't make an Opportunity Attack against the charmer", () => {
  const start = onTurnOf(fight(['bandit C3', 'bandit C4'], ['cleric D3']), 'cleric');
  const leave = (state) => question(applyOption(state, legalOptions(state).find(({ id }) => id === 'move:F3')).state)?.who;
  assert.equal(leave(start), 'bandit-1');
  assert.equal(leave(under(start, 'bandit-1', 'charmed', 'cleric')), 'bandit-2', 'the other one still can');
});

test("someone Charmed can't catch the charmer in an area that makes it save (pp. 178 and 190)", () => {
  const start = onTurnOf(fight(['ailsa-kit C3'], ['bandit F3', 'zombie L8']), 'ailsa-kit');
  const charmed = under(start, 'ailsa-kit', 'charmed', 'bandit');
  const entangle = (x, y) => ({ action: { type: 'cast', id: 'ailsa-kit', spell: 'entangle', targets: [], area: { point: { x, y } } } });
  assert.deepEqual(whyNot(start, entangle(5, 2)), []);
  assert.match(whyNot(charmed, entangle(5, 2)).join(), /Bandit has charmed Ailsa/);
  assert.deepEqual(whyNot(charmed, entangle(11, 6)), [], 'an area without the charmer is fine');
  assert.ok(legalOptions(charmed).every((option) => whyNot(charmed, option).length === 0));
});

test("someone Charmed can't put Hunter's Mark on the charmer", () => {
  const start = onTurnOf(fight(['thalion C3'], ['bandit F3', 'bandit F5']), 'thalion');
  const charmed = under(start, 'thalion', 'charmed', 'bandit-1');
  const mark = (state, target) => whyNot(state, { action: { type: 'cast', id: 'thalion', spell: 'hunters-mark', targets: [target] } });
  assert.deepEqual(mark(start, 'bandit-1'), []);
  assert.match(mark(charmed, 'bandit-1').join(), /has charmed/);
  assert.deepEqual(mark(charmed, 'bandit-2'), []);
});

test("a Charmed witch can't curse the charmer", () => {
  const start = onTurnOf(fight(['ailsa-kit C3'], ['bandit E3', 'bandit E5']), 'ailsa-kit');
  const curses = (state, target) => legalOptions(state).filter((o) => o.action.type === 'feature' && o.target === target).length;
  assert.ok(curses(start, 'bandit-1') > 0);
  const charmed = under(start, 'ailsa-kit', 'charmed', 'bandit-1');
  assert.equal(curses(charmed, 'bandit-1'), 0);
  assert.equal(curses(charmed, 'bandit-2'), curses(start, 'bandit-2'));
});

test('the tactics play on when their best target has charmed them', () => {
  for (const who of ['ailsa-kit', 'karzith', 'thalion']) {
    const start = under(onTurnOf(fight([`${who} C3`], ['bandit F3']), who), who, 'charmed', 'bandit');
    const option = decide(start);
    assert.deepEqual(whyNot(start, option), [], who);
    assert.notEqual(option.target, 'bandit');
  }
});

// --- Frightened (p. 182, D91) ---------------------------------------------------------------------

test('Frightened counts while nothing blocks the line to the source of fear, or by the setting only while it is seen', () => {
  const scared = (settings, ...changes) => {
    const start = onTurnOf(fight(['bandit C3'], ['zombie D3', 'wolf H3'], { changes: settings }), 'bandit');
    return changes.reduce((state, change) => changed(state, change), under(start, 'bandit', 'frightened', 'wolf'));
  };
  const seen = { 'frightened.sight': 'seen' };
  assert.equal(roll(scared({}), 'Scimitar', 'zombie').mode, 'disadvantage');
  assert.equal(roll(scared(seen, has('wolf', 'invisible')), 'Scimitar', 'zombie').mode, undefined);
  assert.equal(roll(scared({}, has('wolf', 'invisible')), 'Scimitar', 'zombie').mode, 'disadvantage');
  const check = (state) => {
    const view = engine.encounterCombatant(state.encounter, 'bandit', context(state));
    return engine.rollAbilityCheck(view, { skill: 'athletics' }, 10, { rng: { int: () => 10 } }).roll.mode;
  };
  assert.equal(check(scared({})), 'disadvantage');
  assert.equal(check(scared(seen, has('bandit', 'blinded'))), 'normal');
  assert.equal(check(scared({}, has('bandit', 'blinded'))), 'disadvantage');
});

// --- Blinded with Blindsight (p. 177, D90) --------------------------------------------------------

test('Blinded counts for someone with Blindsight too, unless the setting says otherwise', () => {
  const modes = (settings) => {
    const start = (who) => onTurnOf(fight(['animated-armor C3'], ['berserker D3'], { changes: settings }), who, has('animated-armor', 'blinded'));
    return [roll(start('animated-armor'), 'Slam', 'berserker').mode, roll(start('berserker'), 'Greataxe', 'animated-armor').mode];
  };
  assert.deepEqual(modes({}), ['disadvantage', 'advantage']);
  assert.deepEqual(modes({ 'blindsight.blinded': 'ignores_blinded' }), [undefined, undefined]);
});

// --- Petrified (p. 186) ---------------------------------------------------------------------------

test("a Petrified character can't be Poisoned", () => {
  const poison = (...conditions) => {
    const start = onTurnOf(fight(['fighter C3'], ['bandit D3']), 'fighter', (copy) => { copy.characters.fighter.state.conditions.push(...conditions); });
    return act(start, { type: 'effects', id: 'fighter', actions: [{ type: 'add_condition', condition: 'poisoned' }] }).characters.fighter.state.conditions;
  };
  assert.deepEqual(poison(), ['poisoned']);
  assert.deepEqual(poison('petrified'), ['petrified']);
});

// --- Redirect Attack (pp. 186 and 290) --------------------------------------------------------------

const boss = (...conditions) => (_, get) => { get('goblin-warrior').conditions.push(...conditions); };
const takeIt = (state) => applyOption(state, legalOptions(state).find(({ id }) => id === 'use:goblin-warrior'));

test('a hit redirected onto a Paralyzed ally within 5 feet is a Critical Hit', () => {
  const critical = (...conditions) => {
    const start = onTurnOf(fight(['bandit C3'], ['goblin-boss D3', 'goblin-warrior E3'], { changes: { 'redirect.timing': 'after_hit' } }), 'bandit', boss(...conditions));
    const asked = strike(withDice(start, [20, 14], [6, 3], [6, 4]), 'Scimitar', 'goblin-boss').state;
    const [attack] = only(takeIt(asked).events, 'attack');
    assert.deepEqual([attack.target, attack.hit], ['goblin-warrior', true]);
    return Boolean(attack.critical);
  };
  assert.equal(critical('paralyzed'), true);
  assert.equal(critical(), false);

  // The same for a spell attack: Thorn Whip from beside the Boss.
  const whip = (...conditions) => {
    const start = onTurnOf(fight(['ailsa-kit C3'], ['goblin-boss D3', 'goblin-warrior E3'], { changes: { 'redirect.timing': 'after_hit' } }), 'ailsa-kit', boss(...conditions));
    const cast = legalOptions(start).find(({ action, target }) => action.spell === 'thorn-whip' && target === 'goblin-boss');
    const [attack] = only(takeIt(applyOption(withDice(start, [20, 15]), cast).state).events, 'attack');
    assert.deepEqual([attack.target, attack.hit], ['goblin-warrior', true]);
    return Boolean(attack.critical);
  };
  assert.equal(whip('paralyzed'), true);
  assert.equal(whip(), false);
});
