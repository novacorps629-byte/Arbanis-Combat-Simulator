// The tactics of the Spellwise, Allen's own Fighter subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { caster } from '../rules/casters.js';
import { content } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, createFight, legalOptions } from '../../src/rules/fight.js';
import { duel } from '../rules/duel.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const wise = (level) => hero('fighter', level, {
  wanted: ['spellwise', 'greatsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 },
  scores: { str: 15, int: 14, con: 13, dex: 12, wis: 10, cha: 8 }, name: `ai-wise-${level}`,
});
content.characters.set('ai-mender', caster('Mender', 'cleric', 9, ['bless', 'cure-wounds']));

/** What `who` does and answers in a whole fight. */
const doings = (left, right, who, { seed = 1, tactics } = {}) => {
  const ids = [];
  playOut(scene(left, right, { profiles: [steady, steady], seed }), (_, { who: one, id }) => { if (one === who) ids.push(id); }, tactics);
  return ids;
};

test('it studies the enemy that it fights, and Exploits its hits', () => {
  for (const tactics of ['fast', 'full']) {
    const ids = doings([`${wise(5)} C5`], ['ogre F5'], wise(5), { tactics });
    const studies = ids.filter((id) => id.includes('study-opponent'));
    assert.equal(studies.length, 1, `${tactics}: ${ids}`);
    assert.ok(ids.some((id) => id === 'use:exploit'), `${tactics}: ${ids}`);
  }
});

test('once a mage has cast a spell it studies that one, stays with it, and strikes while it casts', () => {
  let strikes = 0;
  for (const seed of [1, 2, 3]) {
    const ids = doings([`${wise(11)} C5`], ['mage F4', 'ogre F6'], wise(11), { seed });
    const studies = ids.filter((id) => id.includes('study-opponent:') || id === 'use:study');
    const mage = studies.findIndex((id) => id === 'use:study' || id.endsWith(':mage'));
    assert.ok(mage >= 0, ids.join());
    strikes += ids.filter((id) => id.startsWith('use:strike')).length;
  }
  assert.ok(strikes > 0);
});

test('it warns a friend of a spell, who then gets out of its area, or is ready for its save', () => {
  const mage = 'ai-burner';
  content.characters.set(mage, caster('Burner', 'wizard', 9, ['fireball', 'hold-person']));
  /** What the Fighter and the Cleric say to a spell, as the tactics have it. */
  const said = (wanted, action = {}) => {
    const before = duel([`${wise(7)} D3`, 'ai-mender F6'], [`${mage} O3`], { turn: mage, map: 'open-field-20x12', change: (copy) => {
      copy.encounter.marks.push({ kind: 'studied', label: 'Study Opponent', by: wise(7), on: mage, ends: null, damage: null });
    } });
    const option = legalOptions(before).find(({ id }) => id === wanted);
    let { state } = applyOption(before, { ...option, action: { ...option.action, ...action } });
    const ids = [];
    while (['choice', 'reaction'].includes(legalOptions(state)[0].kind)) {
      const way = decide(state, new Map(content.profiles));
      ids.push(way.id);
      ({ state } = applyOption(state, way));
    }
    return ids;
  };
  const [warning, answer] = said('spell:fireball', { area: { point: { x: 5, y: 3 } }, targets: [] });
  assert.equal(warning, 'use:warn:ai-mender');
  assert.match(answer, /^use:out:/);
  assert.deepEqual(said('spell:hold-person:ai-mender').slice(0, 2), ['use:warn:ai-mender', 'use:brace']);
});

test('from level 18 it studies two, and puts two techniques on one hit', () => {
  const ids = doings([`${wise(18)} C5`], ['stone-giant F4', 'stone-giant F8'], wise(18));
  assert.ok(ids.some((id, i) => /^use:(exploit|anticipate|expose|disrupt|stagger)$/.test(id) && /^use:(exploit|anticipate|expose|disrupt|stagger)$/.test(ids[i + 1] ?? '')), ids.join());
  assert.equal(new Set(ids.filter((id) => id.includes('study-opponent:'))).size, 2, ids.join());
});

/** What the tactics answer first in a fight in which this is asked. */
const answered = (before, feature) => {
  const state = applyOption(before.state, before.option).state;
  assert.equal(state.encounter.pending?.about?.feature, feature);
  return decide(state, new Map(content.profiles)).id;
};
const knows = (level, foe) => (copy) => copy.encounter.marks.push({ kind: 'studied', label: 'Study Opponent', by: wise(level), on: foe, ends: null, damage: null });

test('it studies someone for free when it rolls Initiative', () => {
  const members = (list) => list.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] }));
  const state = createFight({ id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members: members([`${wise(5)} C5`]) }, { name: 'right', members: members(['guard H3', 'stone-giant H6']) }] }, content, 1);
  assert.equal(state.encounter.pending?.about?.feature, 'Study Opponent');
  assert.equal(decide(state, new Map(content.profiles)).id, 'use:stone-giant');
});

test('it calls out a blow at a friend, and a breath weapon to the friend who is worse off', () => {
  const blow = duel([`${wise(7)} C3`, 'guard E2'], ['ogre D3'], { turn: 'ogre', change: knows(7, 'ogre') });
  assert.equal(answered({ state: blow, option: legalOptions(blow).find(({ id }) => id === 'attack:Greatclub:guard') }, 'Guard'), 'use:guard');
  const foe = 'young-red-dragon';
  const breath = duel([`${wise(7)} F3`, 'ai-mender F4', 'guard F2'], [`${foe} C3`], { turn: foe, change: (copy) => {
    knows(7, foe)(copy);
    copy.characters['ai-mender'].state.hp.current = 12;
  } });
  assert.equal(answered({ state: breath, option: legalOptions(breath).find(({ action }) => action.type === 'save_action') }, 'Forewarning'), 'use:warn:ai-mender');
});
