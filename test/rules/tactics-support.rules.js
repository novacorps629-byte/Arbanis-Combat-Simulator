// P09: what the rules give the tactics: leaving the map, ruthless creatures, a quicker list of
// options, and what a side can see. Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, isOver, legalOptions, observe, RefusedOption, restoreFight, whyNot } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { changed, content, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';

const take = (state, id) => applyOption(state, legalOptions(state).find((o) => o.id === id));
const canLeave = (state) => legalOptions(state).some(({ id }) => id === 'move:leave');

test('D17: a creature at the edge can leave the map, and its side has fled when nobody is left', () => {
  const state = onTurnOf(fight(['bandit A3', 'bandit C3'], ['ogre H3']), 'bandit-1');
  const { state: after, events } = take(state, 'move:leave');
  assert.ok(events.some(({ type, who, from }) => type === 'left' && who === 'bandit-1' && from === 'A3'));
  assert.ok(!after.encounter.combatants.some(({ id }) => id === 'bandit-1'));
  assert.deepEqual(after.fled, [{ id: 'bandit-1', side: 'left' }]);
  assert.deepEqual(observe(after, 'right').fled, ['bandit-1']);
  assert.equal(isOver(after).over, false);
  const moved = changed(onTurnOf(after, 'bandit-2'), (_, get) => { get('bandit-2').position = { x: 0, y: 5 }; });
  const end = take(moved, 'move:leave');
  assert.deepEqual([end.state.over.winner, end.state.over.reason], ['right', 'fled']);
  assert.match(readableLog([...state.opening, ...events, ...end.events]), /leaves the map[\s\S]*fled/);
});

test('nobody leaves from the middle, through a wall, or without 5 feet of movement', () => {
  assert.ok(canLeave(onTurnOf(fight(['bandit A3'], ['ogre H3']), 'bandit')));
  assert.ok(!canLeave(onTurnOf(fight(['bandit B3'], ['ogre H3']), 'bandit')));
  const stuck = onTurnOf(fight(['bandit A3'], ['ogre H3']), 'bandit', (_, get) => { get('bandit').conditions.push('grappled'); });
  assert.ok(!canLeave(stuck));
  assert.throws(() => applyOption(stuck, { action: { type: 'leave', id: 'bandit' } }), RefusedOption);
});

test('D15: only a creature whose profile is ruthless may attack someone who is down', () => {
  const from = { ...content, profiles: new Map([['cruel', { id: 'cruel', ruthless: true }]]) };
  const about = (profile) => {
    const sides = [{ name: 'left', members: [{ use: 'tough', at: 'C3', profile }] }, { name: 'right', members: [{ use: 'fighter', at: 'D3' }, { use: 'cleric', at: 'S9' }] }];
    const state = onTurnOf(fight([], [], { sides, from }), 'tough', undefined, from);
    return changed(state, (copy) => {
      copy.characters.fighter.state.hp.current = 0;
      copy.characters.fighter.state.conditions = ['unconscious'];
    }, from);
  };
  const hits = (state) => legalOptions(state).some(({ kind, target, action }) => kind === 'attack' && target === 'fighter' && action.type === 'attack');
  assert.equal(hits(about('cruel')), true);
  assert.equal(hits(about(undefined)), false);
  // It stays so in a fight that was saved.
  assert.equal(hits(restoreFight(JSON.parse(JSON.stringify(about('cruel'))), from)), true);
});

test('the quicker list has every option the full one has', () => {
  const lists = (state) => [legalOptions(state), legalOptions(state, { tried: false }), legalOptions(state, { tried: false, moves: false })];
  for (const who of ['fighter', 'cleric', 'ranger', 'goblin-boss']) {
    const [full, quick, still] = lists(onTurnOf(fight(['fighter C3', 'cleric D5', 'ranger C9'], ['goblin-boss E4', 'ogre H4']), who));
    const ids = new Set(quick.map(({ id }) => id));
    assert.deepEqual(full.map(({ id }) => id).filter((id) => !ids.has(id)), [], who);
    assert.ok(!still.some(({ to }) => to));
    assert.deepEqual(still.map(({ id }) => id), quick.filter(({ to }) => !to).map(({ id }) => id));
  }
});

test('what a side learns: damage, who cast, who hurt it, and never a true number', () => {
  let state = onTurnOf(fight(['fighter C3'], ['ogre D3', 'bandit H9']), 'fighter');
  const ogre = (now, side = 'left') => observe(now, side).creatures.find(({ id }) => id === 'ogre');
  for (const secret of ['hp', 'max', 'ac', 'speed', 'strikes', 'hurtBy']) assert.equal(ogre(state)[secret], undefined, secret);
  assert.equal(ogre(state).damage, 0);
  state = strike(withDice(state, [20, 15], [6, 4], [6, 4]), 'Greatsword', 'ogre').state;
  const { damage, acAtMost } = ogre(state);
  assert.ok(damage > 0 && acAtMost > 0 && acAtMost < 40);
  assert.equal(ogre(state, 'right').hurtBy, 'fighter');
});

test('what a creature can do is listed only on its own turn, and only for its side', () => {
  const state = onTurnOf(fight(['fighter C3'], ['ogre D3']), 'fighter');
  assert.ok(observe(state, 'left').can.length > 0);
  assert.deepEqual(observe(state, 'right').can, []);
  assert.deepEqual(observe(endTurn(state).state, 'left').can, []);
  const { does } = observe(state, 'left').can.find(({ id }) => id === 'attack:Greatsword');
  assert.deepEqual([does.roll, does.melee, does.reach, does.damage.dice], ['attack', true, 5, 7]);
});

test('an option may say why it was chosen, and the log keeps it', () => {
  const state = onTurnOf(fight(['fighter C3'], ['ogre D3']), 'fighter');
  const option = legalOptions(state).find(({ id }) => id === 'action:dodge');
  const plain = applyOption(state, option);
  const thinking = { chosen: 'Dodge', score: 1, why: 'a test', next: [] };
  const told = applyOption(state, { ...option, thinking });
  assert.deepEqual(told.events[0].type, 'decision');
  assert.equal(told.events.length, plain.events.length + 1);
  assert.deepEqual(whyNot(state, option), []);
});
