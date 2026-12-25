// P06: conditions, saves, Concentration, sight, and what changes rolls or AC for a while.
// Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { parseSquare } from '../../src/core/grid.js';
import { applyOption, context, legalOptions, restoreFight, whyNot } from '../../src/rules/fight.js';
import { canReact, canSee } from '../../src/rules/senses.js';
import { attack, changed, content, endTurn, fight, homebrew, onTurnOf, strike, withDice, withDiceIn } from './arena.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const answer = (state, id) => applyOption(state, legalOptions(state).find((o) => o.id === id));
const has = (id, ...conditions) => (_, get) => get(id).conditions.push(...conditions);
/** The state after an action of the engine that no option gives, such as an effect. */
const act = (state, action, from = content) =>
  changed(state, (copy) => {
    const next = engine.applyEncounterAction(state.encounter, action, { ...context(state), rng: { int: (min) => min } });
    copy.encounter = next.encounter;
    for (const id in next.states) copy.characters[id].state = next.states[id];
  }, from);
/** Without Heroic Inspiration, which would stop a failed save to ask about it. */
const plain = (state, from = content) =>
  changed(state, (copy) => { for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false; }, from);
const cast = (state, spell, targets, more = {}) =>
  applyOption(state, { action: { type: 'cast', id: 'cleric', spell, targets, ...more } });

// --- Concentration (p. 179) -------------------------------------------------------------------------

const holding = (from = content) => {
  const start = onTurnOf(fight(['cleric C3'], ['bandit D3', 'bandit H3'], { from }), 'cleric', () => {}, from);
  return cast(withDiceIn(from, start, [20, 1]), 'hold-person', ['bandit-1']).state;
};

test('a second Concentration spell ends the first, and what it did', () => {
  const first = holding();
  assert.equal(first.characters.cleric.state.concentration, 'Hold Person');
  assert.deepEqual(at(first, 'bandit-1').conditions, ['paralyzed']);
  // As on the Cleric's next turn, with the Bandit still held.
  const again = onTurnOf(first, 'cleric', (_, get) => {
    get('cleric').used.action = false;
    get('cleric').cast_this_turn.slot = false;
  });
  const { state, events } = cast(again, 'bless', ['cleric']);
  assert.equal(state.characters.cleric.state.concentration, 'Bless');
  assert.deepEqual(at(state, 'bandit-1').conditions, []);
  assert.deepEqual(only(events, 'concentration').map(({ on, ended }) => [on, ended]), [['Bless', 'Hold Person']]);
});

test('a Concentration save after 22 damage is DC 11, and after 9 damage DC 10', () => {
  for (const [amount, dc] of [[22, 11], [9, 10]]) {
    const state = onTurnOf(fight(['ogre C3'], ['bandit E3']), 'ogre', (_, get) => { get('ogre').concentration = 'Hold Person'; });
    const notes = [];
    const rng = { int: () => 10, note: (note) => notes.push(note) };
    engine.applyEncounterAction(state.encounter, { type: 'effects', id: 'ogre', actions: [{ type: 'damage', amount }] }, { ...context(state), rng });
    const save = notes.find(({ kind }) => kind === 'save');
    assert.deepEqual([save.result.ability, save.result.dc, save.why], ['con', dc, 'Concentration']);
  }
});

/** A Cultist Fanatic that holds the Fighter with Hold Person. */
const fanatic = () => {
  const start = onTurnOf(plain(fight(['cultist-fanatic C3', 'bandit H8'], ['fighter D3', 'cleric C4'])), 'cultist-fanatic');
  const hold = legalOptions(start).find(({ action, target }) => action.spell === 'hold-person' && target === 'fighter');
  return applyOption(withDice(start, [20, 1]), hold).state;
};

test('damage that Temporary Hit Points take completely still calls for a Concentration save (D37)', () => {
  for (const [amount, dc] of [[5, 10], [24, 12]]) {
    const state = changed(holding(), (copy) => { copy.characters.cleric.state.hp.temp = 30; copy.characters.cleric.state.heroic_inspiration = false; });
    const notes = [];
    const rng = { int: () => 1, note: (note) => notes.push(note) };
    const { states } = engine.applyEncounterAction(state.encounter, { type: 'effects', id: 'cleric', actions: [{ type: 'damage', amount }] }, { ...context(state), rng });
    assert.equal(notes.find(({ kind }) => kind === 'save').result.dc, dc);
    assert.equal(states.cleric.hp.temp, 30 - amount);
    assert.equal(states.cleric.concentration, null);
  }
});

test('Incapacitated and 0 Hit Points end Concentration, for a character and for a monster', () => {
  const ends = {
    stunned: { type: 'add_condition', condition: 'stunned' },
    'at 0 Hit Points': { type: 'damage', amount: 200 },
  };
  for (const [how, action] of Object.entries(ends)) {
    const cleric = act(holding(), { type: 'effects', id: 'cleric', actions: [action] });
    assert.equal(cleric.characters.cleric.state.concentration, null, `the Cleric, ${how}`);
    assert.deepEqual(at(cleric, 'bandit-1').conditions, [], `held by the Cleric, ${how}`);

    const held = fanatic();
    assert.equal(at(held, 'cultist-fanatic').concentration, 'Hold Person');
    assert.ok(held.characters.fighter.state.conditions.includes('paralyzed'));
    const monster = act(held, { type: 'effects', id: 'cultist-fanatic', actions: [action] });
    assert.equal(at(monster, 'cultist-fanatic').concentration, null, `the Cultist Fanatic, ${how}`);
    assert.ok(!monster.characters.fighter.state.conditions.includes('paralyzed'), `held by the Cultist Fanatic, ${how}`);
  }
});

// --- one slot a turn (p. 105) ----------------------------------------------------------------------------

test('only one spell slot can be spent on a turn', () => {
  const start = holding();
  const refreshed = changed(start, (_, get) => { get('cleric').used.action = false; });
  const second = { action: { type: 'cast', id: 'cleric', spell: 'bless', targets: ['cleric'] } };
  assert.match(whyNot(refreshed, second).join(), /slot/i);
  // A cantrip needs no slot, and the next turn allows one again.
  assert.deepEqual(whyNot(refreshed, { action: { type: 'cast', id: 'cleric', spell: 'sacred-flame', targets: ['bandit-2'] } }), []);
  let state = refreshed;
  do state = endTurn(state).state;
  while (state.encounter.order[state.encounter.turn] !== 'cleric');
  assert.deepEqual(whyNot(state, second), []);
});

// --- conditions (pp. 177-191) ----------------------------------------------------------------------------

const modeOf = (state, name, target) => {
  let { state: next, events } = strike(state, name, target);
  while (next.encounter.pending) ({ state: next, events } = answer(next, 'decline'));
  return only(events, 'attack')[0];
};
const duel = (change = () => {}, where = 'D3') => onTurnOf(fight(['bandit C3'], [`zombie ${where}`]), 'bandit', change);

test('conditions change attack rolls as their entries say', () => {
  const near = {};
  const far = {};
  for (const id of Object.keys(content.catalog.conditions)) {
    near[id] = modeOf(duel(has('zombie', id)), 'Scimitar', 'zombie')?.mode;
    far[id] = modeOf(duel(has('zombie', id), 'H3'), 'Light Crossbow', 'zombie')?.mode;
  }
  const those = (modes, mode) => Object.keys(modes).filter((id) => modes[id] === mode).sort();
  // The trance of Feign Death includes Blinded (P35).
  assert.deepEqual(those(near, 'advantage'), ['blinded', 'feigned-death', 'paralyzed', 'petrified', 'prone', 'restrained', 'stunned', 'unconscious']);
  // Unconscious includes Prone, which cancels it out from afar.
  assert.deepEqual(those(far, 'advantage'), ['blinded', 'feigned-death', 'paralyzed', 'petrified', 'restrained', 'stunned']);
  assert.deepEqual(those(near, 'disadvantage'), ['invisible']);
  assert.deepEqual(those(far, 'disadvantage'), ['invisible', 'prone']);
});

test('a creature that is Incapacitated, or has a condition that includes it, can only end its turn', () => {
  for (const id of ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious']) {
    const options = legalOptions(duel(has('bandit', id)));
    assert.ok(options.every(({ kind }) => kind === 'end-turn' || kind === 'move'), id);
    assert.equal(canReact(duel(has('bandit', id)), 'bandit'), false, id);
  }
  for (const [id, mode] of [['blinded', 'disadvantage'], ['poisoned', 'disadvantage'], ['prone', 'disadvantage'], ['restrained', 'disadvantage'], ['frightened', 'disadvantage'], ['invisible', 'advantage'], ['charmed', undefined], ['deafened', undefined]]) {
    assert.equal(modeOf(duel(has('bandit', id)), 'Scimitar', 'zombie').mode, mode, id);
  }
});

test('a Paralyzed creature is hit critically from within 5 feet only, and fails Strength and Dexterity saves (p. 186)', () => {
  const hit = modeOf(withDice(duel(has('zombie', 'paralyzed')), [20, 12], [20, 12], [6, 3], [6, 3]), 'Scimitar', 'zombie');
  assert.deepEqual([hit.d20, hit.critical], [12, true]);
  const shot = modeOf(withDice(duel(has('zombie', 'paralyzed'), 'H3'), [20, 12], [20, 12]), 'Light Crossbow', 'zombie');
  assert.deepEqual([shot.hit, shot.critical], [true, undefined]);
  const state = duel(has('zombie', 'paralyzed'));
  const view = engine.encounterCombatant(state.encounter, 'zombie', context(state));
  for (const ability of ['str', 'dex', 'con', 'int', 'wis', 'cha']) {
    const save = engine.rollSavingThrow(view, ability, 1, { rng: { int: () => 20 } });
    assert.equal(save.success, !['str', 'dex'].includes(ability), ability);
  }
});

test('a Petrified creature resists all damage and can not be Poisoned (p. 186)', () => {
  const state = duel(has('zombie', 'petrified'));
  const hurt = act(state, { type: 'effects', id: 'zombie', actions: [{ type: 'damage', amount: 9 }] });
  assert.equal(at(hurt, 'zombie').hp, at(state, 'zombie').hp - 4);
  const bandit = duel(has('bandit', 'petrified'));
  assert.deepEqual(at(act(bandit, { type: 'effects', id: 'bandit', actions: [{ type: 'add_condition', condition: 'poisoned' }] }), 'bandit').conditions, ['petrified']);
});

test("a Charmed creature can't attack its charmer, and can attack others (p. 178)", () => {
  const start = onTurnOf(fight(['bandit C3'], ['zombie D3', 'zombie C4']), 'bandit');
  const charmed = act(start, { type: 'effects', id: 'bandit', source: 'zombie-1', label: 'Charm', actions: [{ type: 'add_condition', condition: 'charmed' }] });
  assert.throws(() => attack(charmed, 'Scimitar', 'zombie-1'));
  assert.ok(attack(charmed, 'Scimitar', 'zombie-2'));
  assert.match(whyNot(charmed, attack(start, 'Scimitar', 'zombie-1'))[0], /has charmed/);
});

// --- sight ---------------------------------------------------------------------------------------------

test('Invisible helps only against someone who can not see you (p. 184)', () => {
  // The Giant Bat has Blindsight 120 feet.
  const start = onTurnOf(fight(['bandit C3'], ['giant-bat D3', 'zombie C4']), 'bandit', has('bandit', 'invisible'));
  assert.equal(canSee(start, 'giant-bat', 'bandit'), true);
  assert.equal(canSee(start, 'zombie', 'bandit'), false);
  assert.equal(modeOf(start, 'Scimitar', 'giant-bat').mode, undefined);
  assert.equal(modeOf(start, 'Scimitar', 'zombie').mode, 'advantage');
  assert.equal(canSee(onTurnOf(start, 'zombie', has('giant-bat', 'blinded')), 'giant-bat', 'zombie'), true, 'Blindsight works while Blinded');
  assert.equal(canSee(onTurnOf(start, 'zombie', has('zombie', 'blinded')), 'zombie', 'giant-bat'), false);
});

const smoke = (...names) => (copy) => {
  const squares = names.map(parseSquare).map(({ x, y }) => `${x},${y}`);
  copy.map.clouds = [{ squares, level: 'heavy', magical: false }];
};

test('Frightened hinders only while the source is in line of sight (p. 182)', () => {
  const start = onTurnOf(fight(['bandit C3'], ['zombie D3', 'wolf H3']), 'bandit');
  const scared = act(start, { type: 'effects', id: 'bandit', source: 'wolf', label: 'Howl', actions: [{ type: 'add_condition', condition: 'frightened' }] });
  assert.equal(modeOf(scared, 'Scimitar', 'zombie').mode, 'disadvantage');
  const hidden = changed(scared, smoke('F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'));
  assert.equal(canSee(hidden, 'bandit', 'wolf'), false);
  assert.equal(modeOf(hidden, 'Scimitar', 'zombie').mode, undefined);
});

test('a spell for "a creature you can see" needs just that (Hold Person, p. 141)', () => {
  const start = onTurnOf(fight(['cleric C3'], ['bandit H3']), 'cleric');
  const hold = { action: { type: 'cast', id: 'cleric', spell: 'hold-person', targets: ['bandit'] } };
  assert.deepEqual(whyNot(start, hold), []);
  assert.match(whyNot(changed(start, has('bandit', 'invisible')), hold).join(), /can't see/);
  assert.match(whyNot(changed(start, smoke('H3')), hold).join(), /can't see/);
  assert.ok(!legalOptions(changed(start, smoke('H3'))).some((o) => o.action.spell === 'hold-person'));
});

// --- for a while -------------------------------------------------------------------------------------------

// The spells themselves come with P07. Here effects are given to a few of them, to test the building
// blocks. Bless (p. 113) and Bane (p. 112) do what their text says, and the others are made up.
const from = homebrew({
  spells: {
    bless: { targets: 3, modifiers: [{ rolls: ['attack', 'save'], dice: '1d4' }] },
    bane: { targets: 3, save: { ability: 'cha' }, modifiers: [{ on: 'failed_save', rolls: ['attack', 'save'], dice: '1d4', sign: 'subtract' }] },
    aid: { targets: 3, modifiers: [{ ac: 2 }, { speed: 10 }] },
    'hold-person': { area: { shape: 'sphere', size: 20 }, zone: { triggers: [], obscures: 'heavy' } },
  },
});
const party = () => onTurnOf(fight(['cleric C3', 'fighter C4'], ['bandit D4', 'bandit H3'], { from }), 'cleric', () => {}, from);
const turnOf = (state, id) => onTurnOf(state, id, () => {}, from);

test('a die is added to attack rolls and saves while Bless lasts, and shown in the log', () => {
  const { state, events } = cast(party(), 'bless', ['cleric', 'fighter']);
  assert.deepEqual(only(events, 'effect').map(({ who, effect, gained }) => [who, effect, gained]), [['cleric', 'Bless', true], ['fighter', 'Bless', true]]);
  const [roll] = only(strike(withDiceIn(from, turnOf(state, 'fighter'), [20, 9], [4, 3]), 'Greatsword', 'bandit-1').events, 'attack');
  const extra = roll.mods.find(({ source }) => source === 'Bless');
  assert.deepEqual([extra.value, extra.dice], [3, [3]]);
  assert.equal(roll.total, 9 + roll.mods.reduce((sum, { value }) => sum + value, 0));
  const view = engine.encounterCombatant(state.encounter, 'fighter', context(state));
  const dice = [10, 4];
  assert.equal(engine.rollSavingThrow(view, 'wis', 10, { rng: { int: () => dice.shift() } }).total, 14 + view.saving_throws.wis);
  // Without Concentration it is gone.
  const lost = act(state, { type: 'effects', id: 'cleric', actions: [{ type: 'set_concentration', spell: null }] }, from);
  assert.deepEqual(lost.encounter.marks, []);
});

test('Bane takes a die away from whoever fails the save, for ten rounds at most', () => {
  let { state } = cast(withDiceIn(from, plain(party(), from), [20, 1], [20, 20]), 'bane', ['bandit-1', 'bandit-2']);
  assert.deepEqual(state.encounter.marks.map(({ on }) => on), ['bandit-1']);
  const [roll] = only(strike(withDiceIn(from, turnOf(state, 'bandit-1'), [20, 15], [4, 2]), 'Scimitar', 'cleric').events, 'attack');
  assert.equal(roll.total, 15 + 3 - 2);
  const events = [];
  state = turnOf(state, 'cleric');
  for (let turns = 0; turns < 4 * 10; turns++) {
    assert.equal(state.encounter.marks.length, 1, `turn ${turns}`);
    const done = endTurn(state);
    events.push(...done.events);
    ({ state } = done);
  }
  assert.deepEqual(state.encounter.marks, []);
  assert.deepEqual(only(events, 'effect').map(({ who, gained }) => [who, gained]), [['bandit-1', false]]);
});

test('AC and Speed can change for a while, and the same effect twice counts once', () => {
  const start = party();
  const view = (state) => engine.encounterCombatant(state.encounter, 'fighter', context(state));
  const { state } = cast(start, 'aid', ['fighter']);
  assert.equal(view(state).armor_class, view(start).armor_class + 2);
  const steps = (s) => Math.max(...legalOptions(turnOf(s, 'fighter')).filter((o) => o.feet).map((o) => o.feet));
  assert.equal(steps(state), steps(start) + 10);
  const twice = act(state, { type: 'modify', id: 'fighter', source: 'bandit-1', label: 'Aid', modifiers: [{ ac: 2 }], rounds: 1 }, from);
  assert.equal(view(twice).armor_class, view(start).armor_class + 2);
  const bark = act(start, { type: 'modify', id: 'cleric', source: 'cleric', label: 'Bark', modifiers: [{ ac_min: 16 }], rounds: 1 }, from);
  assert.equal(engine.encounterCombatant(bark.encounter, 'cleric', context(bark)).armor_class, 16);
});

test('Advantage or Disadvantage can last too, on some rolls or against a creature', () => {
  const modify = (state, id, modifier) => act(state, { type: 'modify', id, source: 'cleric', label: 'Sign', modifiers: [modifier], until: { at: 'end', of: 'fighter' } }, from);
  const start = turnOf(party(), 'fighter');
  const hinder = modify(start, 'fighter', { rolls: ['attack'], mode: 'disadvantage' });
  assert.equal(modeOf(hinder, 'Greatsword', 'bandit-1').mode, 'disadvantage');
  assert.equal(modeOf(modify(start, 'bandit-1', { rolls: ['attack'], mode: 'advantage', against: true }), 'Greatsword', 'bandit-1').mode, 'advantage');
  const calm = modify(start, 'fighter', { rolls: ['save'], abilities: ['wis'], mode: 'advantage' });
  const view = engine.encounterCombatant(calm.encounter, 'fighter', context(calm));
  const modes = ['wis', 'dex'].map((ability) => engine.rollSavingThrow(view, ability, 10, { rng: { int: () => 10 } }).roll.mode);
  assert.deepEqual(modes, ['advantage', 'normal']);
});

test('an area can fill the map with fog for as long as it lasts, and be saved with the fight', () => {
  const start = party();
  assert.equal(canSee(start, 'cleric', 'bandit-2'), true);
  const { state } = cast(start, 'hold-person', [], { area: { point: { x: 7, y: 3 } } });
  assert.equal(state.map.clouds.length, 1);
  assert.equal(canSee(state, 'cleric', 'bandit-2'), false);
  assert.equal(canSee(start, 'cleric', 'bandit-2'), true, 'the old state is as it was');
  assert.equal(canSee(restoreFight(JSON.parse(JSON.stringify(state)), from), 'cleric', 'bandit-2'), false);
  const gone = act(state, { type: 'effects', id: 'cleric', actions: [{ type: 'set_concentration', spell: null }] }, from);
  assert.deepEqual(applyOption(gone, legalOptions(gone).at(-1)).state.map.clouds, []);
});
