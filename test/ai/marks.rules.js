// Every turn that Allen marked on the replay page, played again. "sim marks" saves them in
// test/ai/marks (src/run/marks.js), and they stay for good.
//
// Each file has Allen's words in "says". Whoever saves it adds "expect", with any of these:
//
//   does, doesOneOf, never   starts of the ids of options, such as "spell:hold-person" or
//                            "attack:Greatsword:tough-1"
//   first                    how the first thing it does besides moving starts
//   endsIn, endsOutOf        squares where its turn ends
//
// One that still goes wrong gets "missed" with the reason. It is then listed here, as the missed
// positions in planning.rules.js are, and the test fails once it goes right, so that the list stays true.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createFight, restoreFight, viewOf } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { squareName } from '../../src/core/grid.js';
import { checkExpect, MARKS, meets } from '../../src/run/marks.js';
import { content } from '../rules/arena.js';
import { turn } from './tactics.js';

const files = existsSync(MARKS) ? readdirSync(MARKS).filter((name) => name.endsWith('.json')) : [];

/** What it does now: its whole turn, or the one choice. */
function played({ who, whole, profiles: used, state: saved, tactics }) {
  const own = { ...content, profiles: new Map(Object.entries(used)) };
  // The moment stays, whatever version the rules have now.
  const { rules } = createFight({ id: 'now', map: saved.map.id, sides: [{ name: 'a', members: [{ use: 'bandit', at: 'A1' }] }, { name: 'b', members: [{ use: 'bandit', at: 'B1' }] }] }, content, 1);
  const state = restoreFight({ ...saved, rules }, own);
  if (!whole) return { ids: [decide(state, own.profiles, tactics).id], at: null };
  const done = turn({ state, profiles: own.profiles }, tactics);
  assert.ok(viewOf(done.state, who));
  return { ids: done.ids, at: squareName(done.state.encounter.combatants.find(({ id }) => id === who).position) };
}

test('every marked turn says what it should do', () => {
  const problems = files.map((name) => [name, checkExpect(JSON.parse(readFileSync(new URL(`marks/${name}`, import.meta.url), 'utf8')).expect)]).filter(([, problem]) => problem);
  assert.deepEqual(problems, []);
});

for (const name of files) {
  const mark = JSON.parse(readFileSync(new URL(`marks/${name}`, import.meta.url), 'utf8'));
  if (checkExpect(mark.expect)) continue; // The test above names it.
  test(`marked by Allen: ${mark.who}, round ${mark.round}: ${mark.says}${mark.missed ? ` (still wrong: ${mark.missed})` : ''}`, () => {
    const now = played(mark);
    assert.equal(meets(now, mark.expect), !mark.missed, `it did ${now.ids.join(', ')}${now.at ? ` and ended at ${now.at}` : ''}`);
  });
}
