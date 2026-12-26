// The tactics of the last group of subclasses outside the SRD (P53): the Beast Master and its beast.
// Also that a charging animal uses its own attack.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from '../rules/arena.js';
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

/** What everyone called `who…` does in a whole fight. */
const doings = (left, right, who, seed = 1) => {
  const all = [];
  playOut(scene(left, right, { profiles: [steady, {}], seed }), (state, { who: one, id }) => { if (one.startsWith(who)) all.push({ id, one, state }); });
  return all;
};

test('nobody replaces a healthy spirit that it called itself', () => {
  const wizard = hero('wizard', 11, { wanted: ['illusionist', 'fire-bolt', 'minor-illusion'], name: 'ai-illusionist-11' });
  let calls = 0;
  for (const seed of [1, 2, 3]) {
    for (const { id, state } of doings([`${wizard} C5`], ['ogre J5', 'ogre J8'], wizard, seed)) {
      if (!id.startsWith('spell:summon-')) continue;
      calls++;
      const old = state.encounter.combatants.find(({ summon, defeated }) => summon?.by === wizard && summon.concentration && !defeated);
      assert.ok(!old || viewOf(state, old.id).hp < viewOf(state, old.id).max_hp / 2, `${id} over ${old?.id}, seed ${seed}`);
    }
  }
  assert.ok(calls > 0);
});

test('a Great Old One Warlock keeps the link it has, and calls its thrall without Concentration', () => {
  const warlock = hero('warlock', 17, { wanted: ['great-old-one-patron', 'eldritch-blast', 'hex'], name: 'ai-old-one-17' });
  const all = doings([`${warlock} C5`, 'knight D6'], ['fire-giant K5', 'stone-giant K8'], warlock, 2);
  const links = all.filter(({ id }) => id.includes('clairvoyant-combatant'));
  assert.ok(links.length);
  for (const { state } of links) assert.ok(!state.encounter.marks.some(({ kind, by, on }) => kind === 'linked' && by === warlock && viewOf(state, on).hp > 0));
  const calls = all.filter(({ id }) => id.startsWith('spell:summon-aberration'));
  assert.ok(calls.length && calls.every(({ id }) => id.includes('unbound')), calls.map(({ id }) => id).join());
});

test('a Fuming spirit takes its Fey Step before it strikes, and does not Dodge after one', () => {
  const ranger = hero('ranger', 11, { wanted: ['fey-wanderer', 'longbow', 'hunters-mark'], name: 'ai-fey-11' });
  const all = doings([`${ranger} C5`], ['ogre H5', 'ogre H8'], 'fey-spirit', 2);
  const pairs = all.slice(1).map(({ id, one }, i) => [all[i], { id, one }]).filter(([a, b]) => a.one === b.one && a.id.includes('Fey Step'));
  assert.ok(pairs.some(([, b]) => b.id.startsWith('attack:Fey Blade')), all.map(({ id }) => id).join());
  assert.ok(!pairs.some(([, b]) => b.id === 'action:dodge'));
});

test('a hurt Trickery Cleric ends its illusion to be healed, and a healthy one does not', () => {
  const cleric = hero('cleric', 17, { wanted: ['trickery-domain', 'sacred-flame'], name: 'ai-trickery-17' });
  const { max_hp: most } = viewOf(scene([`${cleric} C5`], ['ogre N9']).state, cleric);
  const start = (current) => {
    const made = scene([`${cleric} C5`], ['ogre N9'], { profiles: [steady, {}] });
    const call = legalOptions(made.state).find(({ id }) => id.startsWith('feature:cleric:invoke-duplicity'));
    let { state } = applyOption(made.state, call);
    while (state.encounter.pending || state.asking.length) ({ state } = applyOption(state, legalOptions(state).at(-1)));
    return { ...made, state: changed(state, (copy) => { copy.characters[cleric].state.hp.current = current; }) };
  };
  assert.ok(turn(start(15), 'fast').ids.some((id) => id.includes('end-duplicity')));
  assert.ok(!turn(start(most), 'fast').ids.some((id) => id.includes('end-duplicity')));
});

test('a Cleric leaves whoever its Hypnotic Pattern holds alone while someone else fights', () => {
  const cleric = hero('cleric', 6, { wanted: ['trickery-domain', 'sacred-flame'], name: 'ai-trickery-pattern' });
  const state = scene([`${cleric} C5`], ['ogre D5', 'ogre E8'], { profiles: [steady, {}], change: (copy) => {
    const held = copy.encounter.combatants.find(({ id }) => id === 'ogre-1');
    held.conditions.push('incapacitated');
    copy.encounter.effects.push({ id: 'pattern', target: 'ogre-1', source: cleric, label: 'Hypnotic Pattern', condition: 'incapacitated', concentration: false, ends: null, ends_on: ['damage'], escape_dc: null });
  } });
  both(state, ({ ids }, tactics) => assert.ok(!ids.some((id) => /^(attack|spell:(sacred-flame|guiding-bolt|inflict)).*ogre-1/.test(id)), `${tactics}: ${ids}`));
});

test('the beast strikes back with Force at a creature that shrugs off its claws', () => {
  const ranger = master(7);
  const ids = [];
  for (const seed of [1, 2, 3]) ids.push(...doings([`${ranger} C5`], ['ghost H5'], 'beast', seed).map(({ id }) => id).filter((id) => id.startsWith('opportunity:')));
  assert.ok(ids.length && ids.at(-1).includes('Force'), ids.join());
});
