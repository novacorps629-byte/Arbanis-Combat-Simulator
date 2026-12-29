// The tactics of the subclasses outside the SRD that fight with weapons (P50 to P53): the Battle
// Master, Gloom Stalker, Oath of Vengeance, Path of the Zealot and College of Valor.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { onTurnOf, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const master = (level, ...more) => hero('fighter', level, { wanted: ['battle-master', 'greatsword', 'defense', ...more], name: `ai-master-${level}-${more.join('-')}` });
const stalker = (level) => hero('ranger', level, { wanted: ['gloom-stalker', 'longbow', 'archery'], name: `ai-stalker-${level}` });
const avenger = (level) => hero('paladin', level, { wanted: ['oath-of-vengeance', 'longsword', 'defense'], name: `ai-avenger-${level}` });
const zealot = (level) => hero('barbarian', level, { wanted: ['path-of-the-zealot', 'greataxe'], name: `ai-zealot-${level}` });
const valor = (level) => hero('bard', level, { wanted: ['college-of-valor', 'vicious-mockery', 'healing-word'], name: `ai-valor-${level}` });

const position = (who, [me, ...friends], foes, change = () => {}) => {
  const made = scene([`${who} ${me}`, ...friends], foes, { profiles: [steady, {}] });
  made.state = onTurnOf(made.state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, copy.characters[who].state, get);
  }, made.from);
  return made;
};
const both = (made, look) => { for (const tactics of ['fast', 'full']) look(turn(made, tactics), tactics); };
const uses = ({ ids }, name) => ids.some((id) => id.startsWith('feature:') && id.includes(`:${name}`));

test('an Avenger vows enmity before it attacks a strong enemy', () => {
  both(position(avenger(5), ['C5'], ['stone-giant D5']), (done, tactics) => {
    const vow = done.ids.findIndex((id) => id.includes('vow-of-enmity'));
    const blow = done.done.findIndex(({ kind }) => kind === 'attack');
    assert.ok(vow >= 0 && vow < blow, `${tactics}: ${done.ids}`);
  });
});

test('a Zealot heals itself when it is badly hurt, and not when it is well', () => {
  for (const [hp, wants] of [[12, true], [null, false]]) {
    const made = position(zealot(6), ['C5'], ['ogre D5'], (copy, mine) => { mine.active = ['barbarian:rage']; mine.hp.current = hp; });
    both(made, (done, tactics) => assert.equal(uses(done, 'warrior-of-the-gods'), wants, `${hp}, ${tactics}: ${done.ids}`));
  }
});

test('a Zealot of level 14 takes its divine form as it starts to rage', () => {
  both(position(zealot(14), ['C5'], ['stone-giant D5', 'ogre H8']), (done, tactics) =>
    assert.ok(uses(done, 'rage-of-the-gods'), `${tactics}: ${done.ids}`));
});

test('a Zealot turns to Necrotic damage against someone known to resist Radiant', () => {
  const types = (foe) => {
    const made = position(zealot(6), ['C5'], [`${foe} D5`], (copy, mine) => { mine.active = ['barbarian:rage']; });
    made.state.encounter.marks.push({ kind: 'known', label: 'Know Your Enemy', by: made.state.encounter.combatants[0].id, on: foe, ends: null, damage: null });
    return turn(made).done.filter(({ kind }) => kind === 'attack').flatMap(({ action }) => action.riders ?? []).filter(({ rider }) => rider === 'divine-fury').map(({ type }) => type);
  };
  assert.ok(types('deva').every((type) => type === 'necrotic') && types('deva').length);
  assert.ok(types('ogre').every((type) => type === 'radiant') && types('ogre').length);
});

test('a Cleric and a Druid choose a type for their strike that the target is not known to shrug off', () => {
  const cleric = hero('cleric', 7, { wanted: ['divine-strike', 'mace'], name: 'ai-strike-7' });
  const druid = hero('druid', 7, { wanted: ['primal-strike'], name: 'ai-primal-7' });
  for (const [me, rider, shrugs, type] of [
    [cleric, 'divine-strike', [], 'necrotic'],
    [cleric, 'divine-strike', ['necrotic'], 'radiant'],
    [cleric, 'divine-strike', ['necrotic', 'radiant'], 'necrotic'],
    [druid, 'primal-strike', [], 'cold'],
    [druid, 'primal-strike', ['cold', 'fire'], 'lightning'],
  ]) {
    // Without spell slots or a way to get one back, so that no spell is the better choice.
    const made = position(me, ['C5'], ['ogre D5'], (copy, mine) => {
      mine.spell_slots_spent = [4, 3, 3, 3, 2, 1, 1, 1, 1];
      mine.uses_spent = { 'druid:natural-recovery-spell': 1, 'druid:wild-shape': 3 };
      copy.learnt.left.ogre = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs, stops: [], takes: [], saves: {} };
    });
    both(made, ({ done, ids }, tactics) => {
      const riders = done.filter(({ kind }) => kind === 'attack').flatMap(({ action }) => action.riders ?? []).filter((r) => r.rider === rider);
      assert.deepEqual(riders.map((r) => r.type), [type], `${tactics}, shrugs ${shrugs}: ${ids}`);
    });
  }
});

test('a Battle Master with attacks and no movement left keeps its target in reach', () => {
  const me = master(5, 'pushing-attack', 'disarming-attack', 'maneuvering-attack');
  const { state } = position(me, ['C5'], ['ogre D5'], (copy, mine, get) => { get(me).moved = 30; });
  const asked = applyOption(withDice(state, [20, 19]), legalOptions(state).find(({ id }) => id === 'attack:Greatsword:ogre')).state;
  const [first] = legalOptions(asked);
  assert.notEqual(first.id, 'use:pushing_attack');
});

/** Every die told in the log, and a fight that ends. */
const foes = {
  5: ['ogre I5', 'bandit J7'],
  11: ['ogre I5', 'bandit-captain J7', 'ogre I9'],
  20: ['stone-giant I5', 'stone-giant I9', 'mage L2'],
};
for (const [name, make] of Object.entries({ 'Battle Master': master, 'Gloom Stalker': stalker, Avenger: avenger, Zealot: zealot, 'Bard of Valor': valor })) {
  for (const level of [5, 11, 20]) {
    test(`a level ${level} ${name} finishes test fights`, () => {
      for (const seed of [1, 2]) {
        const { state, events } = playOut(scene([`${make(level)} C5`, 'guard C7'], foes[level], { profiles: [steady, {}], seed }));
        assert.ok(state.over.winner, `seed ${seed}`);
        assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
      }
    });
  }
}

test('the five fight side by side, with both kinds of tactics', () => {
  for (const tactics of ['fast', 'full']) {
    const made = scene([`${master(11)} C4`, `${stalker(11)} A6`, `${avenger(11)} C6`, `${zealot(11)} C5`, `${valor(11)} B5`], ['stone-giant I5', 'ogre I8', 'mage L3', 'stone-giant L5'], { profiles: [steady, {}], seed: 3 });
    assert.ok(playOut(made, undefined, tactics).state.over.winner);
  }
});
