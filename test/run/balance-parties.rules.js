// Whole parties against each other's results (balance-parties.js): who is in them, and that a pair is fair.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planOf, play } from '../../src/run/balance.js';
import { comparisons, PAIRS, partiesOf, runsOf, shareOf, SINGLES } from '../../src/run/balance-parties.js';
import { createFight } from '../../src/rules/fight.js';
import { contentFor } from '../../src/run/fight.js';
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

/** Everything that a character of this class chose. */
const chosenBy = (plan, id) => Object.values(Object.values(plan.parts[0].setup.characters).find((character) => character.class === id).build.choices).flat();

test('with --singles each subclass is alone in one classic party, with the fire spell or Shatter of its classic twin', () => {
  const runs = runsOf({ singles: true });
  const tried = new Map(runs.filter(({ who }) => who !== 'classic').map(({ who, pair, party }) => [who, { pair, party }]));
  assert.equal(tried.size, SINGLES.length);
  for (const [who, { pair, party }] of tried) assert.equal(party.filter((words, i) => words !== PAIRS[pair].classic[i]).length, 1, who);
  assert.equal(tried.get('with-lampbearer').pair, 'hunters');
  assert.equal(tried.get('with-mirage-walker').pair, 'sworn');
  assert.ok(!JSON.stringify(runs.map(({ enemies }) => enemies)).includes('troll'));
  for (const [who, id, spell] of [['with-oath-of-the-fallen-spire', 'paladin', 'searing-smite'], ['with-college-of-the-cant', 'bard', 'fireball'], ['with-inquisitor', 'wizard', 'shatter']]) {
    for (const run of runs.filter((one) => one.who === who && one.fight === 'boss')) {
      assert.equal(chosenBy(planOf(run, content), id).includes(spell), id !== 'bard' || run.level > 10, `${who} ${run.level}`);
    }
  }
});

test('every subclass alone meets the same undead, fiends and fliers as its classic party', () => {
  const runs = runsOf({ singles: true });
  for (const fight of ['undead', 'fiends', 'fliers']) {
    for (const [at, group] of Map.groupBy(runs.filter((run) => run.fight === fight), ({ pair, level }) => `${pair} ${level}`)) {
      assert.ok(group.some(({ who }) => who === 'classic') && group.length > 1, at);
      assert.equal(new Set(group.map(({ enemies }) => JSON.stringify(enemies))).size, 1, at);
    }
    assert.equal(runs.filter((run) => run.fight === fight && run.who === 'classic').length, 16, 'four pairs at four levels');
  }
  for (const id of new Set(runs.flatMap(({ enemies }) => Object.keys(enemies)))) assert.equal(content.catalog.monsters[id]?.source, content.catalog.monsters.ogre.source, `${id} is in the SRD`);
});

test('--mastery plays the Weird Sisterhood with and without Mass Suggestion, against the same enemies', () => {
  const runs = runsOf({ mastery: true });
  assert.deepEqual([...new Set(runs.map(({ who, pair, level }) => `${pair} ${who} ${level}`))], ['wild classic 17', 'wild with-warrior-of-the-weird-sisterhood 17', 'wild without-mass-suggestion 17']);
  const spent = (who) => {
    const { parts: [{ setup }], settings } = planOf(runs.find((run) => run.who === who && run.fight === 'crowd'), content);
    const { characters } = createFight(setup, contentFor(content, { parts: [{ setup }], profiles: {} }), 'x', settings);
    return characters.monk.state.uses_spent['monk:weird-mastery-mass-suggestion'] ?? 0;
  };
  assert.deepEqual([spent('with-warrior-of-the-weird-sisterhood'), spent('without-mass-suggestion')], [0, 1]);
});

test('a changed spell is really there, and only a spell that the character has can make room for it', () => {
  const [run] = runsOf({ pair: 'martial', level: 3 });
  const plan = (change) => planOf({ ...run, party: run.party.map((words) => (words.startsWith('wizard') ? `${words}:${change}` : words)) }, content);
  const before = chosenBy(planOf(run, content), 'wizard');
  const after = chosenBy(plan('sleep>grease'), 'wizard');
  assert.ok(before.includes('sleep') && !before.includes('grease'));
  assert.ok(!after.includes('sleep') && after.includes('grease'));
  assert.throws(() => plan('fireball>grease'), /doesn't have fireball/);
  assert.throws(() => plan('sleep>magic-missile'), /already has magic-missile/);
});
