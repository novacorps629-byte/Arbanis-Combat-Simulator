// The lines of the build kit (witch_build_kit_rules.md V4, parts 4 to 8) that witch.rules.js and
// p08-corrections.rules.js don't check, for what the level 3 witch has.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { calmly, changed, endTurn, fight, onTurnOf, optionCalled, withDice } from './arena.js';

const witch = 'ailsa-kit';
const EYE = 'feature:witch:evil-eye';
const LIMBS = 'feature:witch:heavy-limbs';
const FATE = 'feature:witch:marked-fate';
const away = (_, get) => { get('crann').position = { x: 0, y: 11 }; };
const ids = (state) => legalOptions(state).map(({ id }) => id);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const has = (state, id, condition) => viewOf(state, id).conditions.includes(condition);
const only = (events, type) => events.filter((event) => event.type === type);

/** The fight on this creature's turn, with nothing used and nobody inspired. */
const turnOf = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0 });
    change(copy, get);
  });
const take = (state, id, change = {}) => {
  const option = structuredClone(optionCalled(state, id));
  assert.ok(option, `${id} is an option`);
  Object.assign(option.action, change);
  return applyOption(state, option);
};
const walk = (state, id, ...path) => applyOption(state, { action: { type: 'move', id, path } });
const carrying = (item, who = witch) => (copy) => {
  const { inventory } = copy.characters[who].state;
  inventory.push({ ...inventory[0], id: `test-${item}`, item, qty: 1, equipped: false });
};
const spent = (state) => state.characters[witch].state.uses_spent;

// --- curses (part 4) ----------------------------------------------------------------------------

test('a curse is a Bonus Action within 60 feet, without Concentration', () => {
  const state = turnOf(fight([`${witch} C3`], ['tough O3', 'bandit P3']), witch);
  assert.ok(ids(state).includes(`${EYE}:tough`), '60 feet away');
  assert.ok(!ids(state).includes(`${EYE}:bandit`), '65 feet away');
  const cursed = take(withDice(state, [20, 1]), `${EYE}:tough`).state;
  const { used } = at(cursed, witch);
  assert.deepEqual([used.bonus_action, used.action], [true, false]);
  assert.equal(cursed.characters[witch].state.concentration, null);
});

test('a curse is over after a minute, even if every save fails', () => {
  for (const [curse, condition] of [[EYE, 'evil-eye'], [LIMBS, 'heavy-limbs']]) {
    let state = take(withDice(turnOf(fight([`${witch} C3`], ['tough H3']), witch), [20, 1]), `${curse}:tough`).state;
    let turns = 0;
    while (has(state, 'tough', condition)) {
      assert.ok(turns < 12, `${condition} never ends`);
      const own = state.encounter.order[state.encounter.turn] === 'tough';
      if (own) turns++;
      state = endTurn(own ? withDice(state, [20, 1]) : state).state;
    }
    assert.equal(turns, 10, condition);
  }
});

test('Evil Eye leaves Opportunity Attacks alone (D23)', () => {
  const start = turnOf(fight([`${witch} G3`], ['tough H3']), witch, away);
  const cursed = turnOf(take(withDice(start, [20, 1]), `${EYE}:tough`).state, witch);
  const asked = walk(cursed, witch, { x: 5, y: 2 }).state;
  const { events } = applyOption(withDice(asked, [20, 2]), legalOptions(asked).find(({ id }) => id.startsWith('opportunity')));
  const [attack] = only(events, 'attack');
  assert.ok(attack);
  assert.equal(attack.mode, undefined);
});

// --- the familiar (part 5) ----------------------------------------------------------------------

/** The same fight after she commanded Crann, which below level 5 attacks and casts only then. */
const told = (state) => take(turnOf(state, witch), 'feature:witch:command-familiar:crann').state;
test('Crann shrugs off poison, and Ill-Wishing reaches 5 feet', () => {
  const state = turnOf(told(fight([`${witch} C3`], ['tough H3'])), 'crann', (_, get) => { get('crann').position = { x: 6, y: 2 }; });
  const { stat_block: crann } = JSON.parse(readFileSync(new URL('../../content/arbanis/summons/crann.json', import.meta.url), 'utf8'));
  assert.deepEqual([crann.immunities, crann.condition_immunities], [['poison'], ['poisoned']]);
  assert.ok(ids(state).includes('attack:Ill-Wishing:tough'));
  const far = changed(state, (_, get) => { get('crann').position = { x: 5, y: 2 }; });
  assert.ok(!ids(far).includes('attack:Ill-Wishing:tough'), '10 feet away');
});

// --- brews (part 6) -----------------------------------------------------------------------------

test('anyone can drink a brew, and a brew given to a friend beside her heals the friend', () => {
  const start = fight([`${witch} C3`, 'halvard C4', 'karzith C9'], ['tough H3']);
  const hurt = (copy) => { copy.characters.halvard.state.hp.current = 10; };
  const giving = turnOf(start, witch, (copy) => { carrying('healing-draught')(copy); hurt(copy); });
  assert.ok(!ids(giving).includes('feature:healing-draught:karzith'), '30 feet away');
  const given = take(withDice(giving, [4, 3], [4, 2]), 'feature:healing-draught:halvard').state;
  assert.equal(viewOf(given, 'halvard').hp, 16);
  const drinking = turnOf(start, 'halvard', (copy) => { carrying('healing-draught', 'halvard')(copy); hurt(copy); });
  const drunk = take(withDice(drinking, [4, 3], [4, 2]), 'feature:healing-draught:halvard').state;
  assert.equal(viewOf(drunk, 'halvard').hp, 16);
  assert.deepEqual([at(drunk, 'halvard').used.bonus_action, at(drunk, 'halvard').used.action], [true, false]);
  assert.ok(!ids(turnOf(drunk, 'halvard')).some((id) => id.startsWith('feature:healing-draught')), 'the bottle is empty');
});

test('Sleep Dust bursts 10 feet around, and friends in it have to save too', () => {
  const start = turnOf(fight([`${witch} C3`, 'halvard G4'], ['tough H3', 'bandit J3']), witch, (copy, get) => { carrying('sleep-dust')(copy); away(copy, get); });
  const { events } = take(start, 'feature:sleep-dust', { area: { point: { x: 7, y: 3 } } });
  assert.deepEqual(only(events, 'save').map(({ who }) => who).sort(), ['halvard', 'tough']);
});

test('damage wakes a sleeper, and so does an action beside it; Animated Armor never sleeps (D21)', () => {
  const start = turnOf(fight([`${witch} C3`, 'halvard F3'], ['tough H3', 'bandit H4']), witch, carrying('sleep-dust'));
  const asleep = take(withDice(start, [20, 1], [20, 20]), 'feature:sleep-dust', { area: { point: { x: 9, y: 3 } } }).state;
  assert.ok(has(asleep, 'tough', 'unconscious'));
  const wake = turnOf(asleep, 'bandit');
  const woken = take(wake, ids(wake).find((id) => id.startsWith('feature:wake'))).state;
  assert.ok(!has(woken, 'tough', 'unconscious'));
  assert.equal(at(woken, 'bandit').used.action, true);
  const hit = changed(asleep, (_, get) => { get('halvard').position = { x: 6, y: 2 }; });
  const swing = turnOf(hit, 'halvard');
  const { state: hurt, events } = calmly(withDice(swing, [20, 15], [20, 15]), legalOptions(swing).find(({ kind, target }) => kind === 'attack' && target === 'tough'));
  assert.ok(only(events, 'damage').length > 0);
  assert.ok(!has(hurt, 'tough', 'unconscious'));

  const armor = turnOf(fight([`${witch} C3`], ['animated-armor H3']), witch, carrying('sleep-dust'));
  assert.ok(!has(take(withDice(armor, [20, 1]), 'feature:sleep-dust', { area: { point: { x: 7.5, y: 2.5 } } }).state, 'animated-armor', 'unconscious'));
});

test("a Smoke Pot reaches 30 feet, and she can't curse someone she can't see in its smoke", () => {
  const start = turnOf(fight([`${witch} C3`], ['tough H3']), witch, carrying('smoke-pot'));
  const pot = legalOptions(start).find(({ id }) => id === 'feature:smoke-pot');
  const at30 = (x) => whyNot(start, { ...pot, action: { ...pot.action, area: { point: { x, y: 2.5 } } } });
  assert.deepEqual(at30(8.5), []);
  assert.ok(at30(9.5).length > 0, '35 feet');
  const smoky = applyOption(start, { ...pot, action: { ...pot.action, area: { point: { x: 8, y: 3 } } } }).state;
  assert.ok(at(smoky, witch).used.action);
  assert.ok(!ids(turnOf(smoky, witch)).some((id) => id.startsWith(EYE)), 'she has to see whom she curses');
});

// --- charms and Marked Fate (parts 7 and 8) -----------------------------------------------------

test('the Knotted Cord is for enemies, and needs a charge and her Reaction', () => {
  const friend = turnOf(fight([`${witch} C3`, 'halvard D3'], ['tough M3']), 'halvard', away);
  assert.equal(walk(friend, 'halvard', { x: 4, y: 2 }).state.asking.length, 0, 'a friend walks off');
  const cords = (change) => {
    const state = turnOf(fight([`${witch} C3`], ['goblin-warrior D3']), 'goblin-warrior', (copy, get) => { away(copy, get); change(copy, get); });
    return ids(walk(state, 'goblin-warrior', { x: 4, y: 2 }).state).filter((id) => id.startsWith('knotted-cord'));
  };
  assert.deepEqual(cords(() => {}), ['knotted-cord-out:reaction']);
  assert.deepEqual(cords((copy) => { copy.characters[witch].state.uses_spent['witch:charm-charges'] = 3; }), []);
  assert.deepEqual(cords((_, get) => { get(witch).used.reaction = true; }), []);
});

test('Marked Fate is free, within 60 feet, and on an enemy she can see', () => {
  const state = turnOf(fight([`${witch} C3`], ['tough O3', 'bandit P3']), witch);
  assert.ok(ids(state).includes(`${FATE}:tough`));
  assert.ok(!ids(state).includes(`${FATE}:bandit`), '65 feet away');
  const { used } = at(take(state, `${FATE}:tough`).state, witch);
  assert.deepEqual([used.action, used.bonus_action, used.reaction], [false, false, false]);
  const blind = changed(state, (copy) => { copy.characters[witch].state.conditions = ['blinded']; });
  assert.ok(!ids(blind).some((id) => id.startsWith(FATE)));
  assert.equal(spent(take(state, `${FATE}:tough`).state)?.['witch:marked-fate'] ?? 0, 0, 'marking uses nothing up');
});
