// The tactics and closed doors. Needs the engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawnMap } from '../core/drawn-map.js';
import { content } from '../rules/arena.js';
import { playOut, scene, turn } from './tactics.js';

const shut = (state = 'closed', extra = {}, doors = [[4, 2, 4, 3]]) => {
  const id = `doors-${content.maps.size}`;
  const walls = [0, 1, 3, 4, 5].map((y) => ({ from: [4, y], to: [4, y + 1], blocks: ['move', 'sight'] }));
  content.maps.set(id, { ...drawnMap(Array(6).fill('..........').join('\n'), { walls, ...extra }), id, doors: doors.map(([a, b, c, d]) => ({ from: [a, b], to: [c, d], state })) });
  return id;
};

for (const tactics of ['fast', 'full']) {
  test(`a fighter goes to the door, opens it and attacks behind it (${tactics})`, () => {
    const { events, done } = turn(scene(['fighter B3'], ['bandit F3'], { map: shut() }), tactics);
    assert.ok(events.some(({ type }) => type === 'door'), done.map(({ label }) => label).join('; '));
    assert.ok(events.some(({ type }) => type === 'attack'), done.map(({ label }) => label).join('; '));
  });

  test(`an archer near enough opens the door to see its target (${tactics})`, () => {
    const { events, done } = turn(scene(['ranger B2'], ['bandit H3'], { map: shut() }), tactics);
    assert.ok(events.findIndex(({ type }) => type === 'door') < events.findIndex(({ type }) => type === 'attack') && events.some(({ type }) => type === 'door'), done.map(({ label }) => label).join('; '));
  });

  test(`nobody opens a door while there is someone to fight on this side of it (${tactics})`, () => {
    const { events } = turn(scene(['fighter D3'], ['bandit C3', 'bandit G3'], { map: shut() }), tactics);
    assert.equal(events[0].type === 'door' || events.filter(({ type }) => type === 'decision')[0].chosen.startsWith('Open'), false);
    assert.equal(events.find(({ type }) => type === 'attack').target.startsWith('bandit'), true);
  });
}

test('a locked door keeps both sides apart, and a closed one does not', () => {
  const plays = (state) => playOut(scene(['fighter B3', 'bandit B4'], ['zombie H3', 'bandit H4'], { map: shut(state), changes: { 'limits.maxRounds': 12 } }));
  const locked = plays('locked');
  assert.equal(locked.state.over.reason, 'rounds');
  assert.ok(!locked.events.some(({ type }) => type === 'attack' || type === 'door'));
  const closed = plays('closed');
  assert.notEqual(closed.state.over.reason, 'rounds');
  assert.equal(closed.events.filter(({ type }) => type === 'door').length, 1);
});

test('wolves wait behind a door until someone opens it', () => {
  const { events, state } = playOut(scene(['wolf B3', 'wolf B4'], ['bandit H3', 'bandit H4'], { map: shut() }));
  assert.ok(events.filter(({ type }) => type === 'door').every(({ who }) => who.startsWith('bandit')));
  assert.notEqual(state.over.reason, 'rounds');
});

test('an ogre gets through a double door', () => {
  const id = shut('closed', {}, [[4, 2, 4, 3], [4, 3, 4, 4]]);
  content.maps.get(id).walls.splice(2, 1);
  const { events } = playOut(scene(['ogre A3'], ['fighter H3'], { map: id }));
  assert.ok(events.some(({ type, who }) => type === 'door' && who === 'ogre'));
});

test('whoever runs away opens the door that is in the way', () => {
  const map = shut();
  // Shut in all round, with one door out on the far side.
  const all = content.maps.get(map);
  all.walls.push({ from: [0, 0], to: [10, 0], blocks: ['move', 'sight'] }, { from: [0, 6], to: [10, 6], blocks: ['move', 'sight'] }, { from: [0, 0], to: [0, 6], blocks: ['move', 'sight'] }, { from: [10, 0], to: [10, 2], blocks: ['move', 'sight'] }, { from: [10, 3], to: [10, 6], blocks: ['move', 'sight'] });
  all.doors.push({ from: [10, 2], to: [10, 3], state: 'closed' });
  const { events, state } = playOut(scene(['bandit D3'], ['zombie A1'], { map, profiles: [{ retreat: { whenHpBelow: 2, whenLeaderFalls: false } }] }));
  assert.equal(state.over.reason, 'fled');
  assert.deepEqual(events.filter(({ type, who }) => type === 'door' && who === 'bandit').map(({ door }) => door), [0, 1]);
});

for (const tactics of ['fast', 'full']) {
  test(`an ogre too big for a door still opens it, and throws its javelins through (${tactics})`, () => {
    for (const from of ['C3', 'A5']) {
      const { events, state } = playOut(scene([`ogre ${from}`], ['wolf G3'], { map: shut() }), () => {}, tactics);
      const door = events.findIndex(({ type, who }) => type === 'door' && who === 'ogre');
      assert.ok(door > -1, from);
      assert.ok(events.slice(door).some(({ type, attack, attacker, who }) => type === 'attack' && [attacker, who].includes('ogre')), JSON.stringify(events.find(({ type }) => type === 'attack')));
      assert.notEqual(state.over.reason, 'rounds');
    }
  });
}

test('an ogre leaves a door alone that is locked, or that leads to nobody', () => {
  const locked = playOut(scene(['ogre B3'], ['wolf G3'], { map: shut('locked'), changes: { 'limits.maxRounds': 5 } }));
  assert.ok(!locked.events.some(({ type }) => type === 'door'));
  const { events } = turn(scene(['ogre B3'], ['bandit A1'], { map: shut() }), 'fast');
  assert.ok(!events.some(({ type }) => type === 'door'));
});
