// What Antigravity saw in the five harder fights on 27 December 2026 (P28): turns that throw something
// away for nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, whoDecides } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { playForward } from '../../src/ai/ahead.js';
import { fullProfile } from '../../src/ai/profile.js';
import { lookAt, wasted, worthOn } from '../../src/ai/score.js';
import { changed, content } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { like, scene, turn } from './tactics.js';

const champion = hero('fighter', 5, { wanted: ['champion', 'greatsword'], name: 'harder-champion' });
const priest = hero('cleric', 5, { wanted: ['life-domain'], name: 'harder-priest' });
const lookFor = (state, who, profile = {}) => {
  const { side } = state.encounter.combatants.find(({ id }) => id === who);
  return lookAt(observe(state, side), who, fullProfile(profile));
};

test('a creature under a witch\'s curse still looks ahead', () => {
  const start = scene(['ailsa-kit C5'], ['ogre F5', 'guard F7'], {}).state;
  const cursed = applyOption(start, legalOptions(start).find(({ id }) => /evil-eye.*ogre/.test(id))).state;
  let state = cursed;
  while (whoDecides(state) !== 'ogre') state = applyOption(state, legalOptions(state).find(({ id }) => id === 'end-turn') ?? legalOptions(state).at(-1)).state;
  const { thinking } = decide(state, content.profiles, 'full');
  assert.ok(thinking.next.length, 'there was more than one turn to compare');
  for (const score of [thinking.score, ...thinking.next.map((x) => x.score)]) assert.ok(Number.isFinite(score), `${score}`);
});

for (const tactics of ['fast', 'full']) {
  test(`the ${tactics} tactics get up first, whatever an "always" rule asks for`, () => {
    const made = scene([`${champion} C5`], ['ogre G5'], { profiles: ['careful-halvard', {}] });
    const state = changed(made.state, (copy, get) => {
      get(champion).conditions.push('prone');
      copy.characters[champion].state.conditions = ['prone'];
      copy.characters[champion].state.hp.current = 12;
    }, made.from);
    const { ids } = turn({ ...made, state }, tactics);
    assert.equal(ids[0], 'move:stand', ids.join(', '));
    assert.ok(ids.some((id) => id.includes('second-wind')));
  });

  test(`with the ${tactics} tactics, a goblin slips away with its Bonus Action before it walks off to shoot`, () => {
    const made = scene(['goblin-boss E5'], [`${champion} F5`, `${priest} D5`, 'commoner L5'], { profiles: [like('cowardly-raiders', { retreat: { whenHpBelow: 0, whenLeaderFalls: false }, preferredRange: [30, 60], target: ['weakest'] }), {}] });
    const { done } = turn(made, tactics);
    const slips = done.findIndex(({ action, cost }) => action.type === 'disengage' && cost === 'bonus_action');
    const walks = done.findIndex(({ to }) => to);
    assert.ok(slips >= 0 && walks > slips, done.map(({ label }) => label).join(', '));
  });
}

test('healing is worth less on a witch\'s familiar than on somebody who doesn\'t come back', () => {
  const { state } = scene(['karzith C5', 'ailsa-kit D7'], ['ogre G5'], {});
  const seen = lookFor(state, 'karzith');
  const familiar = seen.friends.find(({ huntsFor }) => huntsFor);
  const does = { roll: 'none', heal: 5, damage: { dice: 0, flat: 0, types: [] } };
  const hurt = { ...familiar, left: 2, max: 11 };
  const worth = worthOn(seen, does, hurt);
  assert.ok(worth > 0);
  assert.ok(Math.abs(worth - 0.4 * worthOn(seen, does, { ...hurt, huntsFor: undefined })) < 1e-9);
});

test('a spell that holds someone is wasted on an enemy that friends are about to finish', () => {
  const { state } = scene([`${priest} C5`, `${champion} D5`, 'knight D6'], ['ogre E5', 'troll E7'], {});
  const seen = lookFor(state, priest);
  const does = { roll: 'save', ability: 'wis', dc: 15, level: 1, damage: { dice: 0, flat: 0, types: [] }, conditions: [{ condition: 'incapacitated', repeat_save: true }] };
  const [ogre] = seen.standing;
  assert.equal(wasted(seen, does, ogre), 0, 'it is fresh');
  assert.ok(wasted(seen, does, { ...ogre, damage: 60, left: 2 }) > 0);
  assert.ok(wasted(seen, { roll: 'save', ability: 'wis', dc: 15, level: 1, damage: does.damage, commands: true }, { ...ogre, damage: 60, left: 2 }) > 0);
});

test('looking ahead counts the blows on the way out of a reach, and not after a Disengage', () => {
  const { state } = scene([`${champion} C5`], ['ogre D5', 'ogre H5'], {});
  const seen = lookFor(state, champion);
  const move = legalOptions(state).find(({ to, provokes }) => to === 'C2' && provokes?.length);
  const place = { space: { ...seen.me.space, position: { x: 2, y: 1 } }, move, feet: 15 };
  const does = { main: null, bonus: null, free: null };
  const [walks, slips] = playForward(seen, [{ place, does }, { place, does, slips: {} }]);
  assert.ok(walks < slips, `${walks} and ${slips}`);
});
