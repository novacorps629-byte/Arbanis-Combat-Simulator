// The limits of D49, on made-up numbers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { better, judge } from '../../src/run/limits.js';
import { limitsOf } from '../../src/run/totals.js';

const TESTS = ['the-crowd', 'two-blades', 'empty-armor', 'they-want-the-witch', 'the-forest-road', 'the-long-day'];
const run = (who, name, change = {}) => {
  const { won = 980, hp = 0.8 } = change;
  const { low, high } = limitsOf(won, 1000);
  return {
    name: `core-${who}-on-${name}`, who, heal: 'on', test: name, won, fights: 1000, low, high, hp,
    turnsLost: 0.1, enemyTurns: 20_000, healing: { brews: 2, others: 10 }, hagstone: { uses: 1000, toMiss: 500 }, emptyTwice: 0,
    damage: [{ id: 'halvard', damage: 50, own: 50 }, { id: 'ailsa-kit', damage: 20, own: 10 }],
    versions: { simulator: '1', rules: { srd: '1' }, tactics: 'fast' }, ...change,
  };
};
const all = (ofWitch, extras = []) => new Map([
  ...TESTS.flatMap((name, i) => [run('careful', name, ofWitch(name, i)), ...['cleric', 'druid', 'wizard'].map((who) => run(who, name))]),
  ...extras,
].map((x) => [x.name, x]));
const shown = (found, id) => judge(found).signs['careful-on'].find((s) => s.id === id)?.shown;

test('the wins decide when they differ by more than the margin, and otherwise the Hit Points do', () => {
  const of = (change) => run('x', 'the-crowd', change);
  assert.deepEqual([better(of({ won: 900, hp: 0.9 }), of({ won: 980, hp: 0.5 })).sign, better(of({ won: 900 }), of({ won: 980 })).by], [-1, 'wins']);
  assert.deepEqual([better(of({ won: 981, hp: 0.86 }), of({})).sign, better(of({ won: 981, hp: 0.86 }), of({})).by], [1, 'hp']);
  assert.equal(better(of({ won: 981, hp: 0.84 }), of({})).sign, 0);
  assert.equal(better(of({ hp: 0.74 }), of({})).sign, -1);
});

test('she is too strong or too weak only when she beats or trails all three in four of the six tests', () => {
  const verdict = (hp, count) => judge(all((_, i) => (i < count ? { hp } : {}))).seats['careful-on'].verdict;
  assert.deepEqual([verdict(0.9, 4), verdict(0.9, 3), verdict(0.7, 4), verdict(0.7, 3)], ['too strong', 'within the limits', 'too weak', 'within the limits']);
  const found = all(() => ({ hp: 0.9 }));
  found.set('core-druid-on-the-crowd', run('druid', 'the-crowd', { hp: 0.9 }));
  assert.equal(judge(found).seats['careful-on'].ahead, 5);
  found.delete('core-wizard-on-two-blades');
  assert.equal(judge(found).seats['careful-on'].verdict, 'unfinished');
});

test('the signs about control, Draughts, Crann, Hagstone and Curse Points', () => {
  assert.deepEqual(['control', 'draughts', 'crann', 'hagstone', 'curse-points'].map((id) => shown(all(() => ({})), id)), ['no', 'no', 'no', 'no', 'no']);
  const only = (names, change) => all((name) => (names.includes(name) ? change : {}));
  assert.equal(shown(only(['the-crowd'], { turnsLost: 0.5 }), 'control'), 'no');
  assert.equal(shown(only(['the-crowd', 'empty-armor'], { turnsLost: 0.5 }), 'control'), 'yes');
  assert.equal(shown(only(['they-want-the-witch', 'empty-armor'], { turnsLost: 0.5 }), 'control'), 'no');
  assert.equal(shown(only(['the-long-day'], { healing: { brews: 11, others: 10 } }), 'draughts'), 'yes');
  assert.equal(shown(only(['the-crowd'], { healing: { brews: 11, others: 10 } }), 'draughts'), 'no');
  const damage = (own) => [{ id: 'ailsa-kit', damage: 60, own }, { id: 'halvard', damage: 50, own: 50 }];
  assert.equal(shown(only(['two-blades'], { damage: damage(40) }), 'crann'), 'yes');
  assert.equal(shown(only(['two-blades'], { damage: damage(55) }), 'crann'), 'no');
  assert.equal(shown(all(() => ({ hagstone: { uses: 100, toMiss: 33 } })), 'hagstone'), 'yes');
  assert.equal(shown(all(() => ({ hagstone: { uses: 4, toMiss: 0 } })), 'hagstone'), 'not enough to tell');
  assert.equal(shown(only(['the-long-day'], { emptyTwice: 101 }), 'curse-points'), 'yes');
  assert.equal(shown(only(['the-long-day'], { emptyTwice: 100 }), 'curse-points'), 'no');
});

test('the Knotted Cord and the Smoke Pot are judged against going without them', () => {
  const extra = (name, hp) => ({ ...run(undefined, 'x', { hp }), name });
  const without = (cord, captain, party) => all(() => ({}), [extra('cord-without', cord), extra('smoke-none', 0.8), extra('smoke-captain', captain), extra('smoke-party', party)]);
  assert.deepEqual(['cord', 'smoke'].map((id) => shown(without(0.7, 0.8, 0.9), id)), ['no', 'no']);
  assert.deepEqual(['cord', 'smoke'].map((id) => shown(without(0.78, 0.8, 0.7), id)), ['yes', 'yes']);
});

test('runs with different rules are never judged together', () => {
  const found = all(() => ({}));
  found.set('core-druid-on-the-crowd', run('druid', 'the-crowd', { versions: { simulator: '1', rules: { srd: '2' }, tactics: 'fast' } }));
  assert.throws(() => judge(found), /different versions/);
});
