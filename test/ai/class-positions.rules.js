// P28: positions with one clearly best move for every class, at levels 5 to 17, for both kinds of tactics.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getsThrough } from '../../src/ai/score.js';
import { effectOf } from '../../src/rules/effects.js';
import { observe, viewOf } from '../../src/rules/fight.js';
import { changed, content } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { classPositions } from './class-positions.js';
import { scene, turn } from './tactics.js';

/** Positions that a kind of tactics gets wrong. A new one goes here only with its reason. */
const MISSES = { fast: [], full: [] };

const setUp = ({ left, right, as, map, change }) => {
  const made = scene(left, right, { profiles: [as, {}], map });
  return { ...made, state: change ? changed(made.state, change, made.from) : made.state };
};

test('every class has at least two positions with one best move', () => {
  for (const { id } of Object.values(content.catalog.classes)) {
    assert.ok(classPositions.filter((position) => position.class === id).length >= 2, id);
  }
});

for (const tactics of ['fast', 'full']) {
  for (const name of new Set(classPositions.map((position) => position.class))) {
    test(`the ${tactics} tactics find the best move of a ${name} in every position but the listed ones`, () => {
      const mine = classPositions.filter((position) => position.class === name);
      const missed = mine.filter((position) => !position.best(turn(setUp(position), tactics))).map(({ says }) => says);
      assert.deepEqual(missed, MISSES[tactics].filter((says) => mine.some((position) => position.says === says)));
    });
  }
}

test('the tactics know what Agonizing Blast adds to each beam, and Empowered Evocation to one damage roll', () => {
  const warlock = hero('warlock', 5, { wanted: ['fiend-patron', 'eldritch-blast', 'agonizing-blast'], name: 'knows-warlock' });
  const { state } = scene([`${warlock} C5`], ['ogre H5']);
  const blast = effectOf(state, { type: 'cast', id: warlock, spell: 'eldritch-blast', targets: ['ogre'] });
  const { spell_damage: [{ bonus }] } = viewOf(state, warlock);
  assert.ok(bonus > 0);
  assert.equal(blast.times, 2);
  assert.equal(blast.damage.flat, bonus);
  const evoker = hero('wizard', 10, { wanted: ['evoker', 'fireball'], name: 'knows-evoker' });
  const { state: other } = scene([`${evoker} C5`], ['ogre H5']);
  const [{ bonus: more }] = viewOf(other, evoker).spell_damage;
  assert.equal(effectOf(other, { type: 'cast', id: evoker, spell: 'fireball', slot_level: 3 }).damage.flat, more);
  assert.equal(effectOf(other, { type: 'cast', id: evoker, spell: 'magic-missile', slot_level: 1 }).damage.flat, 1 + more / 3);
});

test('a monster that breathes fire is taken to mind fire less, until fire has done all of its damage to it', () => {
  const sorcerer = hero('sorcerer', 5, { wanted: ['draconic-sorcery', 'fire-bolt'], name: 'knows-sorcerer' });
  const worth = (takes) => {
    const { state, from } = scene([`${sorcerer} C5`], ['chimera H5']);
    const after = changed(state, (copy) => { copy.learnt.left.chimera = { deals: { fire: 20 }, dealt: 20, takes }; }, from);
    const target = observe(after, 'left').creatures.find(({ id }) => id === 'chimera');
    return getsThrough({ profile: { cunning: 0.7 } }, { damage: { types: ['fire'] } }, target);
  };
  assert.equal(worth([]), 0.5);
  assert.equal(worth(['fire']), 1);
});
