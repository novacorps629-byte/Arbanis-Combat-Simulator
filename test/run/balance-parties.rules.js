// Whole parties against each other's results (balance-parties.js): who is in them, and that a pair is fair.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planOf, play } from '../../src/run/balance.js';
import { comparisons, PAIRS, partiesOf, runsOf, shareOf, SINGLES } from '../../src/run/balance-parties.js';
import { loadContent } from '../../src/run/content.js';

const content = await loadContent();
const { subclasses } = content.catalog;
const membersOf = (setup) => setup.sides[0].members.map(({ use }) => setup.characters[use]);

test('a classic party has only the SRD\'s subclasses, and Allen\'s has the same classes but for the witch', () => {
  for (const { classic, arbanis } of Object.values(PAIRS)) {
    for (const words of classic) {
      const [id, subclass] = words.split('/');
      assert.equal(subclasses[subclass]?.class, id, words);
      assert.notEqual(subclasses[subclass].source, 'arbanis', words);
    }
    for (const party of Object.values(arbanis)) {
      assert.deepEqual(party.map((words) => words.split('/')[0].replace('witch', 'sorcerer')), classic.map((words) => words.split('/')[0]));
    }
  }
});

test('both parties of a pair meet the same enemies, and no run is there twice', () => {
  const runs = runsOf();
  assert.equal(new Set(runs.map(({ name }) => name)).size, runs.length);
  assert.equal(runs.length, 10 * 4 * 4);
  for (const group of Map.groupBy(runs, ({ pair, level, fight }) => `${pair} ${level} ${fight}`).values()) {
    assert.ok(group.some(({ who }) => who === 'classic') && group.length > 1);
    for (const { enemies } of group) assert.deepEqual(enemies, group[0].enemies);
  }
});

test('with --swaps there is also the classic party with one change at a time', () => {
  for (const pair of Object.values(PAIRS)) for (const [who, party] of Object.entries(partiesOf(pair, { swaps: true }))) {
    if (pair.arbanis[who]) continue;
    assert.equal(party.filter((words, i) => words !== pair.classic[i]).length, who === 'classic' ? 0 : 1, who);
  }
});

test('the shares for several computers have every run once', () => {
  const runs = runsOf();
  const shares = Array.from({ length: 18 }, (_, i) => shareOf(runs, `${i + 1}/18`));
  assert.deepEqual(shares.flat().map(({ name }) => name).sort(), runs.map(({ name }) => name).sort());
  assert.ok(shares.every(({ length }) => length > 0));
  for (const part of ['0/3', '4/3', 'one']) assert.throws(() => shareOf(runs, part), /written like/);
});

test('a party given by name plays as it was named', () => {
  for (const { classic } of Object.values(PAIRS)) {
    const run = { name: 'one', party: classic, level: 5 };
    const named = (setup) => membersOf(setup).map(({ class: id, subclass, level }) => [`${id}/${subclass}`, level]);
    assert.deepEqual(named(planOf({ ...run, enemies: { ogre: 2 } }, content).parts[0].setup), classic.map((words) => [words, 5]));
  }
});

test('a comparison needs both parties and refuses two versions', async () => {
  const runs = runsOf({ pair: 'martial', level: 3, fights: 5 }).filter(({ who }) => who === 'classic');
  const results = [];
  await play(runs, content, (result) => results.push(result), { cores: 2 });
  assert.deepEqual(comparisons(results), []);
  const same = results.map((run) => ({ ...run, who: 'arbanis' }));
  const rows = comparisons([...results, ...same]);
  assert.deepEqual(rows.map(({ part }) => part), ['all three', 'crowd', 'group', 'boss', 'casters']);
  assert.ok(rows.every(({ sign }) => sign === 0));
  // All levels together come only when there are results for each of them.
  const everywhere = [3, 5, 11, 17].flatMap((level) => [...results, ...same].map((run) => ({ ...run, level })));
  assert.equal(comparisons(everywhere).at(-1).mine.fights, 4 * 3 * 5);
  assert.throws(() => comparisons([...results, ...same.map((run) => ({ ...run, simulator: '0.0.1' }))]), /different versions/);
});

test('with --singles each subclass is alone in one classic party, and a changed spell is really there', () => {
  const runs = runsOf({ singles: true });
  const tried = new Map(runs.filter(({ who }) => who !== 'classic').map(({ who, pair, party }) => [who, { pair, party }]));
  assert.equal(tried.size, SINGLES.length);
  for (const [who, { pair, party }] of tried) assert.equal(party.filter((words, i) => words !== PAIRS[pair].classic[i]).length, 1, who);
  assert.equal(tried.get('with-lampbearer').pair, 'hunters');
  assert.equal(tried.get('with-mirage-walker').pair, 'sworn');
  assert.ok(!JSON.stringify(runs.map(({ enemies }) => enemies)).includes('troll'));
  for (const [who, id, spell, levels] of [['with-oath-of-the-fallen-spire', 'paladin', 'searing-smite', [3, 5]], ['with-college-of-the-cant', 'bard', 'fireball', [11, 17]]]) {
    for (const run of runs.filter((one) => one.who === who && one.fight === 'boss')) {
      const chosen = (plan) => JSON.stringify(Object.values(plan.parts[0].setup.characters).find((character) => character.class === id).build.choices).includes(`"${spell}"`);
      const plain = { ...run, party: run.party.map((words) => words.split(':')[0]) };
      assert.equal(chosen(planOf(run, content)) && !chosen(planOf(plain, content)), levels.includes(run.level), `${who} ${run.level}`);
    }
  }
});
