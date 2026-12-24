// Reading which attacks a Multiattack allows, for every creature in the SRD.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitsMultiattack, readMultiattack } from '../../src/rules/multiattack.js';
import { legalOptions, observe } from '../../src/rules/fight.js';
import { calmly, content, fight, onTurnOf } from './arena.js';

const read = (text, ...known) => readMultiattack(text, known);

test('each way a Multiattack is worded', () => {
  assert.deepEqual(read('The armor makes two Slam attacks.', 'Slam'), [[['Slam'], ['Slam']]]);
  const mix = read('The bandit makes two attacks, using Scimitar and Pistol in any combination.', 'Scimitar', 'Pistol');
  assert.ok(fitsMultiattack(mix, ['Pistol', 'Scimitar']) && fitsMultiattack(mix, ['Pistol', 'Pistol']));
  const each = read('The bear makes one Bite attack and one Claw attack.', 'Bite', 'Claw');
  assert.ok(fitsMultiattack(each, ['Claw', 'Bite']) && !fitsMultiattack(each, ['Bite', 'Bite']));
  const or = read('The devil makes one Claws attack and one Tail attack, or it makes two Hurl Flame attacks.', 'Claws', 'Tail', 'Hurl Flame');
  assert.ok(fitsMultiattack(or, ['Hurl Flame', 'Hurl Flame']) && !fitsMultiattack(or, ['Claws', 'Hurl Flame']));
  const swap = read('The roc makes two Beak attacks. It can replace one attack with a Talons attack.', 'Beak', 'Talons');
  assert.ok(fitsMultiattack(swap, ['Talons', 'Beak']) && !fitsMultiattack(swap, ['Talons', 'Talons']));
  assert.equal(read('The hydra makes as many Bite attacks as it has heads.', 'Bite'), null);
});

test('every SRD Multiattack is read, and gives as many attacks as the engine counts', () => {
  const plain = (name) => name.replace(/ \(.*\)$/, '');
  const different = {};
  for (const { id, actions, multiattack } of Object.values(content.catalog.monsters)) {
    const text = actions.find(({ name }) => name.startsWith('Multiattack'))?.text;
    if (!text) continue;
    const ways = readMultiattack(text, actions.filter((a) => a.attack).map((a) => plain(a.name)), 'same', multiattack);
    const most = ways && Math.max(...ways.map((way) => way.length));
    if (most !== multiattack) different[id] = [multiattack, most];
  }
  // The Clay Golem's third attack needs Hasten (page 274), which is only text so far.
  assert.deepEqual(different, { 'clay-golem': [2, 3] });
});

/** Every order in which a creature can attack someone beside it, until it has no attack left. */
function attackTurns(id, beside, target = 'zombie') {
  const turns = new Set();
  const start = onTurnOf(fight([`${id} C3`], [`${target} ${beside}`]), id, (_, get) => {
    get(target).hp = 500;
  });
  const go = (state, made) => {
    const attacks = legalOptions(state).filter(({ kind, action }) => kind === 'attack' && action.type === 'attack' && action.attack !== 'Unarmed Strike');
    if (attacks.length) return attacks.forEach((option) => go(calmly(state, option).state, [...made, option.action.attack]));
    turns.add(made.toSorted().join(', '));
    assert.equal(observe(state, 'left').creatures.find((x) => x.id === id).attacksLeft, 0, `${id} has no attack left after ${made}`);
  };
  go(start, []);
  return [...turns].toSorted();
}

test('"or it makes": one way or the other, and none left over (pages 262, 274 and 306)', () => {
  assert.deepEqual(attackTurns('barbed-devil', 'D3'), ['Claws, Tail', 'Hurl Flame, Hurl Flame']);
  assert.deepEqual(attackTurns('clay-golem', 'E3'), ['Slam, Slam']);
  assert.deepEqual(attackTurns('medusa', 'D3'), ['Claw, Claw, Snake Hair', 'Poison Ray, Poison Ray, Poison Ray']);
});

test('the Oni and the Vampire attack twice (pages 312 and 335)', () => {
  assert.deepEqual(attackTurns('oni', 'E3'), ['Claw, Claw', 'Nightmare Ray, Nightmare Ray']);
  assert.deepEqual(attackTurns('vampire', 'D3'), ['Grave Strike (Vampire Form Only), Grave Strike (Vampire Form Only)']);
});

test('the Hydra bites once for each of its five heads, the Dryad and the Mummy Lord attack once (pages 282, 300 and 309)', () => {
  assert.deepEqual(attackTurns('hydra', 'F3', 'stone-golem'), ['Bite, Bite, Bite, Bite, Bite']);
  assert.deepEqual(attackTurns('dryad', 'D3'), ['Thorn Burst', 'Vine Lash']);
  assert.deepEqual(attackTurns('mummy-lord', 'D3'), ['Channel Negative Energy', 'Rotting Fist']);
  // Without a number of heads its text says nothing about how many.
  assert.equal(read('The hydra makes as many Bite attacks as it has heads.', 'Bite'), null);
});

test('the tactics count as many attacks as the text gives', () => {
  for (const [id, attacks] of [['barbed-devil', 2], ['clay-golem', 2], ['medusa', 3], ['oni', 2], ['vampire', 2], ['hydra', 5]]) {
    const state = fight([`${id} C3`], ['zombie H8']);
    assert.equal(observe(state, 'left').creatures.find((x) => x.id === id).attacksPerAction, attacks, id);
  }
});
