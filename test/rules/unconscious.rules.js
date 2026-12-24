// "While you have the Unconscious condition ... you drop whatever you're holding" (SRD 5.2.1,
// page 191). Weapons come back on the creature's next turn, as after Command's "Drop" (D41), and a
// Shield never goes (D42).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { calmly, changed, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';

const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } };
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), structuredClone(FRESH));
    change(copy, get);
  });
const take = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  assert.ok(found, `${id} isn't an option`);
  return calmly(state, found).state;
};
const conditions = (state, id) => viewOf(state, id).conditions;
/** The start of someone's turn, after the turn of the creature before it. */
const turnOf = (state, who, before) => {
  const last = later(state, before, (copy) => {
    copy.encounter.order = [before, who, ...copy.encounter.order.filter((id) => ![before, who].includes(id))];
    copy.encounter.turn = 0;
  });
  return calmly(last, legalOptions(last).find(({ id }) => id === 'end-turn')).state;
};
/** The names of the weapon attacks it could make as an Opportunity Attack on someone walking away. */
const opportunities = (state, mover, to) => {
  const asked = applyOption(later(state, mover), legalOptions(later(state, mover)).find((o) => o.to === to)).state;
  return legalOptions(asked).map(({ id }) => id);
};

/** Halvard is hit down to 0 Hit Points by the Berserker, and Karzith heals him. */
function healed() {
  const start = onTurnOf(fight(['halvard C3', 'karzith A3'], ['berserker D3']), 'berserker', (copy) => {
    copy.characters.halvard.state.hp.current = 1;
    copy.characters.halvard.state.heroic_inspiration = false;
    copy.characters.karzith.state.heroic_inspiration = false;
  });
  const down = calmly(withDice(start, [20, 17], [12, 6]), legalOptions(start).find((o) => o.action.attack === 'Greataxe' && o.target === 'halvard')).state;
  assert.ok(conditions(down, 'halvard').includes('unconscious'));
  const up = take(later(down, 'karzith'), 'spell:healing-word:halvard');
  assert.ok(!conditions(up, 'halvard').includes('unconscious'));
  return { start, down, up };
}

test('a character who falls to 0 Hit Points drops its weapons, and healing doesn\'t give them back', () => {
  const { start, down, up } = healed();
  assert.deepEqual([start.dropped ?? [], down.dropped, up.dropped], [[], ['halvard'], ['halvard']]);
  assert.ok(opportunities(start, 'berserker', 'F3').includes('opportunity:Greatsword'));
  assert.ok(!opportunities(up, 'berserker', 'F3').includes('opportunity:Greatsword'));
});

test('it takes a weapon up again on its next turn', () => {
  const { up } = healed();
  const next = turnOf(up, 'halvard', 'karzith');
  assert.deepEqual([next.dropped, next.hands.halvard], [[], { held: [], left: 1, fired: [] }]);
  assert.ok(legalOptions(next).some((o) => o.action.attack === 'Greatsword'));
});

test('a sleeping monster drops its weapons and is without them when it is woken', () => {
  const start = later(fight(['halvard C3'], ['bandit-captain D3', 'bandit E3']), 'bandit', (_, get) => { get('bandit-captain').conditions = ['unconscious', 'prone']; });
  const asleep = endTurn(start).state;
  assert.deepEqual(asleep.dropped, ['bandit-captain']);
  const awake = later(asleep, 'halvard', (_, get) => { get('bandit-captain').conditions = ['prone']; });
  // No Parry either, because that needs a weapon in hand.
  const asks = (state) => strike(withDice(state, [20, 15], [20, 15]), 'Greatsword', 'bandit-captain').state.encounter.pending?.kind;
  assert.equal(asks(changed(awake, (copy) => { copy.dropped = []; })), 'parry');
  assert.notEqual(asks(awake), 'parry');
  const captain = later(asleep, 'bandit-captain', (_, get) => { get('bandit-captain').conditions = ['prone']; });
  assert.match(whyNot(captain, { action: { type: 'attack', id: 'bandit-captain', attack: 'Scimitar', target: 'halvard' } }).join(), /dropped/);
});

test('someone asleep on its own turn picks nothing up', () => {
  const start = later(fight(['halvard C3'], ['bandit D3', 'tough E3']), 'halvard', (_, get) => { get('bandit').conditions = ['unconscious', 'prone']; });
  assert.deepEqual(turnOf(start, 'bandit', 'halvard').dropped, ['bandit']);
});

test('the Shield stays on, and natural weapons can\'t be dropped', () => {
  const start = later(fight(['karzith C3'], ['zombie D3', 'goblin-warrior E3', 'bandit L3']), 'karzith', (_, get) => {
    for (const id of ['zombie', 'goblin-warrior']) get(id).conditions = ['unconscious', 'prone'];
  });
  const { state } = endTurn(start);
  assert.equal(viewOf(state, 'goblin-warrior').armor_class, 15);
  const up = later(state, 'zombie', (_, get) => { get('zombie').conditions = []; });
  assert.ok(legalOptions(up).some((o) => o.action.attack === 'Slam'));
});
