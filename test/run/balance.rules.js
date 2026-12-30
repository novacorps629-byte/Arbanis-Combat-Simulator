// The runs of the balance report (P39): that each one is the fight that D247 describes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASTER_FIGHTS, CLASS_FIGHTS, CREATURE_FIGHTS } from '../../src/run/balance-fights.js';
import { PARTY, peersOf, planOf, play, rating, runsFor, SEATS } from '../../src/run/balance.js';
import { loadContent } from '../../src/run/content.js';

const content = await loadContent();
const { monsters } = content.catalog;
const runs = runsFor(content);
const isOurs = (id) => monsters[id].source === 'arbanis';

test('every class plays three fights at levels 3, 5, 11 and 17, and no run is there twice', () => {
  assert.deepEqual(Object.keys(CLASS_FIGHTS), ['3', '5', '11', '17']);
  for (const fights of Object.values(CLASS_FIGHTS)) {
    assert.deepEqual(Object.keys(fights), ['crowd', 'group', 'boss']);
    assert.equal(Object.values(fights.boss).reduce((sum, n) => sum + n, 0), 1);
    for (const enemies of Object.values(fights)) for (const id of Object.keys(enemies)) assert.ok(monsters[id] && !isOurs(id), id);
  }
  const seats = Object.values(SEATS).flatMap(({ arbanis, srd }) => [...arbanis, ...srd]);
  assert.equal(runs.filter(({ part }) => part === 'class').length, seats.length * 12);
  assert.equal(new Set(runs.map(({ name }) => name)).size, runs.length);
});

test('the fight against spellcasters is there at the same levels, only with SRD monsters that cast spells', () => {
  assert.deepEqual(Object.keys(CASTER_FIGHTS), Object.keys(CLASS_FIGHTS));
  for (const enemies of Object.values(CASTER_FIGHTS)) for (const id of Object.keys(enemies)) {
    assert.ok(monsters[id] && !isOurs(id), id);
    assert.match(JSON.stringify(monsters[id]), /spellcasting/i, id);
  }
});

test('every creature of ours meets the party, with at least ten SRD monsters beside it but for ratings 24 and 30', () => {
  const ours = Object.values(monsters).filter(({ source }) => source === 'arbanis');
  assert.deepEqual(runs.filter(({ part, isArbanis }) => part === 'creature' && isArbanis).map(({ creature }) => creature).sort(), ours.map(({ id }) => id).sort());
  for (const cr of new Set(ours.map(rating))) {
    const peers = peersOf(cr, content.catalog);
    assert.ok(CREATURE_FIGHTS[cr], `a fight for Challenge Rating ${cr}`);
    assert.equal(peers.length >= 10, cr < 24, `Challenge Rating ${cr} has ${peers.length}`);
    assert.ok(peers.every((id) => !isOurs(id)));
  }
  // Where there are ten or more, only those of the same rating count.
  assert.ok(peersOf(2, content.catalog).every((id) => rating(monsters[id]) === 2));
  assert.deepEqual(peersOf(30, content.catalog), ['tarrasque']);
});

test('those who are compared meet the same number of enemies, with the same party', () => {
  const sides = (name) => planOf(runs.find((run) => run.name === name), content).parts[0].setup;
  const fighting = ({ characters, sides: [party] }) => party.members.map(({ use }) => [characters[use].class, characters[use].subclass, characters[use].level]);
  const setup = sides(runs.find(({ cr, isArbanis }) => cr === 2 && isArbanis).name);
  const peer = sides(runs.find(({ cr, isArbanis }) => cr === 2 && !isArbanis).name);
  assert.deepEqual(fighting(setup), fighting(peer));
  assert.equal(setup.sides[1].members.length, peer.sides[1].members.length);
  for (const seat of ['cleric', 'monk/warrior-of-the-weird-sisterhood']) {
    const party = fighting(planOf({ name: 'one', seat, level: 5, enemies: { ogre: 2 } }, content).parts[0].setup);
    assert.deepEqual(party.slice(0, 3).map(([id]) => id), PARTY);
    assert.deepEqual([party[3][0], party[3][2]], [seat.split('/')[0], 5]);
    if (seat.includes('/')) assert.equal(party[3][1], seat.split('/')[1]);
  }
});

test('a run gives the same totals on one core and on three', async () => {
  const run = { name: 'one', seat: 'rogue', level: 3, enemies: { ogre: 2 }, fights: 10 };
  const results = [];
  for (const cores of [1, 3]) await play([run], content, ({ seconds: _, ...result }) => results.push(result), { cores });
  assert.equal(results[0].totals.fights, 10);
  assert.deepEqual(results[0], results[1]);
  // And the same in two goes, as a comparison that plays on does.
  let before;
  for (const upTo of [5, 10]) await play([{ ...run, upTo, before }], content, ({ seconds: _, ...result }) => (before = result), { cores: 2 });
  assert.deepEqual(before, results[0]);
});
