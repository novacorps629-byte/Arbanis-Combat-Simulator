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
const champion = hero('fighter', 5, { wanted: ['champion', 'greatsword'], name: 'stalemate-champion' });
const priest = hero('cleric', 5, { wanted: ['life-domain'], name: 'stalemate-priest' });
const witch = hero('witch', 5, { wanted: ['cauldron-witch', 'hideous-laughter'], name: 'stalemate-witch' });
const paladin = hero('paladin', 11, { wanted: ['oath-of-vengeance', 'magic-weapon', 'longsword'], name: 'stalemate-paladin' });
const monk = hero('monk', 11, { wanted: ['warrior-of-shadow', 'spear'], name: 'stalemate-monk' });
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

  test(`the ${tactics} tactics go for a last enemy who laughs and is still healthy`, () => {
    for (const seed of [1, 2]) {
      const made = between([`${witch} B4`, `${champion} D5`, `${priest} C5`], ['troll H5'], (copy, get) => {
        hold(copy, get, 'troll', witch, 'Hideous Laughter', ['prone', 'incapacitated'], { repeat_on_damage: true });
      }, seed);
      let hurt = null;
      playOut(made, (state) => { if (hurt === null && state.encounter.combatants.find(({ id }) => id === 'troll').hp < 94) hurt = state.encounter.round; }, tactics);
      assert.ok(hurt !== null && hurt <= 2, `seed ${seed}: first hurt in round ${hurt}`);
    }
  });

  test(`the ${tactics} tactics let whoever holds the last enemy strike it, when nobody else is there`, () => {
    const made = between([`${witch} C5`], ['ogre E5'], (copy, get) => hold(copy, get, 'ogre', witch, 'Hideous Laughter', ['prone', 'incapacitated'], { repeat_on_damage: true }));
    assert.ok(turn(made, tactics).done.some(({ target }) => target === 'ogre'));
  });

  test(`the ${tactics} tactics begin with the laughing Ogre beside them, and let the other one sleep`, () => {
    for (const seed of [1, 2, 3]) {
      const made = between([`${champion} C5`, `${wizard} A5`], ['ogre D5', 'ogre L5'], (copy, get) => {
        hold(copy, get, 'ogre-1', wizard, 'Hideous Laughter', ['prone', 'incapacitated'], { repeat_on_damage: true });
        hold(copy, get, 'ogre-2', wizard, 'Sleep', ['unconscious', 'prone'], { ends_on: ['damage'], concentration: false });
      }, seed);
      const struck = turn(made, tactics).done.filter(({ kind }) => kind === 'attack').map(({ target }) => target);
      assert.ok(struck.length >= 2 && struck.every((id) => id === 'ogre-1'), `seed ${seed}: ${struck}`);
    }
  });

  test(`the ${tactics} tactics don't move Magic Weapon from one friend to another`, () => {
    const made = between([`${paladin} C5`, `${monk} D5`], ['stone-giant R10'], (copy) => {
      const plain = { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0 };
      copy.encounter.marks.push({ kind: 'modifier', label: 'Magic Weapon', by: paladin, on: monk, ends: null, damage: null, modifier: { ...plain, weapon: { attack: 'Spear', bonus: 1 } }, level: 2 });
    });
    assert.ok(!turn(made, tactics).ids.some((id) => id.includes('magic-weapon')));
  });

  test(`the ${tactics} tactics let one of two casters bring back an enemy, and the other hold on`, () => {
    const made = between([`${wizard} C5`, `${cleric} C6`], ['ogre H5', 'ogre H7'], (copy, get) => {
      for (const [id, by] of [['ogre-1', wizard], ['ogre-2', cleric]]) {
        hold(copy, get, id, by, 'Banishment', ['incapacitated'], { ends: { of: by, at: 'start', count: 10 } });
        const ogre = get(id);
        ogre.away = { ...ogre.position, altitude: 0, spell: 'Banishment', by };
        ogre.position = null;
      }
    });
    const { ids, state } = turn(made, tactics);
    assert.ok(ids.some((id) => id.startsWith('action:end_concentration')), ids.join());
    assert.equal(state.encounter.combatants.filter(({ away }) => away).length, 1);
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

  test(`the ${tactics} tactics come up from under the ground when nobody else fights`, () => {
    const made = between(['badger F5'], ['baboon F6', 'cat G5', 'crab G6'], (_, get) => { get('badger').altitude = -5; });
    const { state } = playOut(made, () => {}, tactics);
    assert.ok(state.over.winner);
    assert.ok(state.encounter.round < 15, `round ${state.encounter.round}`);
  });

  for (const [says, left, right, under, over] of [
    ['a burrower with a rock to throw comes up, because it can\'t throw from there', ['earth-elemental I2'], [`${fighter} F4`, `${cleric} E5`], ['earth-elemental', -10], null],
    ['so does an Ankheg, whose acid doesn\'t go through the ground', ['ankheg M1'], ['troll K2', 'troll J4'], ['ankheg', -10], null],
    ['nobody stands above a burrowed Badger while its friend is in reach', ['badger I1', 'baboon A2'], ['cat I2', 'commoner J1', 'crab J2', 'deer K1'], ['badger', -5], null],
    ['a burrower and a flyer who both fight up close meet on the ground', ['giant-badger C2'], ['giant-owl A1'], ['giant-badger', -5], ['giant-owl', 10]],
  ]) {
    test(`with the ${tactics} tactics, ${says}`, () => {
      const made = between(left, right, (_, get) => { for (const [id, altitude] of [under, over].filter(Boolean)) get(id).altitude = altitude; }, 1);
      const { state } = playOut(made, () => {}, tactics);
      assert.ok(state.over.winner);
      assert.ok(state.encounter.round <= 20, `round ${state.encounter.round}`);
    });
  }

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
