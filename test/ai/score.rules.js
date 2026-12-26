// P09: the scoring unit, and what is known about an enemy (src/ai/score.js, react.js, profile.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observe, legalOptions, applyOption, whoDecides } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { fullProfile } from '../../src/ai/profile.js';
import { answerFor } from '../../src/ai/react.js';
import { estimate, failChance, hitChance, lookAt, shareLost, worthOn } from '../../src/ai/score.js';
import { checkProfile } from '../../src/run/formats.js';
import { changed, content, fight, onTurnOf, strike, withDice } from '../rules/arena.js';
import { scene } from './tactics.js';

const close = (one, two) => assert.ok(Math.abs(one - two) < 1e-9, `${one} and ${two}`);
const looking = (left, right, profile = {}) => {
  const state = onTurnOf(fight(left, right), left[0].split(' ')[0]);
  return lookAt(observe(state, 'left'), left[0].split(' ')[0], fullProfile(profile));
};

test('the chance to hit counts natural 1s and 20s, Advantage and Disadvantage', () => {
  close(hitChance(5, 15), 0.55);
  close(hitChance(5, 40), 0.05);
  close(hitChance(20, 10), 0.95);
  close(hitChance(5, 15, 1), 1 - 0.45 ** 2);
  close(hitChance(5, 15, -1), 0.55 ** 2);
  close(failChance(13, 2), 0.5);
  close(failChance(5, 10), 0);
});

test('damage is worth more the closer it comes to dropping someone, and nothing beyond that', () => {
  close(shareLost(10, 10, 10), 1);
  assert.equal(shareLost(30, 10, 10), shareLost(10, 10, 10));
  assert.ok(shareLost(5, 5, 40) > shareLost(5, 40, 40) * 3);
  let last = 0;
  for (let damage = 1; damage <= 40; damage++) {
    assert.ok(shareLost(damage, 40, 40) > last);
    last = shareLost(damage, 40, 40);
  }
});

test('damage, healing and control are in one unit, so they can be compared', () => {
  const about = looking(['cleric C3', 'fighter C5'], ['ogre E3']);
  const [ogre] = about.foes;
  const slam = { roll: 'attack', bonus: 5, critical: 20, melee: true, damage: { dice: 7, flat: 3, types: [] } };
  const hold = { roll: 'save', ability: 'wis', dc: 13, damage: { dice: 0, flat: 0, types: [] }, conditions: [{ condition: 'paralyzed', repeat_save: 'end_turn' }] };
  const heal = { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, heal: 12 };
  const fighter = about.friends.find(({ id }) => id === 'fighter');
  assert.ok(worthOn(about, slam, ogre) > 0);
  assert.ok(worthOn(about, hold, ogre) > worthOn(about, slam, ogre), 'holding someone strong beats scratching them');
  assert.equal(worthOn(about, heal, fighter), 0, 'nobody is hurt');
  const down = { ...fighter, left: 0, down: true };
  assert.ok(worthOn(about, heal, down) > worthOn(about, heal, { ...fighter, left: fighter.max - 6 }) * 3);
});

test('an enemy is judged by its looks at first, and then by what happens', () => {
  const stranger = { looks: 2, damage: 0, acAbove: null, acAtMost: null, bloodiedAt: null, whole: 0, dealt: 0 };
  const how = { round: 1, cunning: 0.5 };
  const first = estimate(stranger, how);
  assert.ok(estimate({ ...stranger, acAbove: 18 }, how).ac >= 19, 'an 18 missed');
  assert.equal(estimate({ ...stranger, acAtMost: 11 }, how).ac, 11, 'an 11 hit');
  assert.ok(estimate({ ...stranger, damage: 50 }, how).max > 50, 'it has lost 50 and still stands');
  const bloodied = estimate({ ...stranger, damage: 24, whole: 14, bloodiedAt: 24 }, how);
  assert.ok(bloodied.max <= 48 && bloodied.left < first.left);
  // Without cunning, a dragon and a bandit look the same.
  assert.deepEqual(estimate({ ...stranger, looks: 6 }, { round: 1, cunning: 0 }), estimate({ ...stranger, looks: 0 }, { round: 1, cunning: 0 }));
});

test("the setting tactics.looks can hide how dangerous someone looks", () => {
  const looks = (changes) => observe(fight(['fighter C3'], ['ogre E3'], { changes }), 'left').creatures.map((x) => x.looks);
  assert.deepEqual(looks(), [2, 2]);
  assert.deepEqual(looks({ 'tactics.looks': 'nothing' }), [null, null]);
  const made = scene(['fighter C3'], ['ogre E3'], { changes: { 'tactics.looks': 'nothing' } });
  assert.ok(decide(made.state, made.profiles));
});

// --- Reactions ---------------------------------------------------------------------------------------

test('an Opportunity Attack is taken with the best weapon, and Parry is always used', () => {
  const beside = onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit');
  const walk = legalOptions(beside).find(({ id }) => id === 'move:A3');
  const asked = applyOption(beside, walk).state;
  assert.equal(whoDecides(asked), 'berserker');
  assert.equal(decide(asked).id, 'opportunity:Greataxe');
  const parry = strike(withDice(onTurnOf(fight(['bandit C3'], ['warrior-veteran D3']), 'bandit'), [20, 15], [6, 4]), 'Scimitar', 'warrior-veteran').state;
  assert.equal(decide(parry).id, 'use');
});

const ways = [{ id: 'use', label: 'Yes' }, { id: 'decline', label: 'No' }];
const ask = (asked, profile) => {
  const about = looking(['fighter C3', 'cleric C5'], ['ogre E3', 'bandit E6'], profile);
  about.view = { ...about.view, asked };
  return answerFor(about, ways).id;
};

test('help after a roll is used when it can change the result, as far as that can be known', () => {
  // The fighter's own AC is known, so an Ogre's 40 can't be stopped by 1d4.
  const { ac } = looking(['fighter C3'], ['ogre E3']).me;
  const against = (total) => ask({ kind: 'roll_reaction', moment: 'attack_rolled', by: 'ogre', target: 'fighter', total, amount: 4, die: true });
  assert.equal(against(ac + 1), 'use');
  assert.equal(against(40), 'decline');
  // Guided Strike's +10 for a friend's miss (D30).
  const guided = (total) => ask({ kind: 'roll_reaction', moment: 'attack_rolled', by: 'cleric', target: 'ogre', total, amount: 10 });
  assert.equal(guided(9), 'use');
  assert.equal(guided(1), 'decline');
});

test('dice of a subclass are not wasted on a blow that is enough already', () => {
  const s = looking(['fighter C3', 'cleric C5'], ['ogre E3', 'bandit E6']);
  const { left } = s.foes.find(({ id }) => id === 'ogre');
  const hit = (feature, expects, recommended = true, options = ways) => {
    s.view = { ...s.view, asked: { kind: 'feature_choice', moment: 'attack_hits', by: 'fighter', target: 'ogre', feature, expects, recommended, amount: 8 } };
    return answerFor(s, options).id;
  };
  assert.equal(hit('Maneuver', 5), 'use');
  assert.equal(hit('Maneuver', left + 1), 'decline');
  assert.equal(hit('Dreadful Strike', left + 1), 'decline');
  const sweep = [{ id: 'use:trip_attack' }, { id: 'use:sweeping_attack' }, ways[1]];
  assert.equal(hit('Maneuver', left + 1, true, sweep), 'use:sweeping_attack');
  // The Bard's die: to finish someone, or for a Critical Hit.
  assert.equal(hit('Combat Inspiration', 5, false), 'decline');
  assert.equal(hit('Combat Inspiration', Math.ceil(left) - 3, false), 'use');
  assert.equal(hit('Combat Inspiration', 5, true), 'use');
});

test('D18: Heroic Inspiration on the first failed save, or a missed attack that matters', () => {
  assert.equal(ask({ kind: 'heroic_inspiration', moment: 'save_rolled', by: 'fighter' }), 'use');
  assert.equal(ask({ kind: 'heroic_inspiration', moment: 'attack_rolled', by: 'fighter', target: 'ogre' }), 'use');
});

test('a chief lets someone sturdier take the blow, unless the profile looks after its friends', () => {
  const about = (teamwork) => {
    const s = looking(['goblin-boss C3', 'ogre D3'], ['fighter F3'], { cunning: 0.8, teamwork });
    s.view = { ...s.view, asked: { kind: 'redirect' } };
    return answerFor(s, [{ id: 'use:ogre' }, { id: 'decline' }]).id;
  };
  assert.equal(about(0), 'use:ogre');
  assert.equal(about(1), 'decline');
});

// --- the profiles' words ------------------------------------------------------------------------------

test('a profile left empty is an ordinary one, and rules that are off do nothing', () => {
  assert.equal(fullProfile(undefined).focusFire, 0.5);
  assert.equal(fullProfile({ priorities: { kill: 5 } }).priorities.heal, 3);
  assert.deepEqual(fullProfile({ rules: [{ if: 'always', do: 'heal', strength: 'always', on: false }] }).rules, []);
});

test('sim check names the words of a profile that the tactics do not know', () => {
  const known = { isTarget: (word) => word === 'nearest', isCondition: (word) => word === 'always', isDeed: (word) => word === 'heal' };
  const profile = { id: 'x', target: ['nearest', 'neerest'], rules: [{ if: 'allways', do: 'heel', strength: 'always', on: true }] };
  assert.deepEqual(checkProfile(profile, known).map((line) => /"(\w+)", which/.exec(line)[1]), ['neerest', 'allways', 'heel']);
  assert.deepEqual(checkProfile({ id: 'x', ruthless: 'yes' }).length, 1);
  assert.deepEqual(checkProfile(content.profiles.get('careful-karzith'), null), []);
});
