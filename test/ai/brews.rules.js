// The tactics of a witch's Smoke Pot and Fleetfoot Tonic: used where they help, and kept where they don't.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { onTurnOf, withDice } from '../rules/arena.js';
import { hero, mage } from '../rules/heroes.js';
import { scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
/** Someone who does far more with an axe in hand than with anything thrown. */
const axe = hero('barbarian', 4, { name: 'axe-4' });
const SMOKE = 'feature:smoke-pot';
const TONIC = 'feature:fleetfoot-tonic';
const me = hero('witch', 3, { wanted: ['seer'], name: 'brewer-3' });
/** On the witch's turn, with these brews in her pack. She has no slots left, so that the brew is the question. */
function placed(left, right, brews, change = () => {}, who = me) {
  const made = scene([`${who} C5`, ...left], right, { profiles: [steady, steady] });
  made.state = onTurnOf(made.state, who, (copy, get) => {
    const { state } = copy.characters[who];
    brews.forEach((item, n) => state.inventory.push({ ...state.inventory[0], id: `brew-${n}`, item, variant: null, base: null, qty: 1, equipped: false }));
    state.spell_slots_spent = [9, 9, 9, 9, 9, 9, 9, 9, 9].map((_, i) => (who === me ? [4, 2][i] ?? 0 : 0));
    if (get('crann')) get('crann').position = { x: 0, y: 11 };
    change(copy, get);
  }, made.from);
  return made;
}
/** What a side has seen of an enemy so far. */
const seen = (copy, id, what) => {
  copy.learnt.left[id] = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [], stops: [], takes: [], saves: {}, ...what };
};
const did = (made, start, tactics = 'fast') => turn(made, tactics).ids.find((id) => id?.startsWith(start));
const has = (...names) => (copy) => { copy.characters.fighter.state.conditions = names; };

const around = ['ogre G5', 'ogre E3', 'ogre E6'];

test('a Smoke Pot takes away the Advantage that enemies have against a friend who is held', () => {
  for (const tactics of ['fast', 'full']) {
    assert.ok(did(placed(['fighter F5'], around, ['smoke-pot'], has('restrained')), SMOKE, tactics), tactics);
  }
});

test('nobody throws a Smoke Pot when it would change nothing', () => {
  for (const tactics of ['fast', 'full']) {
    assert.equal(did(placed(['fighter F5'], around, ['smoke-pot']), SMOKE, tactics), undefined, tactics);
  }
});

test('nor when it would take away the Advantage of its own side', () => {
  const change = (_, get) => { for (const id of ['ogre-1', 'ogre-2', 'ogre-3']) get(id).conditions = ['restrained']; };
  assert.equal(did(placed(['fighter F5'], around, ['smoke-pot'], change), SMOKE), undefined);
});

test('a Smoke Pot goes against a pack, once the pack has shown how it fights', () => {
  const pack = ['dire-wolf E3', 'dire-wolf G4', 'dire-wolf G6', 'dire-wolf E6'];
  const known = (copy) => { for (let i = 1; i <= 4; i++) seen(copy, `dire-wolf-${i}`, { dealt: 9 }); };
  const wolves = placed(['fighter F5'], pack, ['smoke-pot'], known);
  assert.equal(observe(wolves.state, 'left').creatures.find(({ id }) => id === 'dire-wolf-1').packTactics, true);
  assert.ok(did(wolves, SMOKE));
  const strangers = placed(['fighter F5'], pack, ['smoke-pot']);
  assert.equal(observe(strangers.state, 'left').creatures.find(({ id }) => id === 'dire-wolf-1').packTactics, undefined);
});

test('a side learns that an enemy needs to see whom it casts at, and only from a spell that says so', () => {
  for (const [spell, aims] of [['hold-person', true], ['burning-hands', undefined]]) {
    const caster = mage(5, spell);
    const made = scene([`${caster} C5`], ['fighter E5'], { profiles: [steady, steady] });
    const state = onTurnOf(made.state, caster, undefined, made.from);
    const cast = legalOptions(state).find(({ id }) => id.startsWith(`spell:${spell}`));
    const { state: after } = applyOption(withDice(state, [20, 10], [20, 10]), cast);
    const known = observe(after, 'right').creatures.find(({ id }) => id === caster);
    assert.deepEqual([known.spells, known.aims], [true, aims], spell);
  }
});

test('a Smoke Pot hides the party from a caster whose spells need a target in sight', () => {
  const foes = ['cultist-fanatic H5', 'cultist-fanatic H7'];
  const change = (more) => (copy) => { for (const id of ['cultist-fanatic-1', 'cultist-fanatic-2']) seen(copy, id, { spells: true, dealt: 30, ...more }); };
  const throws = (more) => did(placed(['fighter D5'], foes, ['smoke-pot'], change(more)), SMOKE);
  assert.ok(throws({ aims: true }));
  assert.equal(throws({}), undefined);
});

test('in smoke, two creatures that can\'t see each other attack as they usually do', () => {
  const scoreOf = (smoke) => {
    const made = scene(['fighter F5'], ['ogre G5'], { profiles: [{ ...steady, aggression: 1 }, steady] });
    made.state = onTurnOf(made.state, 'fighter', (copy) => {
      if (smoke) copy.map.clouds = [{ squares: Array.from({ length: 144 }, (_, i) => `${i % 12},${Math.floor(i / 12)}`), level: 'heavy', magical: false }];
    }, made.from);
    return decide(made.state, made.profiles, 'fast').thinking.score;
  };
  assert.equal(scoreOf(true), scoreOf(false));
});

test('a Fleetfoot Tonic goes to a friend who could then strike a turn sooner', () => {
  // 40 feet to go, with a Speed of 30.
  assert.equal(did(placed([`${axe} C6`], ['ogre L6'], ['fleetfoot-tonic']), TONIC), `${TONIC}:${axe}`);
});

test('and nobody drinks one who is there already, is held, or has had one', () => {
  assert.equal(did(placed([`${axe} C6`], ['ogre G6'], ['fleetfoot-tonic']), TONIC), undefined);
  const held = (copy) => { copy.characters[axe].state.conditions = ['restrained']; };
  assert.equal(did(placed([`${axe} C6`], ['ogre L6'], ['fleetfoot-tonic'], held), TONIC), undefined);
  const twice = turn(placed([`${axe} C6`], ['ogre L6'], ['fleetfoot-tonic', 'fleetfoot-tonic']), 'fast').ids;
  assert.ok(twice.filter((id) => id?.startsWith(TONIC)).length <= 1);
});

test('from level 15 a Fleetfoot Tonic is worth it from farther away', () => {
  const old = hero('witch', 15, { wanted: ['seer'], name: 'brewer-15' });
  const speeds = (who) => legalOptions(placed([`${axe} C6`], ['ogre N6'], ['fleetfoot-tonic'], undefined, who).state)
    .find(({ id }) => id === `${TONIC}:${axe}`).does.modifiers[0].speed;
  assert.deepEqual([speeds(me), speeds(old)], [10, 20]);
});
