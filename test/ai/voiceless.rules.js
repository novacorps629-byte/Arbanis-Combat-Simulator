// P28: a Wizard keeps to its spells and never throws daggers, and whoever has lost its voice plans
// its turn without the spells that need one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, whyNot } from '../../src/rules/fight.js';
import { content, onTurnOf } from '../rules/arena.js';
import { hero, mage } from '../rules/heroes.js';
import { scene, turn } from './tactics.js';

const SPELLS = ['evoker', 'fire-bolt', 'ray-of-frost', 'shocking-grasp', 'mage-armor', 'magic-missile', 'hold-person', 'fireball', 'mage-hand', 'int'];
const wizard = hero('wizard', 9, { wanted: SPELLS, name: 'voice-wizard' });
/** Its only cantrip that does damage asks for a save, and it hits better with a dagger than most. */
const splasher = hero('wizard', 9, { wanted: ['evoker', 'acid-splash', 'dancing-lights', 'elementalism', 'mage-hand', 'light', 'dex'], name: 'splash-wizard' });

/** On its turn, without its voice. */
const muted = (one, id) => ({ ...one, state: onTurnOf(one.state, id, (copy) => { copy.characters[id].state.conditions = ['stolen-voice']; }) });
const isThrown = ({ action }) => action.thrown;
const isWeapon = ({ kind }) => kind === 'attack';

for (const tactics of ['fast', 'full']) {
  test(`a Wizard never throws a dagger, with ${tactics} tactics`, () => {
    for (const who of [wizard, splasher]) {
      for (const at of ['G5', 'I5']) {
        for (const mute of [false, true]) {
          const start = scene([`${who} C5`], [`ogre ${at}`], { profiles: ['careful-caster'] });
          const one = mute ? muted(start, who) : start;
          // It could: the rules allow it.
          assert.ok(legalOptions(one.state).some(isThrown));
          const { done, ids } = turn(one, tactics);
          assert.ok(!done.some(isWeapon), `${who} ${at} ${mute}: ${ids.join(', ')}`);
          if (!mute) assert.ok(ids.some((id) => id.startsWith('spell:')), ids.join(', '));
        }
      }
    }
  });

  test(`without its voice a Wizard doesn't walk up to an enemy to stab it, with ${tactics} tactics`, () => {
    const one = muted(scene([`${wizard} C5`, 'fighter D8'], ['ogre G5'], { profiles: ['careful-caster'] }), wizard);
    const { state, ids } = turn(one, tactics);
    const { position } = state.encounter.combatants.find(({ id }) => id === wizard);
    const ogre = state.encounter.combatants.find(({ id }) => id === 'ogre').position;
    assert.ok(Math.abs(position.x - ogre.x) > 2 || Math.abs(position.y - ogre.y) > 2, ids.join(', '));
  });
}

test('others still throw what they have', () => {
  const one = muted(scene([`${mage(9, 'fireball')} C5`], ['ogre G5'], { profiles: ['careful-caster'] }), 'mage');
  const { done, ids } = turn(one);
  assert.ok(done.some(isThrown), ids.join(', '));
});

test('the tactics know which spells need a voice', () => {
  const spells = (one, id) => observe(one.state, 'left').can.filter((x) => x.kind === 'spell').map(({ action }) => action.spell);
  const start = scene([`${wizard} C5`], ['ogre G5'], { profiles: ['careful-caster'] });
  assert.ok(spells(start).includes('fireball'));
  assert.deepEqual(spells(muted(start, wizard)), []);
  // Hypnotic Pattern has only gestures and materials.
  const quiet = scene([`${mage(9, 'hypnotic-pattern', 'fireball')} C5`], ['ogre G5']);
  assert.deepEqual([...new Set(spells(muted(quiet, 'mage')))], ['hypnotic-pattern']);
});

test('a spell that a feature casts needs a voice too (Magic Initiate)', () => {
  const build = structuredClone(content.characters.get(wizard));
  build.background_id = 'sage';
  build.background_bonus = { int: 2, con: 1 };
  Object.assign(build.choices, {
    'feat:magic-initiate@background:sage#spellcasting_ability': ['int'],
    'feat:magic-initiate@background:sage#cantrips': ['poison-spray', 'acid-splash'],
    'feat:magic-initiate@background:sage#spell': ['ray-of-sickness'],
    'background:sage#equipment': ['a'],
  });
  content.characters.set('sage-wizard', build);
  const start = scene(['sage-wizard C5', 'mage C7'], ['ogre G5']);
  const option = legalOptions(start.state).find(({ id }) => id === 'feature:feat:magic-initiate@background:sage:spell:ogre');
  assert.ok(option);
  const mute = muted(start, 'sage-wizard');
  assert.match(whyNot(mute.state, option).join(), /can't speak/);
  assert.ok(!legalOptions(mute.state).some(({ id }) => id === option.id));

  mage(9, 'silence');
  const near = scene(['sage-wizard C5', 'mage C7'], ['ogre G5']);
  const cast = legalOptions(onTurnOf(near.state, 'mage')).find(({ id }) => id.startsWith('spell:silence'));
  const hushed = applyOption(onTurnOf(near.state, 'mage'), { ...cast, action: { ...cast.action, area: { point: { x: 3, y: 5 } } } });
  assert.ok(whyNot(onTurnOf(hushed.state, 'sage-wizard'), option).length);
});

test('Subtle Spell needs no voice, and the tactics use it', () => {
  const sorcerer = hero('sorcerer', 9, { wanted: ['subtle', 'subtle-spell', 'fire-bolt', 'fireball', 'cha'], name: 'voice-sorcerer' });
  const one = muted(scene([`${sorcerer} C5`], ['ogre I5', 'ogre I7'], { profiles: ['careful-caster'] }), sorcerer);
  const { done, ids } = turn(one);
  const spell = done.find(({ kind }) => kind === 'spell');
  assert.equal(spell?.action.metamagic?.option, 'subtle', ids.join(', '));
});
