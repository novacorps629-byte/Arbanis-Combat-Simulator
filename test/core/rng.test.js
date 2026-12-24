import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRng, createStreams, nextUint32, rollDie } from '../../src/core/rng.js';

const rollMany = (rng, count, sides) => Array.from({ length: count }, () => rollDie(rng, sides));

test('seed 7 gives the 1,000 saved rolls on every computer', () => {
  // The saved rolls must never be regenerated to make this pass: a change here
  // means every old result and replay would play out differently.
  const saved = JSON.parse(readFileSync(new URL('./seed-7-rolls.json', import.meta.url), 'utf8'));
  assert.equal(saved.length, 1000);
  assert.deepEqual(rollMany(createRng(7, 'fight'), 1000, 20), saved);
});

test('different seeds give different rolls', () => {
  assert.notDeepEqual(rollMany(createRng(7, 'fight'), 100, 20), rollMany(createRng(8, 'fight'), 100, 20));
});

test('a seed typed as text is the same as the number', () => {
  assert.deepEqual(createRng('7', 'fight'), createRng(7, 'fight'));
});

test('the fight and the tactics code get different rolls', () => {
  const { fight, tactics } = createStreams(7);
  assert.notDeepEqual(rollMany(fight, 100, 20), rollMany(tactics, 100, 20));
});

test("rolls made by the tactics code don't change the fight's rolls", () => {
  const quiet = createStreams(7);
  const busy = createStreams(7);
  rollMany(busy.tactics, 5000, 20);
  assert.deepEqual(rollMany(busy.fight, 100, 20), rollMany(quiet.fight, 100, 20));
});

test('a generator saved as JSON halfway carries on with the same rolls', () => {
  const rng = createRng(7, 'fight');
  rollMany(rng, 50, 20);
  const restored = JSON.parse(JSON.stringify(rng));
  assert.deepEqual(rollMany(restored, 100, 20), rollMany(rng, 100, 20));
});

test('every face of every die is equally likely', () => {
  // Chi-squared limits that a fair die passes 99.9 percent of the time.
  const limits = { 3: 13.8, 4: 16.3, 6: 20.5, 8: 24.3, 10: 27.9, 12: 31.3, 20: 43.8, 100: 148.2 };
  const rng = createRng('fairness', 'fight');
  for (const [text, limit] of Object.entries(limits)) {
    const sides = Number(text);
    const rolls = 100000;
    const seen = new Array(sides).fill(0);
    for (let i = 0; i < rolls; i++) seen[rollDie(rng, sides) - 1]++;
    assert.equal(seen.reduce((sum, n) => sum + n, 0), rolls, `a d${sides} rolled outside 1 to ${sides}`);
    const expected = rolls / sides;
    const chiSquared = seen.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
    assert.ok(chiSquared < limit, `d${sides}: ${chiSquared} is over ${limit}`);
  }
});

test('draws from the uneven tail are rolled again', () => {
  // 2 ** 32 leaves a remainder of 16 when divided by 20, so 4294967280 and up are redrawn.
  // This generator's first draw is 4294967295 and its second is 1.
  const rng = { a: 4294967295, b: 0, c: 0, d: 0 };
  const copy = { ...rng };
  assert.equal(nextUint32(copy), 4294967295);
  const second = nextUint32(copy);
  assert.equal(rollDie(rng, 20), (second % 20) + 1);
  assert.deepEqual(rng, copy);
});

test('bad seeds, stream names and dice are refused', () => {
  for (const seed of [undefined, null, '', 1.5, NaN, Infinity, 2 ** 60]) {
    assert.throws(() => createRng(seed, 'fight'), /seed must be/);
  }
  assert.throws(() => createRng(7), /needs a name/);
  for (const sides of [0, -6, 2.5, undefined]) {
    assert.throws(() => rollDie(createRng(7, 'fight'), sides), /number of sides/);
  }
});
