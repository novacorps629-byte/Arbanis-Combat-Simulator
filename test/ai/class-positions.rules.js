// P28: positions with one clearly best move for every class, at levels 5 to 17, for both kinds of tactics.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed, content } from '../rules/arena.js';
import { classPositions } from './class-positions.js';
import { scene, turn } from './tactics.js';

/** Positions that a kind of tactics gets wrong. A new one goes here only with its reason. */
const MISSES = { fast: [], full: [] };

const setUp = ({ left, right, as, map, change }) => {
  const made = scene(left, right, { profiles: [as, {}], map });
  return { ...made, state: change ? changed(made.state, change, made.from) : made.state };
};

test('every class has at least two positions with one best move', () => {
  for (const { id } of Object.values(content.catalog.classes)) {
    assert.ok(classPositions.filter((position) => position.class === id).length >= 2, id);
  }
});

for (const tactics of ['fast', 'full']) {
  for (const name of new Set(classPositions.map((position) => position.class))) {
    test(`the ${tactics} tactics find the best move of a ${name} in every position but the listed ones`, () => {
      const mine = classPositions.filter((position) => position.class === name);
      const missed = mine.filter((position) => !position.best(turn(setUp(position), tactics))).map(({ says }) => says);
      assert.deepEqual(missed, MISSES[tactics].filter((says) => mine.some((position) => position.says === says)));
    });
  }
}
