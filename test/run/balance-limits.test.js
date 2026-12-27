// The limits of D247, on made-up numbers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge } from '../../src/run/balance-limits.js';

const LEVELS = [3, 5, 11, 17];
const FIGHTS = ['crowd', 'group', 'boss'];
const SRD = ['bard', 'cleric', 'druid', 'sorcerer', 'warlock', 'wizard'];
const totals = (hp, won, fights = 100) => ({
  side: 'party', fights, won,
  creatures: { fighter: { side: 'party', hp: hp * 1000, max: 1000 }, crann: { side: 'party', owner: 'witch', hp: 0, max: 1000 }, ogre: { side: 'enemies', hp: 0, max: 500 } },
});
const versions = { simulator: '1', rules: { srd: '1' }, tactics: 'fast', seed: 39 };
const classRun = (seat, level, fight, hp, won = 60) => ({
  name: `class-${level}-${fight}-${seat}`, part: 'class', kind: 'casters', seat, isArbanis: seat === 'witch/seer', level, fight, ...versions, totals: totals(hp, won),
});
const classes = (ofWitch, ofSrd = () => 0.5) => LEVELS.flatMap((level) => FIGHTS.flatMap((fight) => [
  classRun('witch/seer', level, fight, ofWitch(level, fight)), ...SRD.map((seat) => classRun(seat, level, fight, ofSrd(seat, level))),
]));
const creatureRun = (creature, hp, isArbanis = false, won = 60) => ({
  name: `creature-2-${creature}`, part: 'creature', cr: 2, creature, isArbanis, level: 3, enemies: { [creature]: 4 }, ...versions, totals: totals(hp, won),
});
const peers = (hps) => hps.map((hp, i) => creatureRun(`peer-${i}`, hp));
const ofCreature = (hp, hps, won) => judge([creatureRun('dace', hp, true, won), ...peers(hps)]).creatures[0];

test('a class is too strong or too weak when it beats or trails all six at two of the four levels', () => {
  const verdict = (hp, count) => judge(classes((level) => (LEVELS.indexOf(level) < count ? hp : 0.5))).classes[0].verdict;
  assert.deepEqual([verdict(0.6, 2), verdict(0.6, 1), verdict(0.4, 2), verdict(0.4, 1)], ['too strong', 'within the limits', 'too weak', 'within the limits']);
  // One of the six that does as well is enough.
  const [asGood] = judge(classes(() => 0.6, (seat) => (seat === 'bard' ? 0.58 : 0.5))).classes;
  assert.deepEqual([asGood.ahead, asGood.verdict], [0, 'within the limits']);
});

test('the three fights of a level count together, and a missing one leaves the class unfinished', () => {
  // 0.62, 0.5 and 0.5 are 4 points more on average, and 0.7, 0.5 and 0.5 are almost 7.
  assert.equal(judge(classes((_, fight) => (fight === 'crowd' ? 0.62 : 0.5))).classes[0].ahead, 0);
  assert.equal(judge(classes((_, fight) => (fight === 'crowd' ? 0.7 : 0.5))).classes[0].ahead, 4);
  const runs = classes(() => 0.6);
  assert.equal(judge(runs.filter(({ name }) => name !== 'class-11-boss-warlock')).classes[0].verdict, 'unfinished');
});

test('more wins beyond the margin of error count before Hit Points', () => {
  const runs = classes(() => 0.4).map((run) => (run.isArbanis ? { ...run, totals: totals(0.4, 80) } : run));
  assert.equal(judge(runs).classes[0].verdict, 'too strong');
});

test('a creature is too strong or too weak when it is beyond 9 in 10 of the others', () => {
  const ten = Array(10).fill(0.5);
  assert.equal(ofCreature(0.4, ten).verdict, 'too strong');
  assert.equal(ofCreature(0.6, ten).verdict, 'too weak');
  assert.equal(ofCreature(0.4, [...ten.slice(1), 0.3]).verdict, 'too strong');
  assert.equal(ofCreature(0.4, [...ten.slice(2), 0.3, 0.3]).verdict, 'within the limits');
  assert.equal(ofCreature(0.52, ten).verdict, 'within the limits');
  // The party wins less often against it, whatever it has left.
  assert.equal(ofCreature(0.6, ten, 20).verdict, 'too strong');
});

test('with fewer than ten to compare there are numbers and no verdict', () => {
  const few = ofCreature(0.2, Array(9).fill(0.5));
  assert.deepEqual([few.verdict, few.harder, few.peers.length], ['too few to compare', 9, 9]);
});

test('runs of different versions are never compared, and a stopped run is named', () => {
  const runs = classes(() => 0.5);
  assert.throws(() => judge([...runs, { ...creatureRun('dace', 0.5, true), rules: { srd: '2' } }]), /srd \(1 and 2\)/);
  const { totals: _, ...stopped } = creatureRun('peer-x', 0.5);
  const verdict = judge([creatureRun('dace', 0.4, true), ...peers(Array(10).fill(0.5)), { ...stopped, problem: 'peer-x: Error: made up\n at' }]);
  assert.equal(verdict.creatures[0].peers.length, 10);
  assert.ok(verdict.lines.includes('creature-2-peer-x stopped: peer-x: Error: made up'));
});
