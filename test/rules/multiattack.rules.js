// Reading which attacks a Multiattack allows, for every creature in the SRD.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitsMultiattack, readMultiattack } from '../../src/rules/multiattack.js';
import { content } from './arena.js';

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
    const ways = readMultiattack(text, actions.filter((a) => a.attack).map((a) => plain(a.name)));
    const most = ways && Math.max(...ways.map((way) => way.length));
    if (most !== multiattack) different[id] = [multiattack, most];
  }
  // The engine adds up alternatives ("or it makes") and misses four. The text is right, and for
  // the first three it is what limits them. None of these is a stage 1 creature.
  assert.deepEqual(different, {
    'barbed-devil': [4, 2],
    'clay-golem': [5, 3],
    medusa: [6, 3],
    dryad: [null, 1],
    'mummy-lord': [null, 1],
    oni: [null, 2],
    vampire: [null, 2],
  });
});
