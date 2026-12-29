// How monsters fight (Build Plan, P34): who they go for, when they walk away from a fight in front of
// them, what a boss saves its Legendary Resistance for, and who runs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { worthResisting } from '../../src/ai/boss.js';
import { fullProfile } from '../../src/ai/profile.js';
import { lookAt } from '../../src/ai/score.js';
import { failedSave } from '../../src/rules/effects.js';
import { tacticsOf } from '../../src/run/quick.js';
import { changed, content, withDiceIn } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { like, scene, turn } from './tactics.js';

const { monsters } = content.catalog;
const KINDS = ['fast', 'full'];
const aims = ({ done }) => done.filter(({ kind }) => kind === 'attack').map(({ target }) => target);

for (const tactics of KINDS) {
  test(`with the ${tactics} tactics, nobody spends the first round on Crann when Karzith is there too`, () => {
    for (const profile of ['eager-raiders', 'road-ambushers', 'disciplined-soldiers']) {
      const at = aims(turn(scene(['bandit K5'], ['ailsa-kit D10', 'karzith G7'], { profiles: [profile, {}] }), tactics));
      assert.ok(at.length, profile);
      assert.ok(!at.includes('crann'), `${profile}: ${at}`);
    }
  });

  test(`with the ${tactics} tactics, a Tough doesn't walk out of a melee to shoot`, () => {
    const { done, ids } = turn(scene(['tough F5'], ['karzith G5'], { profiles: ['eager-raiders', {}] }), tactics);
    assert.ok(!done.some(({ to }) => to), ids.join(', '));
    assert.deepEqual([...new Set(aims({ done }))], ['karzith']);
  });
}

// --- Legendary Resistance -----------------------------------------------------------------------------

/** Whether this creature would spend a use, asked with this. */
function spends(asked, { who = 'vampire', hp, amount = 3 } = {}) {
  const { state } = scene([`${who} C5`], ['knight H5'], { profiles: ['cunning-mastermind', {}] });
  const now = hp ? changed(state, (_, get) => { get(who).hp = hp; }) : state;
  return worthResisting(lookAt(observe(now, 'left'), who, fullProfile(like('cunning-mastermind'))), { feature: '', amount, ...asked });
}
const stake = ({ dice = 0, half = false, types = ['fire'], ...rest } = {}) => ({ stake: { roll: 'save', half, damage: { dice, flat: 0, types: dice ? types : [] }, ...rest } });

test('a boss stops what takes its turns, and lets a fall pass', () => {
  assert.equal(spends(stake({ conditions: [{ condition: 'paralyzed', repeat_save: true }] })), true);
  assert.equal(spends(stake({ conditions: [{ condition: 'stunned' }] }), { amount: 1 }), true);
  assert.equal(spends(stake({ conditions: [{ condition: 'gone' }] }), { amount: 1 }), true, 'Banishment');
  assert.equal(spends(stake({ conditions: [{ condition: 'prone' }] }), { amount: 1 }), false);
});

test('a boss lets small damage through, but not what would drop it', () => {
  assert.equal(spends(stake({ dice: 9, half: true })), false);
  assert.equal(spends(stake({ dice: 28, half: true }), { hp: 20 }), true);
  assert.equal(spends(stake({ dice: 28, half: true, types: ['fire'] }), { who: 'adult-red-dragon', hp: 20 }), false, 'fire does nothing to it');
});

test('a boss resists what it knows nothing about', () => {
  assert.equal(spends({ stake: undefined }), true);
});

test('a boss that isn\'t concentrating on anything spends nothing on Concentration', () => {
  assert.equal(spends({ feature: 'Concentration' }), false);
});

test('what a Legendary Resistance is asked for comes with what the failed save would do', () => {
  const made = scene(['comparison-wizard C5'], ['adult-black-dragon H5'], {});
  const seen = [];
  for (let seed = 1; seed < 40 && !seen.length; seed++) {
    let { state } = scene(['comparison-wizard C5'], ['adult-black-dragon H5'], { seed });
    for (let i = 0; i < 60 && !state.over && !seen.length; i++) {
      const { asked } = state.encounter.pending ? observe(state, 'right') : {};
      if (asked?.kind === 'legendary_resistance') seen.push(asked);
      state = applyOption(state, decide(state, made.profiles, 'fast')).state;
    }
  }
  assert.ok(seen[0]?.stake?.damage, JSON.stringify(seen));
  assert.ok(seen[0].amount >= 1);
});

/**
 * What a boss is asked about Legendary Resistance after a save that shows 1, and what it answers.
 * `dice` are the ones thrown before that save.
 */
function answers(left, boss, pick, { change = () => {}, dice = [], profile = 'proud-dragon' } = {}) {
  const id = boss.split(' ')[0];
  const made = scene(left, [boss], { profiles: [{}, profile] });
  const start = changed(made.state, (copy, get) => change(get(id), copy, get), made.from);
  const option = legalOptions(start).find(pick);
  if (!option) assert.fail(`no such option: ${legalOptions(start).map((x) => x.id).join(' ')}`);
  let { state } = applyOption(withDiceIn(made.from, start, ...dice, [20, 1]), option);
  for (let i = 0; i < 12 && state.encounter.pending; i++) {
    const { asked } = observe(state, 'right');
    const next = decide(state, made.profiles, 'fast');
    if (asked?.kind === 'legendary_resistance') return { asked, spends: !/^No/.test(next.label), hp: state.encounter.combatants.find((x) => x.id === id).hp };
    ({ state } = applyOption(state, next));
  }
  throw new Error('It was never asked.');
}

test('fire that does nothing to a red dragon costs it no Legendary Resistance', () => {
  const { asked, spends: yes } = answers(['red-dragon-wyrmling B5'], 'adult-red-dragon D5', ({ action }) => action.type === 'save_action' && action.ability === 'Fire Breath');
  assert.equal(asked.stake.damage.dice, 0);
  assert.equal(yes, false);
});

test('only the part of a spell that gets through counts, also when a boss is nearly down', () => {
  const priest = hero('cleric', 9, { wanted: ['flame-strike'], name: 'boss-priest' });
  const strike = (hp) => answers([`${priest} B5`], 'adult-red-dragon H5', ({ action }) => action.type === 'cast' && action.spell === 'flame-strike', { change: (me) => { me.hp = hp; } });
  // 5d6 Radiant gets through, and 5d6 Fire doesn't (page 131).
  assert.equal(strike(30).asked.stake.damage.dice, 17.5);
  assert.equal(strike(12).spends, true, 'that would drop it');
});

test('a boss doesn\'t spend its last use on a new save against being Poisoned', () => {
  const asked = { feature: 'Ray of Sickness', amount: 1, against: ['poisoned'], stake: { roll: 'save', damage: { dice: 0, flat: 0, types: [] }, conditions: [{ condition: 'poisoned', rounds: 1 }] } };
  assert.equal(spends(asked), false);
});

test('a boss spends its last use on a new save against being Paralyzed', () => {
  const { state } = scene(['vampire C5'], ['knight H5'], { profiles: ['cunning-mastermind', {}] });
  const held = lookAt(observe(state, 'left'), 'vampire', fullProfile(like('cunning-mastermind')));
  held.me.conditions = ['paralyzed', 'incapacitated'];
  const stakes = { roll: 'save', damage: { dice: 0, flat: 0, types: [] }, conditions: [{ condition: 'paralyzed', rounds: 1 }] };
  assert.equal(worthResisting(held, { feature: 'Hold Monster', amount: 1, stake: stakes }), true);
});

test('what stands behind a save by name is known: a zone, a Trip Attack, a new save', () => {
  const { state } = scene(['bandit C5'], ['vampire H5']);
  const none = { dice: 0, flat: 0, types: [] };
  const about = (more, type = 'move') => failedSave(state, more, { type, id: 'bandit' });
  // The engine tells what gets through a creature's Immunity and Resistance.
  assert.deepEqual(about({ feature: '', against: [], deals: 16 }), { roll: 'save', damage: { ...none, dice: 16 }, conditions: [] });
  assert.deepEqual(about({ feature: 'Trip Attack', against: ['prone'], deals: 0 }, 'attack').conditions, [{ condition: 'prone' }]);
  assert.deepEqual(about({ feature: 'Hold Monster', against: ['paralyzed'], deals: 0 }, 'next_turn').conditions, [{ condition: 'paralyzed', rounds: 1 }]);
  assert.equal(about({ feature: 'Something Else', against: [] }), null, 'it could be anything');
});

test('a boss keeps its last use when only its own Concentration is at stake', () => {
  const { state } = scene(['mummy-lord C5'], ['knight H5'], { profiles: ['steadfast-guardian', {}] });
  const seen = lookAt(observe(state, 'left'), 'mummy-lord', fullProfile(like('steadfast-guardian')));
  Object.assign(seen.me, { concentrating: 'insect-plague', holding: { level: 5 } });
  seen.held = 1000;
  assert.equal(worthResisting(seen, { feature: 'Concentration', amount: 2 }), true);
  assert.equal(worthResisting(seen, { feature: 'Concentration', amount: 1 }), false);
});

test('the damage of a spell\'s zone is known when a boss walks into it', () => {
  const priest = hero('cleric', 9, { wanted: ['spirit-guardians'], name: 'boss-spirits' });
  const made = scene([`${priest} B5`], ['tarrasque K5'], { profiles: [{}, 'rampaging-titan'] });
  const cast = legalOptions(made.state).find(({ action }) => action.type === 'cast' && action.spell === 'spirit-guardians');
  let { state } = applyOption(made.state, cast);
  state = changed(state, (copy, get) => {
    copy.encounter.turn = copy.encounter.order.indexOf('tarrasque');
    get('tarrasque').position = { ...get(priest).position, x: get(priest).position.x + 1 };
  }, made.from);
  const { state: after } = applyOption(withDiceIn(made.from, state, [20, 1], [20, 1]), legalOptions(state).find(({ id }) => id === 'end-turn'));
  const { asked } = observe(after, 'right');
  assert.equal(asked?.kind, 'legendary_resistance');
  assert.ok(asked.stake.damage.dice >= 13.5 && asked.stake.damage.dice < 40, JSON.stringify(asked));
  assert.match(decide(after, made.profiles, 'fast').label, /^No/);
});

// --- who runs -----------------------------------------------------------------------------------------

const hurt = (who, profile, foes, hp) => {
  const made = scene([`${who} C5`], foes, { profiles: [profile, {}] });
  return turn({ ...made, state: changed(made.state, (_, get) => { get(who).hp = hp; }, made.from) }, 'fast');
};
const leaves = ({ ids, state }, who) => ids.includes('move:leave') || state.fled.some(({ id }) => id === who);

test('a dragon that has nearly lost flies off, and one in its lair fights on', () => {
  const foes = ['knight H5', 'knight H6', 'knight H7', 'knight H8'];
  assert.ok(leaves(hurt('adult-red-dragon', tacticsOf(monsters['adult-red-dragon']), foes, 25), 'adult-red-dragon'));
  assert.ok(!leaves(hurt('adult-red-dragon', tacticsOf(monsters['adult-red-dragon'], true), foes, 25), 'adult-red-dragon'));
});

test('nobody clever runs from an enemy that is about to fall', () => {
  assert.ok(!leaves(hurt('adult-red-dragon', 'proud-dragon', ['commoner F5'], 40), 'adult-red-dragon'));
});

// --- a style for each kind ----------------------------------------------------------------------------

test('each kind of monster has a style that fits it', () => {
  const styles = {
    'adult-red-dragon': 'proud-dragon', 'young-green-dragon': 'proud-dragon', 'red-dragon-wyrmling': 'eager-raiders', 'dragon-turtle': 'eager-raiders',
    'pit-fiend': 'cruel-fiend', balor: 'cruel-fiend', dretch: 'eager-raiders', tarrasque: 'rampaging-titan',
    'mummy-lord': 'steadfast-guardian', 'sphinx-of-lore': 'steadfast-guardian', vampire: 'cunning-mastermind', mage: 'cunning-mastermind',
    'dying-elder-dragon': 'steadfast-guardian', 'waking-elder-dragon-silver': 'steadfast-guardian', 'undead-champion': 'steadfast-guardian',
    'tomb-knight-captain': 'disciplined-soldiers', 'stair-guard': 'disciplined-soldiers',
  };
  for (const [id, style] of Object.entries(styles)) assert.equal(tacticsOf(monsters[id]), style, id);
  assert.equal(tacticsOf(monsters.lich, true), 'steadfast-guardian');
  assert.equal(tacticsOf(monsters.troll, true), 'eager-raiders');
});

test('whoever guards something never runs', () => {
  for (const id of ['steadfast-guardian', 'cruel-fiend', 'rampaging-titan', 'disciplined-soldiers']) assert.equal(content.profiles.get(id).retreat.whenHpBelow, 0, id);
});
