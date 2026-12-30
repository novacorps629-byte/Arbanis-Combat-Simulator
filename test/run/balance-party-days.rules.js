// Whole parties over adventuring days (P39).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayOf } from '../../src/run/balance-days.js';
import { daysOf, runsOf, sumOf } from '../../src/run/balance-party-days.js';
import { loadContent } from '../../src/run/content.js';

const content = await loadContent();

test('both parties of a pair meet the same day, and none of its creatures is Allen\'s', () => {
  const runs = runsOf();
  for (const sides of Map.groupBy(runs, ({ pair, level }) => `${pair} ${level}`).values()) {
    assert.ok(sides.length >= 2);
    for (const { fights } of sides) assert.deepEqual(fights, sides[0].fights);
  }
  for (const id of runs.flatMap(({ fights }) => fights.flatMap(Object.keys))) assert.notEqual(content.catalog.monsters[id].source, 'arbanis');
});

test('a party plays four fights with a Short Rest between them', () => {
  const { parts } = dayOf(runsOf({ only: 'day-martial-classic-3' })[0], content);
  assert.deepEqual(parts.map(({ rest }) => rest ?? 'fight'), ['fight', 'short', 'fight', 'short', 'fight', 'short', 'fight']);
});

test('the shares hold every day once, and names stay whole when sizes have a point in them', () => {
  const shares = Array.from({ length: 18 }, (_, i) => daysOf(250, `${i + 1}/18`));
  assert.deepEqual(shares.flat().sort((a, b) => a - b), daysOf(250));
  assert.deepEqual(shares.flatMap((_, i) => daysOf(500, `${i + 1}/18`, 251)).sort((a, b) => a - b)[0], 251);
  assert.throws(() => daysOf(250, '19/18'), /3\/18/);
  assert.ok(runsOf({ harder: '1.25' }).every(({ name }) => name.endsWith('-classic-' + name.split('-').at(-3) + '-x1-25')));
});

test('a day that stopped with an error is counted apart', () => {
  const won = { won: true };
  const { days, whole, problems, lasted } = sumOf([{ fights: [won, won, won, won] }, { fights: [won, { won: false }] }, { fights: [], problem: 'an error' }]);
  assert.deepEqual({ days, whole, problems, lasted }, { days: 2, whole: 1, problems: 1, lasted: [2, 1, 1, 1] });
});

test('a mixed day has no giants, is the same for everyone in a pair, and its last fight can have a size of its own', () => {
  const runs = runsOf({ mixed: true, singles: true });
  for (const [at, group] of Map.groupBy(runs, ({ pair, level }) => `${pair} ${level}`)) assert.equal(new Set(group.map(({ fights }) => JSON.stringify(fights))).size, 1, at);
  assert.ok(!/giant|troll|ogre/.test(JSON.stringify(runs.map(({ fights }) => fights))));
  const [one] = runsOf({ mixed: true, harder: '1/0.7', only: 'mixed-martial-classic-3-x1-then-0-7' });
  assert.deepEqual(one.fights, [{ ghoul: 4 }, { 'hell-hound': 2 }, { griffon: 2 }, { 'bandit-captain': 1, berserker: 1, 'cultist-fanatic': 1 }]);
});
