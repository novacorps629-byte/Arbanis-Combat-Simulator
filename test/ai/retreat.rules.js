// Running away from the middle of its enemies: out of there first, and not Dodging until it falls
// (Antigravity's review of the bestiary's fourth batch, P38).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed } from '../rules/arena.js';
import { hold } from '../rules/dummies.js';
import { scene, turn } from './tactics.js';

/** The turn of someone with few Hit Points left between two giants, with `change` made first. */
const beset = (who, hp, change = () => {}, enemies = ['fire-giant G5', 'fire-giant K5']) => {
  const made = scene([`${who} J6`], enemies, { profiles: ['cunning-mastermind'] });
  made.state = changed(made.state, (copy, get) => { get(who).hp = hp; change(copy, get); });
  return ['fast', 'full'].map((tactics) => turn(made, tactics));
};

test('whoever runs away from between its enemies Disengages and goes', () => {
  for (const [who, hp] of [['undead-champion', 25], ['old-vampire', 20], ['vampire', 20]]) {
    for (const { ids } of beset(who, hp)) {
      assert.ok(ids.includes('action:disengage') && !ids.includes('action:dodge'), `${who}: ${ids}`);
      assert.ok(ids.some((id) => id.startsWith('move:')), `${who}: ${ids}`);
    }
  }
});

test('it leaves behind whoever it has Grappled', () => {
  for (const { ids, state } of beset('old-vampire', 20, (copy) => hold(copy, 'old-vampire', 'ogre', { label: 'Grave Strike' }), ['fire-giant G5', 'ogre K5'])) {
    assert.ok(ids.some((id) => id.startsWith('move:')) && !ids.includes('action:dodge'), `${ids}`);
    assert.equal(state.encounter.effects.filter(({ source }) => source === 'old-vampire').length, 0);
  }
});

test('held where it stands, it fights on', () => {
  for (const { ids } of beset('undead-champion', 25, (_, get) => get('undead-champion').conditions.push('restrained'))) {
    assert.ok(!ids.includes('action:dodge') && ids.length > 1, `${ids}`);
  }
});
