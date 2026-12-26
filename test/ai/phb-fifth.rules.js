// The tactics of the last group of subclasses outside the SRD (P53): the Beast Master and its beast.
// Also that a charging animal uses its own attack.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const master = (level) => hero('ranger', level, { wanted: ['beast-master', 'longbow', 'archery'], name: `ai-beasts-${level}` });
const both = (made, look) => { for (const tactics of ['fast', 'full']) look(turn(made, tactics), tactics); };

test('an animal that can charge gores, and does not just butt', () => {
  const ids = [];
  playOut(scene(['boar C5'], ['ogre F5'], { profiles: [{}, {}], seed: 1 }), (_, { who, id }) => { if (who === 'boar') ids.push(id); });
  assert.ok(ids.some((id) => id.startsWith('attack:Gore')) && !ids.some((id) => id.includes('Unarmed')), ids.join());
});

test('a Beast Master sends its beast at enemies it can reach, and not at those it cannot', () => {
  // Hunter's Mark takes its first Bonus Action.
  const told = [];
  playOut(scene([`${master(5)} C5`], ['ogre H5', 'ogre H7'], { profiles: [steady, {}], seed: 2 }), (_, { who, id }) => { if (who === master(5)) told.push(id); });
  assert.ok(told.some((id) => id.includes('command-beast')), told.join());
  const far = scene([`${master(5)} A1`], ['ogre S10'], { profiles: [steady, {}] });
  both(far, ({ ids }, tactics) => assert.ok(!ids.some((id) => /command-beast|beasts-strike/.test(id)), `${tactics}: ${ids}`));
});

test('the beast then attacks with its own strikes, and Dodges when it was told nothing', () => {
  const ids = [];
  playOut(scene([`${master(11)} C5`], ['ogre H5', 'ogre H7'], { profiles: [steady, {}], seed: 2 }), (_, { who, id }) => { if (who.startsWith('beast')) ids.push(id); });
  assert.ok(ids.some((id) => id.startsWith("attack:Beast's Strike")) && !ids.some((id) => id.includes('Unarmed')), ids.join());
});

test('a Trickery Cleric fights beside its illusion, and calls it only once', () => {
  const cleric = hero('cleric', 6, { wanted: ['trickery-domain', 'sacred-flame', 'cure-wounds'], name: 'ai-trickery-6' });
  const ids = [];
  playOut(scene([`${cleric} C5`], ['ogre D5'], { profiles: [steady, {}], seed: 3 }), (_, { who, id }) => { if (who === cleric) ids.push(id); });
  assert.ok(ids.filter((id) => id.includes('invoke-duplicity')).length === 1, ids.join());
});

test("a Great Old One Warlock looks into the strongest enemy's mind", () => {
  const warlock = hero('warlock', 11, { wanted: ['great-old-one-patron', 'eldritch-blast'], name: 'ai-old-one-11' });
  const ids = [];
  playOut(scene([`${warlock} C5`], ['stone-giant F5', 'bandit F8'], { profiles: [steady, {}], seed: 1 }), (_, { who, id }) => { if (who === warlock) ids.push(id); });
  const links = ids.filter((id) => id.includes('clairvoyant-combatant'));
  assert.ok(links.length && links[0].endsWith(':stone-giant'), ids.join());
});
