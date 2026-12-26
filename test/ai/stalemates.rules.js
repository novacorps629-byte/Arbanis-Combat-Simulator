// P28: fights that Antigravity's stress test saw stand still until the round limit. In each of them
// somebody has to do something that looks bad for now, because waiting wins nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changed } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const wizard = hero('wizard', 11, { wanted: ['evoker', 'hideous-laughter', 'fire-bolt'], name: 'stalemate-wizard' });
const rogue = hero('rogue', 11, { wanted: ['thief', 'shortbow'], name: 'stalemate-rogue' });
const sorcerer = hero('sorcerer', 11, { wanted: ['draconic-sorcery', 'fire-bolt'], name: 'stalemate-sorcerer' });
const fighter = hero('fighter', 17, { wanted: ['champion', 'greatsword'], name: 'stalemate-fighter' });
const cleric = hero('cleric', 11, { wanted: ['life-domain', 'banishment', 'sacred-flame'], name: 'stalemate-cleric' });

/** A fight between these, after a change to it. */
const between = (left, right, change, seed) => {
  const made = scene(left, right, { seed });
  return { ...made, state: changed(made.state, change, made.from) };
};
const hold = (copy, get, target, by, label, conditions, more = {}) => {
  get(target).conditions = [...conditions];
  for (const condition of conditions) {
    copy.encounter.effects.push({ id: `held-${target}-${condition}`, target, source: by, label, condition, level: 1, concentration: true, ends: null, escape_dc: null, escape_skill: null, ends_on: [], repeat_save: null, ...more });
  }
  copy.characters[by].state.concentration = label;
};
const seenHurt = (copy, get, id, now, max) => {
  get(id).hp = now;
  copy.learnt.left[id] = { damage: max - now, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: Math.ceil(max / 2), dealt: 40, deals: { fire: 40 }, spells: false, shrugs: ['fire'], saves: {} };
};

for (const tactics of ['fast', 'full']) {
  test(`the ${tactics} tactics finish the last enemy, who laughs and has 18 Hit Points left`, () => {
    for (const seed of [1, 2, 3]) {
      const made = between([`${rogue} G5`, `${wizard} C5`], ['young-red-dragon H5'], (copy, get) => {
        seenHurt(copy, get, 'young-red-dragon', 18, 178);
        hold(copy, get, 'young-red-dragon', wizard, 'Hideous Laughter', ['prone', 'incapacitated'], { repeat_on_damage: true, repeat_save: { ability: 'wis', dc: 17, at: 'end' } });
      }, seed);
      const { state } = playOut(made, () => {}, tactics);
      assert.equal(state.over.winner, 'left');
      assert.ok(state.encounter.round <= 4, `seed ${seed}: round ${state.encounter.round}`);
    }
  });

  test(`the ${tactics} tactics don't wait for a stronger friend who can't act, while the last enemy laughs`, () => {
    for (const seed of [1, 2]) {
      const made = between([`${sorcerer} C5`, `${wizard} G7`, `${fighter} A1`], ['young-red-dragon H5'], (copy, get) => {
        seenHurt(copy, get, 'young-red-dragon', 18, 178);
        // They know only that it was Bloodied late, so it may well have far more left.
        Object.assign(copy.learnt.left['young-red-dragon'], { whole: 88, bloodiedAt: 130 });
        hold(copy, get, 'young-red-dragon', wizard, 'Hideous Laughter', ['prone', 'incapacitated'], { repeat_on_damage: true });
        for (const id of [sorcerer, wizard]) copy.characters[id].state.spell_slots_spent = [4, 3, 3, 3, 2, 1];
        copy.characters[fighter].state.conditions = ['paralyzed'];
      }, seed);
      const { state } = playOut(made, () => {}, tactics);
      assert.equal(state.over.winner, 'left');
      assert.ok(state.encounter.round <= 8, `seed ${seed}: round ${state.encounter.round}`);
    }
  });

  test(`the ${tactics} tactics come down to fight when nothing else reaches the enemy and nobody else fights it`, () => {
    for (const seed of [1, 2]) {
      const made = between(['swarm-of-ravens H5'], ['swarm-of-rats C5'], (_, get) => {
        get('swarm-of-ravens').hp = 6;
        get('swarm-of-ravens').altitude = 10;
        get('swarm-of-rats').hp = 10;
      }, seed);
      const { state } = playOut(made, () => {}, tactics);
      assert.ok(state.over.winner, `seed ${seed}: somebody wins`);
      assert.ok(state.encounter.round < 20, `seed ${seed}: round ${state.encounter.round}`);
    }
  });

  test(`the ${tactics} tactics bring the last enemy back from its Banishment, and win`, () => {
    const made = between([`${cleric} C5`, `${rogue} D7`], ['stone-golem H5'], (copy, get) => {
      seenHurt(copy, get, 'stone-golem', 60, 220);
      hold(copy, get, 'stone-golem', cleric, 'Banishment', ['incapacitated'], { ends: { of: cleric, at: 'start', count: 10 } });
      get('stone-golem').away = { ...get('stone-golem').position, altitude: 0, spell: 'Banishment', by: cleric };
      get('stone-golem').position = null;
    });
    const { done, state } = turn(made, tactics);
    assert.ok(done.some(({ action }) => action.type === 'end_concentration'), done.map(({ id }) => id).join(', '));
    assert.ok(state.encounter.combatants.find(({ id }) => id === 'stone-golem').position);
  });
}
