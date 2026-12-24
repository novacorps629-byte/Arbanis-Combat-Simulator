// The tactics use the Wizard's and Sorcerer's spells of levels 0 to 2 sensibly (Build Plan, P23 and
// P28), and leave them alone when they would do nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, isOver, legalOptions, whyNot } from '../../src/rules/fight.js';
import { changed, content, fight } from '../rules/arena.js';
import { mage } from '../rules/heroes.js';
import { FAIL, later, scene, take, tough, until } from '../rules/spell-scenes.js';

const { profiles } = content;
const chosen = (state) => {
  const option = decide(state, profiles);
  assert.deepEqual(whyNot(state, option), []);
  return option;
};
/** Everything one creature does in its turn. */
const turnOf = (state, who) => {
  const done = [];
  for (let i = 0; i < 20; i++) {
    const option = chosen(state);
    if (option.who === who) done.push(option.id);
    state = applyOption(state, option).state;
    if (option.id === 'end-turn' || isOver(state).over) return { state, done };
  }
  throw new Error('The turn never ends.');
};
const hard = (...who) => (copy, get) => { for (const id of who) get(id).hp = 200; };

test('the damage type is one that nobody has seen the target shrug off', () => {
  mage(5, 'sorcerous-burst');
  const state = scene(['mage C3'], ['ogre I3'], 'mage', hard('ogre'));
  assert.equal(chosen(state).action.damage_type, 'acid');
  const wiser = changed(state, (copy) => {
    copy.learnt.left.ogre = { damage: 3, acAbove: null, acAtMost: null, whole: 3, bloodiedAt: null, dealt: 0, spells: false, shrugs: ['acid', 'cold'] };
  });
  assert.equal(chosen(wiser).action.damage_type, 'fire');
});

test('Chromatic Orb never leaps to a friend', () => {
  mage(3, 'chromatic-orb');
  const state = scene(['mage C3', 'fighter F4'], ['ogre G3'], 'mage', hard('ogre'));
  for (let seed = 1; seed < 60; seed++) {
    let now = changed(state, (copy) => { copy.rng.fight.state = seed; });
    now = applyOption(now, legalOptions(now).find(({ id }) => id.startsWith('spell:chromatic-orb'))).state;
    while (now.encounter.pending) {
      const { kind } = now.encounter.pending;
      const option = chosen(now);
      if (kind === 'leap') {
        assert.equal(option.id, 'decline');
        return;
      }
      now = applyOption(now, option).state;
    }
  }
});

test('nobody hurts someone it has charmed while there is another enemy', () => {
  mage(3, 'charm-person', 'fire-bolt');
  const state = scene(['mage C3', 'fighter D4'], ['bandit E3', 'bandit E4'], 'mage', tough('bandit-1', 'bandit-2'));
  const { state: charmed } = take(state, 'spell:charm-person:bandit-2', { dice: [FAIL, FAIL] });
  const { done } = turnOf(later(charmed, 'fighter'), 'fighter');
  assert.ok(done.some((id) => id.startsWith('attack:') && id.endsWith(':bandit-1')), done.join());
  assert.ok(!done.some((id) => id.endsWith(':bandit-2')), done.join());
});

test('whoever a Suggestion sends away walks off the map', () => {
  mage(3, 'suggestion');
  const state = scene(['mage J6'], ['bandit E6', 'bandit K6'], 'mage');
  const now = take(state, 'spell:suggestion:bandit-1', { dice: [FAIL] }).state;
  assert.ok(now.encounter.effects.some(({ target }) => target === 'bandit-1'));
  const { state: gone, done } = turnOf(later(now, 'bandit-1'), 'bandit-1');
  assert.ok(gone.fled.some(({ id }) => id === 'bandit-1'), done.join());
});

test('Mirror Image and Dragon\'s Breath are not cast again while they last', () => {
  for (const [spell, id] of [['mirror-image', 'spell:mirror-image'], ['dragons-breath', 'spell:dragons-breath:acid:mage']]) {
    mage(5, spell);
    const state = scene(['mage C3'], ['ogre E3'], 'mage', hard('ogre'));
    const { state: cast } = take(state, id);
    const { done } = turnOf(later(cast, 'mage'), 'mage');
    assert.ok(!done.some((x) => x.startsWith(`spell:${spell}`)), done.join());
  }
});

test('whoever has Dragon\'s Breath or a Flame Blade uses it', () => {
  mage(5, 'dragons-breath');
  let state = scene(['mage C3'], ['ogre E3', 'ogre E5'], 'mage', hard('ogre-1', 'ogre-2'));
  let turn = later(take(state, 'spell:dragons-breath:acid:mage').state, 'mage');
  assert.ok(turnOf(turn, 'mage').done.includes('spell:wield:dragons-breath'));
  mage(5, 'flame-blade');
  state = scene(['mage C3'], ['ogre D3'], 'mage', hard('ogre'));
  turn = later(take(state, 'spell:flame-blade').state, 'mage');
  assert.ok(turnOf(turn, 'mage').done.includes('spell:wield:flame-blade:ogre'));
});

test('a creature under a Phantasmal Force studies what hurts it, when it has the wits for it', () => {
  mage(5, 'phantasmal-force');
  const state = scene(['mage C3'], ['bandit-captain L3'], 'mage');
  const { state: haunted } = take(state, 'spell:phantasmal-force:bandit-captain', { dice: [FAIL] });
  const weak = (copy, get) => { get('bandit-captain').hp = 14; };
  assert.ok(turnOf(later(haunted, 'bandit-captain', weak), 'bandit-captain').done.includes('action:study:phantasm:mage'));
});

test('a Flaming Sphere is rolled at an enemy with the Bonus Action', () => {
  mage(3, 'flaming-sphere', 'fire-bolt');
  const state = scene(['mage C3'], ['ogre I3'], 'mage', hard('ogre'));
  const { state: lit } = take(state, 'spell:flaming-sphere:ogre');
  const moved = (copy, get) => { get('ogre').position = { x: 9, y: 6 }; };
  assert.ok(turnOf(later(lit, 'mage', moved), 'mage').done.some((id) => id.startsWith('spell:move_zone')));
});

test('a familiar goes up to an enemy and Helps', () => {
  mage(3, 'find-familiar', 'fire-bolt');
  const sides = [
    { name: 'left', members: [{ use: 'mage', at: 'C6', familiar: { form: 'owl' } }, { use: 'fighter', at: 'E6' }] },
    { name: 'right', members: [{ use: 'ogre', at: 'K6' }] },
  ];
  const state = later(fight([], [], { sides }), 'owl');
  assert.ok(turnOf(state, 'owl').done.includes('action:help:ogre'));
});

test('a mage with every one of these spells plays whole fights, and nothing it chooses is refused', () => {
  const spells = [
    ['sorcerous-burst', 'true-strike', 'minor-illusion', 'charm-person', 'chromatic-orb', 'expeditious-retreat', 'false-life', 'feather-fall', 'jump', 'silent-image', 'shield'],
    ['acid-arrow', 'alter-self', 'blur', 'darkness', 'darkvision', 'see-invisibility', 'spider-climb', 'dragons-breath', 'flame-blade', 'flaming-sphere'],
    ['gust-of-wind', 'mind-spike', 'mirror-image', 'phantasmal-force', 'ray-of-enfeeblement', 'suggestion', 'enlarge-reduce', 'chill-touch'],
  ];
  for (const list of spells) {
    mage(5, ...list);
    let state = fight(['mage C6', 'fighter E6'], ['ogre K6', 'bandit-captain L4', 'bandit L8'], { seed: 7 });
    for (let i = 0; i < 400 && !isOver(state).over; i++) state = applyOption(state, chosen(state)).state;
    assert.ok(isOver(state).over);
  }
});
