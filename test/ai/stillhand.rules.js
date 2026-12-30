// The tactics of the Stillhand, Allen's own Rogue subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { caster } from '../rules/casters.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { duel } from '../rules/duel.js';
import { lookAt } from '../../src/ai/score.js';
import { closedStrike } from '../../src/ai/stillhand.js';
import { playOut, scene } from './tactics.js';

const keen = { aggression: 0.6, cunning: 0.7, spending: 0.6, teamwork: 0.7 };
const still = (level) => hero('rogue', level, { wanted: ['stillhand', 'dagger', 'shortbow', 'shortsword'], name: `ai-still-${level}` });
const friend = hero('fighter', 5, { name: 'ai-file', wanted: ['defense', 'champion'] });
const strong = hero('fighter', 17, { name: 'ai-strong', wanted: ['defense', 'champion'] });
content.characters.set('ai-caster', caster('AI Caster', 'wizard', 17, ['fire-bolt', 'shield', 'magic-missile']));

const choosing = (state) => decide(state, new Map(content.profiles));
/** Takes an option, and lets the tactics answer everything that is asked about it. */
const answered = (state, option) => {
  const answers = [];
  let done = applyOption(state, option);
  while (done.state.encounter.pending) {
    const picked = choosing(done.state);
    answers.push([picked.who, picked.about?.feature, picked.id]);
    done = applyOption(done.state, picked);
  }
  return { state: done.state, answers };
};
/** The fight as this one sees it. */
const seen = (state, who) => lookAt(observe(state, 'left'), who, { ...content.profiles.get('front-line'), ...keen });
const shot = (state, cunning) => {
  const option = legalOptions(state, { moves: false }).find(({ id }) => id.startsWith('attack:Shortbow'));
  return { ...option, action: { ...option.action, riders: [{ rider: 'sneak-attack' }], ...(cunning ? { cunning: [cunning] } : {}) } };
};

test('it closes the hand when two allies can strike, and each does what hurts the most', () => {
  const me = still(17);
  const state = duel([`${me} C5`, `${strong} H5`, 'ai-caster D8'], ['hill-giant I5']);
  const { answers } = answered(withDice(state, [20, 15]), shot(state));
  assert.deepEqual(answers.filter(([, feature]) => feature === 'The Closed Hand'), [
    [me, 'The Closed Hand', 'use:yes'],
    [strong, 'The Closed Hand', 'use:attack:Greatsword'],
    ['ai-caster', 'The Closed Hand', 'use:cast:fire-bolt'],
  ]);
});

test('it keeps the closed hand for later when the enemy is as good as down', () => {
  const me = still(17);
  const start = (hp) => duel([`${me} C5`, `${strong} H5`, 'ai-caster D8'], ['hill-giant I5'], { change: (_, find) => { find('hill-giant').hp = hp; find('hill-giant').max_hp = hp; } });
  const answer = (hp) => {
    const { state } = applyOption(withDice(start(hp), [20, 15]), shot(start(hp)));
    return choosing(state).id;
  };
  assert.equal(answer(500), 'use:yes');
  const { state: asked } = applyOption(withDice(start(500), [20, 15]), shot(start(500)));
  const { expects } = legalOptions(asked)[0].about;
  assert.ok(expects > 20);
  // A goblin that took this much looks as good as down, whatever it has left.
  const weak = duel([`${me} C5`, `${strong} H5`, 'ai-caster D8'], ['goblin-warrior I5'], { change: (_, find) => { find('goblin-warrior').hp = 200; } });
  const { state: small } = applyOption(withDice(weak, [20, 15]), shot(weak));
  assert.equal(legalOptions(small)[0].about.feature, 'The Closed Hand');
  assert.equal(choosing(small).id, 'decline');
});

test('Point goes to the ally who strikes the hardest', () => {
  const me = still(9);
  const state = duel([`${me} C5`, 'guard H4', `${friend} H5`], ['ogre I5']);
  const { answers } = answered(withDice(state, [20, 15]), shot(state, 'point'));
  assert.deepEqual(answers.filter(([, feature]) => feature === 'Point'), [[me, 'Point', `use:${friend}`], [friend, 'Point', 'use:attack:Greatsword']]);
});

test('it signals an ally who has too far to go, and that one comes nearer', () => {
  const me = still(5);
  const state = duel([`${me} C5`, `${friend} D5`], ['ogre N5'], { map: 'open-field-20x12' });
  const slip = legalOptions(state, { moves: false }).find(({ action, cost }) => action.type === 'disengage' && cost === 'bonus_action');
  const { answers, state: after } = answered(state, slip);
  assert.equal(answers[0][2], `use:${friend}`);
  assert.ok(after.encounter.combatants.find(({ id }) => id === friend).position.x > 3);
});

test('whole fights come to an end, with signals in them and nothing refused', () => {
  const used = new Set();
  for (const [level, seed] of [[9, 1], [17, 2]]) {
    playOut(scene([`${still(level)} C5`, `${friend} F5`, 'ai-caster B7'], ['hill-giant L2', 'hill-giant L8'], { profiles: [keen, keen], seed }), (_, { about, id }) => {
      if (id.startsWith('use:') && about?.feature) used.add(about.feature.replace(/[:,].*/, ''));
    });
  }
  assert.ok(['Hand Signal', 'Point', 'The Closed Hand'].some((name) => used.has(name)), [...used].join());
});

test('The Closed Hand: another Rogue counts its Sneak Attack, when it can use it', () => {
  const me = still(17);
  // A Finesse weapon with Sneak Attack does far more than a heavier one without.
  const other = hero('rogue', 17, { wanted: ['thief', 'shortsword', 'shortbow'], name: 'ai-thief' });
  const state = duel([`${me} C5`, `${other} H5`, `${friend} L5`], ['hill-giant I5']);
  const { state: asked } = applyOption(withDice(state, [20, 15]), shot(state));
  const known = seen(applyOption(asked, legalOptions(asked)[0]).state, other);
  const worthOf = (change = {}) => {
    const now = { ...known, ...change };
    return closedStrike(now, now.me, now.foes[0]);
  };
  const full = worthOf();
  assert.ok(full > 2 * worthOf({ me: { ...known.me, strikes: known.me.strikes.map(({ sneak, ...rest }) => rest) } }), 'nine more d6');
  assert.ok(worthOf({ me: { ...known.me, conditions: ['poisoned'] } }) < full / 2, 'not with Disadvantage');
  assert.ok(worthOf({ friends: known.friends.filter(({ id }) => id !== friend) }) < full / 2, 'not without a friend beside the target');
  // Once a turn, and Point never has it.
  const spent = duel([`${me} C5`, `${other} H5`, `${friend} L5`], ['hill-giant I5'], { change: (_, find) => { find(other).riders_used = ['sneak-attack']; } });
  assert.ok(seen(spent, me).friends.find(({ id }) => id === other).strikes.every(({ sneak }) => !sneak));
});
