import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '../../src/core/rng.js';
import { DIE_SIZES, parseDice, rollDice } from '../../src/core/dice.js';

const group = (count, sides, sign = 1) => ({ sign, count, sides });

test('dice text is read correctly', () => {
  const cases = {
    '2d6+3': { groups: [group(2, 6)], modifier: 3 },
    '2d8 + 1': { groups: [group(2, 8)], modifier: 1 },
    '1d4-1': { groups: [group(1, 4)], modifier: -1 },
    '3d6 \u2212 3': { groups: [group(3, 6)], modifier: -3 },
    d20: { groups: [group(1, 20)], modifier: 0 },
    '1D8': { groups: [group(1, 8)], modifier: 0 },
    '1d8+2d6+3': { groups: [group(1, 8), group(2, 6)], modifier: 3 },
    '1d20-1d4': { groups: [group(1, 20), group(1, 4, -1)], modifier: 0 },
    5: { groups: [], modifier: 5 },
  };
  for (const [text, expected] of Object.entries(cases)) assert.deepEqual(parseDice(text), expected, text);
});

test('every die size in the SRD can be used', () => {
  for (const sides of DIE_SIZES) assert.deepEqual(parseDice(`1d${sides}`).groups, [group(1, sides)]);
});

test('bad dice text is refused with a plain reason', () => {
  for (const text of ['2d', 'd', '2x6', '2d6+', '+', '2d6++3', '2 d6', '2d6 3', '2d6 × 10', '2d6.5', 'fire']) {
    assert.throws(() => parseDice(text), { name: 'SyntaxError', message: `Can't read the dice "${text}": write it like "2d6+3".` });
  }
  assert.throws(() => parseDice('2d7'), /there is no d7/);
  assert.throws(() => parseDice('0d6'), /from 1 to 1000/);
  assert.throws(() => parseDice('1001d6'), /from 1 to 1000/);
  assert.throws(() => parseDice('9999999999999999999'), /too large/);
  for (const notText of [undefined, null, 6, '', '  ']) assert.throws(() => parseDice(notText), /written as text/);
});

test('2d6+3 averages 10 over 100,000 rolls', () => {
  const rng = createRng(7, 'fight');
  let sum = 0;
  for (let i = 0; i < 100000; i++) {
    const { total } = rollDice(rng, '2d6+3');
    assert.ok(total >= 5 && total <= 15);
    sum += total;
  }
  const average = sum / 100000;
  assert.ok(Math.abs(average - 10) <= 0.05, `the average was ${average}`);
});

test('a roll lists every die, and the total matches them', () => {
  const rng = createRng(7, 'fight');
  for (let i = 0; i < 100; i++) {
    const { groups, modifier, total } = rollDice(rng, '2d6-1d4+3');
    assert.deepEqual(groups.map(({ sign, sides, rolls }) => [sign, sides, rolls.length]), [[1, 6, 2], [-1, 4, 1]]);
    assert.equal(modifier, 3);
    assert.equal(total, groups[0].rolls[0] + groups[0].rolls[1] - groups[1].rolls[0] + 3);
  }
});

test('dice read once and rolled later give the same result as the text', () => {
  const dice = parseDice('2d6+3');
  assert.deepEqual(rollDice(createRng(7, 'fight'), dice), rollDice(createRng(7, 'fight'), '2d6+3'));
  assert.deepEqual(dice, parseDice('2d6+3'), 'rolling must not change the dice');
});
