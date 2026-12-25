import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findWays } from '../../src/core/path.js';

/** Open ground on 7 by 5 squares, where every step costs 5 feet out of `feet`. */
const open = (feet, change = {}) => ({
  from: { x: 1, y: 2 },
  step: (from, to, spent) => (to.x < 0 || to.y < 0 || to.x > 6 || to.y > 4 ? { why: 'the edge' } : { cost: 5, over: spent + 5 > feet }),
  canStop: () => true,
  ...change,
});
const wayTo = (ways, x, y, altitude = 0) => ways.find(({ at }) => at.x === x && at.y === y && (at.altitude ?? 0) === altitude);

test('it finds every square within the movement left, and none beyond', () => {
  const ways = findWays(open(10));
  assert.equal(wayTo(ways, 3, 2).safest.feet, 10);
  assert.equal(wayTo(ways, 4, 2), undefined);
  assert.equal(wayTo(ways, 1, 2), undefined, 'where it is already');
  assert.equal(ways.length, 4 * 5 - 1);
  assert.deepEqual(findWays(open(10, { spent: 5 })).length, 8);
});

test('squares it can only pass through are left out, and can still be crossed', () => {
  const ways = findWays(open(10, { canStop: ({ x }) => x !== 2 }));
  assert.equal(wayTo(ways, 2, 2), undefined);
  assert.equal(wayTo(ways, 3, 2).safest.feet, 10);
});

test('the safest way goes round a danger, and the cheapest is given too when it differs', () => {
  // Stepping out of column 2 in the middle rows is dangerous.
  const dangers = (from, to) => (from.x === 2 && to.x === 3 && from.y >= 1 && from.y <= 3 ? ['bear'] : []);
  const far = wayTo(findWays(open(30, { dangers })), 4, 2);
  assert.deepEqual([far.cheapest.feet, far.cheapest.dangers], [15, ['bear']]);
  assert.deepEqual([far.safest.feet, far.safest.dangers], [20, []]);
  // Without the feet for that, the only way is the dangerous one, once.
  const near = wayTo(findWays(open(15, { dangers })), 4, 2);
  assert.equal(near.safest, near.cheapest);
  assert.deepEqual(near.safest.dangers, ['bear']);
});

test('the same danger twice counts once, and two dangers are worse than one', () => {
  const dangers = (from, to) => [...(to.x === 2 ? ['bear'] : []), ...(to.x === 3 ? ['bear'] : []), ...(to.x === 3 && to.y === 2 ? ['wolf'] : [])];
  const { safest } = wayTo(findWays(open(30, { dangers })), 4, 2);
  assert.deepEqual([safest.feet, safest.dangers], [15, ['bear']]);
  assert.ok(safest.path.every(({ x, y }) => x !== 3 || y !== 2));
});

test('a flyer goes up and down by 5 feet at the heights it is given', () => {
  const ways = findWays(open(15, { heights: [0, 5, 10] }));
  assert.equal(wayTo(ways, 1, 2, 10).safest.feet, 10, 'straight up');
  assert.equal(wayTo(ways, 3, 2, 10).safest.feet, 10, 'up along the way');
  assert.equal(wayTo(ways, 1, 2, 15), undefined);
});

test('telling the least a step costs saves work and changes nothing', () => {
  const rough = new Set(['3,3', '3,4', '4,3', '2,5']);
  let tried = 0;
  const about = {
    from: { x: 3, y: 5 },
    step: (_, { x, y }, spent) => {
      tried++;
      if (x < 0 || y < 0 || x > 8 || y > 8 || (x === 4 && y === 5)) return { why: 'no way there' };
      const cost = rough.has(`${x},${y}`) ? 10 : 5;
      return { cost, over: spent + cost > 30 };
    },
    dangers: (from, to) => [...(from.x === 5 && to.x > 5 ? ['a reach'] : []), ...(to.y === 2 ? ['a fire'] : [])],
    canStop: () => true,
  };
  const all = findWays(about);
  const before = tried;
  tried = 0;
  assert.deepEqual(findWays({ ...about, least: 5 }), all);
  assert.ok(tried < before, `${tried} of ${before}`);
});
