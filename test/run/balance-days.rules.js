// The adventuring days of the balance report (P39).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, DAY_SEATS, line, playOne, runsOf } from '../../src/run/balance-days.js';
import { loadContent } from '../../src/run/content.js';
import { contentFor } from '../../src/run/fight.js';

const content = await loadContent();

test('every class plays the same four SRD fights at each level, with a Short Rest between them', () => {
  const runs = runsOf({});
  assert.equal(runs.length, 4 * Object.values(DAY_SEATS).flat().length);
  for (const run of runs) {
    const { parts, healers } = dayOf(run, content);
    assert.deepEqual(parts.map(({ rest }) => rest ?? 'fight'), ['fight', 'short', 'fight', 'short', 'fight', 'short', 'fight']);
    assert.deepEqual(healers, run.seat === 'cleric' ? ['cleric', 'cleric-2'] : ['cleric']);
    for (const id of run.fights.flatMap(Object.keys)) assert.notEqual(content.catalog.monsters[id].source, 'arbanis');
  }
});

test('a day ends at its first lost fight or its fourth, and a rested party plays only the last one, at full Hit Points', () => {
  const run = runsOf({ level: 3, srd: true })[0];
  const plan = dayOf(run, content);
  const own = contentFor(content, plan);
  const fights = playOne(plan, own, 1, false);
  assert.ok(fights.slice(0, -1).every(({ won }) => won));
  assert.ok(fights.length === 4 || !fights.at(-1).won);
  const rested = playOne(plan, own, 1, true);
  assert.equal(rested.length, 1);
  assert.equal(rested[0].from, 1);
});

test('a day that stopped with an error is left out of the line', () => {
  const won = { won: true };
  const days = [{ fights: [won, won] }, { fights: [won, { won: false }] }, { fights: [], problem: 'an error' }];
  assert.equal(line({ name: 'one', fights: [{}, {}] }, days), 'one: all four won 1 of 2, fights won 1.50 on average, by fight 2/2  1/2');
});
