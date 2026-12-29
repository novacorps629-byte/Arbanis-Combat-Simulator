// Two effects that take over the same turn, such as a Command and the Fear spell. The second waits
// until the first is done, with every choice on the way, and doesn't come once the turn is over.
// Found by the balance test (P39): a fight stopped with "Waiting for a decision: use Omen (9)".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from './heroes.js';
import { at, has, only, scene, take } from './spell-scenes.js';

const WITCH = hero('witch', 11);
const FEAR = { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0, flees: true };

/** The witch's turn, just before that of a creature under Fear that may also have a Command to follow. */
const before = (foe, word, change = () => {}) => scene([`${WITCH} C3`], [`${foe} H3`], WITCH, (copy, get) => {
  get('crann').position = { x: 0, y: 11 };
  const { encounter } = copy;
  encounter.order = [WITCH, foe, ...encounter.order.filter((id) => ![WITCH, foe].includes(id))];
  encounter.turn = 0;
  const lasts = { damage: null, by: WITCH, on: foe };
  if (word) encounter.marks.push({ ...lasts, kind: 'commanded', word, label: 'Command', ends: { at: 'end', of: foe, count: 1, skip_current: false } });
  encounter.marks.push({ ...lasts, kind: 'modifier', label: 'Fear', modifier: FEAR, ends: { at: 'start', of: WITCH, count: 10, skip_current: false } });
  copy.characters[WITCH].state.foretold = [9, 9];
  change(copy, get);
});
const runs = (events, who) => only(events, 'move').filter((e) => e.who === who && e.cause !== 'Falling');

test('Grovel under Fear while an Omen waits: the choice comes first, and the turn ends without running', () => {
  const start = before('adult-green-dragon', 'grovel', (_, get) => Object.assign(get('adult-green-dragon'), { altitude: 30, concentration: 'bless' }));
  for (const uses of [true, false]) {
    let asked = 0;
    const { state, events } = take(start, 'end-turn', { yes: ({ label, action }, { encounter }) => {
      if (!/Omen/.test(encounter.pending?.question ?? '')) return false;
      asked++;
      return uses && action.use !== false && /omen/i.test(label);
    } });
    assert.ok(asked > 0, 'the fall can break its Concentration, so she is asked');
    assert.ok(has(state, 'adult-green-dragon', 'prone'));
    assert.deepEqual(runs(events, 'adult-green-dragon'), []);
    assert.notEqual(state.encounter.order[state.encounter.turn], 'adult-green-dragon');
  }
});

test('Grovel, page 116: "has the Prone condition and then ends its turn", so Fear finds no turn to run in', () => {
  const start = before('bandit', 'grovel');
  const { state, events } = take(start, 'end-turn');
  assert.ok(has(state, 'bandit', 'prone'));
  assert.deepEqual(at(state, 'bandit').position, at(start, 'bandit').position);
  assert.deepEqual(only(events, 'stopped'), []);
  assert.notEqual(state.encounter.order[state.encounter.turn], 'bandit');
});

test('Flee under Fear: it runs once, and its turn ends', () => {
  const { state, events } = take(before('bandit', 'flee'), 'end-turn');
  assert.equal(runs(events, 'bandit').length, 1);
  assert.deepEqual(only(events, 'stopped'), []);
  assert.notEqual(state.encounter.order[state.encounter.turn], 'bandit');
});

test('Fear alone still makes it run, and leaves it the rest of its turn', () => {
  const { state, events } = take(before('bandit'), 'end-turn');
  assert.equal(runs(events, 'bandit').length, 1);
  assert.equal(state.encounter.order[state.encounter.turn], 'bandit');
});
