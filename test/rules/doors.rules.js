// Opening doors during a fight (SRD 5.2.1 pages 11 to 13). Needs the engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, follow, legalOptions, observe, whyNot } from '../../src/rules/fight.js';
import { opensDoors } from '../../src/rules/doors.js';
import { readableLog } from '../../src/log/readable.js';
import { drawnMap } from '../core/drawn-map.js';
import { attack, content, endTurn, fight, onTurnOf } from './arena.js';
import { hero } from './heroes.js';

const rogue = (level) => hero('rogue', level);

/** Two rooms with a wall between columns D and E, and doors in it at the rows given. */
const rooms = (doors, extra = {}) => {
  const id = `rooms-${content.maps.size}`;
  const gaps = doors.map(({ row }) => row - 1);
  const walls = [0, 1, 2, 3, 4, 5].filter((y) => !gaps.includes(y)).map((y) => ({ from: [4, y], to: [4, y + 1], blocks: ['move', 'sight'] }));
  content.maps.set(id, { ...drawnMap(Array(6).fill('........').join('\n'), { walls, ...extra }), id, doors: doors.map(({ row, state = 'closed' }) => ({ from: [4, row - 1], to: [4, row], state })) });
  return id;
};
const opens = (state) => legalOptions(state).filter(({ kind }) => kind === 'door');
const start = (left, right, doors, more) => {
  const state = fight(left, right, { map: rooms(doors), ...more });
  return onTurnOf(state, state.encounter.combatants[0].id);
};
const goes = (state, to) => legalOptions(state).find(({ kind, to: at }) => kind === 'move' && at === to);

test('a closed door opens for free in the middle of a move, and then it can be walked and seen through', () => {
  let state = start(['bandit A3'], ['bandit H3'], [{ row: 3 }]);
  assert.deepEqual(opens(state), [], 'too far away');
  assert.equal(goes(state, 'E3'), undefined);
  state = applyOption(state, goes(state, 'D3')).state;
  const [option] = opens(state);
  assert.equal(option.cost, 'free');
  assert.equal(option.label, 'Open the door between D3 and E3');
  const before = JSON.stringify(state);
  const { state: after, events } = applyOption(state, option);
  assert.equal(JSON.stringify(state), before, 'a state never changes');
  assert.deepEqual(events.map(({ type, who, door, state: now }) => ({ type, who, door, now })), [{ type: 'door', who: 'bandit-1', door: 0, now: 'open' }]);
  assert.ok(goes(after, 'F3'), 'the rest of its movement');
  assert.equal(goes(after, 'H3'), undefined);
  assert.deepEqual(opens(after), []);
  assert.deepEqual(whyNot(after, option), ['That door is open already.']);
  assert.equal(after.encounter.combatants[0].used.action, false);
  assert.equal(observe(after, 'left').creatures[1].seen, true);
  assert.equal(observe(state, 'left').creatures[1].seen, false);
  assert.ok(legalOptions(after).some(({ kind, target }) => kind === 'attack' && target), 'it can shoot through');
  assert.match(readableLog([...state.opening, ...fight(['bandit A3'], ['bandit H3']).opening, ...events]), /opens the door between D3 and E3/);
});

test('a locked door stays shut for everyone', () => {
  const state = start(['bandit D3'], ['bandit H3'], [{ row: 3, state: 'locked' }]);
  assert.deepEqual(opens(state), []);
  assert.equal(goes(state, 'E3'), undefined);
  assert.deepEqual(whyNot(state, { action: { type: 'open', id: state.encounter.combatants[0].id, door: 0, free: true } }), ['That door is locked.']);
});

test('a second door in the same turn takes the Utilize action, and the next turn has a free one again', () => {
  let state = start(['bandit D3'], ['bandit H3'], [{ row: 3 }, { row: 4 }, { row: 2 }]);
  state = applyOption(state, opens(state)[0]).state;
  const [second] = opens(state);
  assert.equal(second.cost, 'action');
  assert.deepEqual(whyNot(state, { action: { ...second.action, free: true } }), ['Bandit 1 has used its free interaction this turn.']);
  state = applyOption(state, second).state;
  assert.equal(state.encounter.combatants[0].used.action, true);
  assert.deepEqual(opens(state), [], 'no action left for a third');
  state = endTurn(endTurn(state).state).state;
  assert.equal(opens(state)[0].cost, 'free');
});

test('drawing another weapon and opening a door are the same free interaction', () => {
  const state = start(['fighter D3'], ['bandit C3', 'bandit H3'], [{ row: 3 }]);
  const names = [...new Set(legalOptions(state).filter(({ kind, action }) => kind === 'attack' && action.type === 'attack').map(({ action }) => action.attack))];
  const opened = applyOption(state, opens(state)[0]).state;
  assert.equal(opened.hands.fighter.left, 0);
  // Each attack of the Attack action brings a change of weapon of its own (page 177), but not a door.
  const target = state.encounter.combatants[1].id;
  const struck = applyOption(state, attack(state, names[0], target)).state;
  const both = applyOption(struck, opens(struck)[0]).state;
  assert.equal(both.hands.fighter.left, 1);
  assert.equal(both.handled, 'fighter');
});

test('a door opens from beside it only, and not through a wall', () => {
  assert.equal(opens(start(['bandit D2'], ['bandit H3'], [{ row: 3 }])).length, 1, 'diagonally beside it');
  assert.equal(opens(start(['bandit C3'], ['bandit H3'], [{ row: 3 }])).length, 0);
  const id = rooms([{ row: 3 }]);
  content.maps.get(id).walls.push({ from: [3, 2], to: [4, 2], blocks: ['move', 'sight'] });
  const state = fight(['bandit D2'], ['bandit H3'], { map: id });
  assert.equal(opens(onTurnOf(state, state.encounter.combatants[0].id)).length, 0);
});

test('a big creature opens both halves of a double door', () => {
  let state = start(['ogre C3'], ['bandit H3'], [{ row: 3 }, { row: 4 }]);
  assert.deepEqual(opens(state).map(({ cost }) => cost), ['free', 'free']);
  state = applyOption(state, opens(state)[0]).state;
  assert.equal(goes(state, 'E3'), undefined, 'half of it is too narrow');
  state = applyOption(state, opens(state)[0]).state;
  assert.ok(goes(state, 'E3'));
});

test('who can open a door: hands or wits, or everyone with the setting', () => {
  const can = (use, changes) => {
    const state = fight([`${use} A1`], ['bandit H3'], { map: rooms([{ row: 3 }]), changes });
    return opensDoors(state, state.encounter.combatants[0].id);
  };
  for (const use of ['bandit', 'fighter', 'goblin-warrior', 'ogre', 'zombie', 'skeleton', 'stone-golem', 'iron-golem', 'animated-armor', 'ape', 'troll']) assert.equal(can(use), true, use);
  for (const use of ['wolf', 'brown-bear', 'basilisk', 'black-pudding', 'swarm-of-rats', 'swarm-of-crawling-claws', 'owlbear', 'animated-flying-sword', 'warhorse-skeleton']) assert.equal(can(use), false, use);
  assert.equal(can('wolf', { 'doors.who': 'anyone' }), true);
  const wolf = start(['wolf D3'], ['bandit H3'], [{ row: 3 }]);
  assert.deepEqual(opens(wolf), []);
});

/** The first creature with some of its turn spent. */
const spend = (state, { moved, action }) => {
  const encounter = structuredClone(state.encounter);
  const [me] = encounter.combatants;
  if (moved !== undefined) me.moved = moved;
  if (action) me.used.action = true;
  return follow({ ...state, encounter }, state);
};

test('the free opening is part of a move or an action, so it is gone when both are', () => {
  const state = start(['bandit D3'], ['bandit H3'], [{ row: 3 }]);
  const door = { action: { type: 'open', id: 'bandit-1', door: 0, free: true } };
  assert.deepEqual(opens(spend(state, { action: true })).map(({ cost }) => cost), ['free'], 'on its move');
  assert.deepEqual(opens(spend(state, { moved: 30 })).map(({ cost }) => cost), ['free'], 'with its action');
  const spent = spend(state, { moved: 30, action: true });
  assert.deepEqual(opens(spent), []);
  assert.deepEqual(whyNot(spent, door), ['Bandit 1 has no move or action left to open a door in.']);
});

test('after a Dash there is movement again to open a door in', () => {
  const state = spend(start(['bandit D3'], ['bandit H3'], [{ row: 3 }]), { moved: 30 });
  const dash = legalOptions(state).find(({ action }) => action.type === 'dash');
  const after = applyOption(state, dash).state;
  assert.deepEqual(opens(after).map(({ cost }) => cost), ['free']);
});

test('Fast Hands: a Thief opens a second door as a Bonus Action (page 64)', () => {
  const thief = (level) => {
    let state = start([`${rogue(level)} D3`], ['bandit H3'], [{ row: 3 }, { row: 4 }, { row: 2 }]);
    state = applyOption(state, opens(state)[0]).state;
    return state;
  };
  const state = thief(3);
  assert.deepEqual([...new Set(opens(state).map(({ cost }) => cost))], ['bonus_action', 'action']);
  const quick = opens(state).find(({ cost }) => cost === 'bonus_action');
  const after = applyOption(state, quick).state;
  assert.deepEqual([after.encounter.combatants[0].used.action, after.encounter.combatants[0].used.bonus_action], [false, true]);
  assert.deepEqual(opens(after).map(({ cost }) => cost), ['action'], 'the third door');
  assert.deepEqual(opens(spend(state, { action: true })).map(({ cost }) => cost), ['bonus_action', 'bonus_action']);
  const younger = thief(2);
  assert.ok(opens(younger).every(({ cost }) => cost === 'action'));
  assert.equal(whyNot(younger, { action: { ...opens(younger)[0].action, bonus_action: true } }).length, 1);
});
