// The event log and the readable log made from it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableLog } from '../../src/log/readable.js';
import { applyOption, isOver, legalOptions, whoDecides } from '../../src/rules/fight.js';
import { endTurn, fight, onTurnOf, play, simple, strike, withDice } from '../rules/arena.js';

test('two sides of Bandits fight to the end, and the readable log explains every roll', () => {
  const column = (letter) => [2, 4, 6, 8].map((row) => `bandit ${letter}${row}`);
  for (const seed of [1, 2, 3]) {
    const { state, events } = play(fight(column('C'), column('M'), { seed }), simple);
    assert.equal(isOver(state).over, true);
    assert.ok(isOver(state).winner);
    assert.deepEqual(events.map(({ n }) => n), events.map((_, i) => i + 1));

    const lines = readableLog(events).split('\n');
    let line = lines.findIndex((text) => text.startsWith('- Initiative'));
    let at = 0;
    // Every die is in the log, in the order it was rolled, on the line of the turn it belongs to.
    for (const event of events) {
      if (event.type === 'turn') {
        line = lines.findIndex((text, i) => i > line && /^- Bandit \d \([A-Z]/.test(text));
        at = 0;
      }
      const dice = event.type === 'damage' ? event.parts.flatMap((p) => p.dice) : (event.dice ?? []);
      for (const die of dice) {
        const found = lines[line].slice(at).search(new RegExp(`\\b${die}\\b`));
        assert.ok(found >= 0, `event ${event.n}'s ${die} isn't in: ${lines[line]}`);
        if (event.type !== 'initiative') at += found;
      }
      assert.notEqual(event.type, 'unexplained-dice');
    }
    assert.match(readableLog(events), /## Result\n\n(left|right) wins after \d+ rounds\.\n/);
  }
});

test('events have a number, the round, whose turn it is, a type and the details', () => {
  const start = onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit');
  const { events } = strike(withDice(start, [20, 14], [6, 3]), 'Scimitar', 'berserker');
  const n = start.events;
  assert.deepEqual(events, [
    {
      n: n + 1, round: 1, turn: 'bandit', type: 'attack', who: 'bandit', target: 'berserker', with: 'Scimitar',
      dice: [14], d20: 14, mods: [{ source: 'Scimitar', value: 3 }], total: 17, ac: 13, hit: true,
    },
    {
      n: n + 2, round: 1, turn: 'bandit', type: 'damage', who: 'bandit', cause: 'Scimitar',
      parts: [{ type: 'slashing', formula: '1d6', dice: [3], mods: [{ source: 'Scimitar', value: 1 }], total: 4 }], total: 4,
    },
    {
      n: n + 3, round: 1, turn: 'bandit', type: 'hp', who: 'berserker', change: 'damage',
      parts: [{ type: 'slashing', amount: 4, taken: 4 }], from: 67, to: 63, max: 67, cause: 'Scimitar',
    },
  ]);
  const text = readableLog([...start.opening.slice(0, 1), { n, round: 1, turn: 'bandit', type: 'turn', who: 'bandit' }, ...events]);
  assert.match(text, /- Bandit \(C3\): Scimitar at Berserker, 14 \+ 3 = 17 against AC 13, hits; 1d6 \(3\) \+ 1 = 4 slashing damage \(Berserker 63\/67\)\./);
});

test("a character's bonus is taken apart, and what ends a turn is told before the next turn", () => {
  const start = onTurnOf(fight(['fighter C3'], ['berserker D3']), 'fighter');
  const roll = strike(start, 'Greatsword', 'berserker').events.find(({ type }) => type === 'attack');
  assert.deepEqual(roll.mods.map(({ source }) => source), ['str', 'proficiency']);
  const { events } = endTurn(start);
  assert.deepEqual(events.map(({ type, turn }) => [type, turn]), [['turn', 'berserker']]);
});

test('the log tells a move that was stopped, an Opportunity Attack, a push and a fall', () => {
  const told = (start, ids) => {
    let state = start;
    const events = [...start.opening, { type: 'turn', round: 1, who: whoDecides(start) }];
    for (const id of ids) {
      const done = applyOption(state, legalOptions(state).find((o) => o.id === id));
      events.push(...done.events);
      ({ state } = done);
    }
    return readableLog(events).trim().split('\n').at(-1);
  };
  const near = withDice(onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit'), [20, 1]);
  assert.match(told(near, ['move:A3', 'opportunity:grapple']), /Berserker reacts: Opportunity Attack: Grapple Bandit; .*Bandit is now Grappled; Bandit stops at C3 on the way to A3\.$/);
  assert.match(told(near, ['attack:push:berserker']), /Shove \(push\) moves Berserker D3 to E3\.$/);
  const bird = onTurnOf(fight(['hippogriff C3'], ['berserker K9']), 'hippogriff');
  assert.match(told(bird, ['move:D3:10-up', 'move:lie']),
    /moves C3 on the ground to D3, 10 feet up \(10 feet\); Drop Prone; Hippogriff falls from D3, 10 feet up, to D3 on the ground; 1d6 \(\d\) = \d bludgeoning damage \(Hippogriff \d+\/26\); Hippogriff is now Prone\.$/);
});
