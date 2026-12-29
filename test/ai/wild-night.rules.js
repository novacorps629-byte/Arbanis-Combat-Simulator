// The tactics of the Wild Night Domain, Allen's own Cleric subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { caster } from '../rules/casters.js';
import { duel } from '../rules/duel.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const cleric = (level) => hero('cleric', level, { wanted: ['wild-night-domain', 'sacred-flame'], name: `ai-night-${level}` });
const friend = hero('fighter', 5, { name: 'ai-night-friend', wanted: ['defense', 'champion', 'greatsword'] });
content.characters.set('ai-night-holder', caster('Holder', 'sorcerer', 9, ['hold-person', 'fire-bolt']));
const choosing = (state) => decide(state, new Map(content.profiles));

/** What it answers to each question of a feature after an option was taken. */
function answers(before, id, dice = []) {
  const option = legalOptions(before).find((x) => x.id.startsWith(id));
  assert.ok(option, id);
  let { state } = applyOption(dice.length ? withDice(before, ...dice) : before, option);
  const given = {};
  for (let i = 0; i < 20 && ['choice', 'reaction'].includes(legalOptions(state)[0]?.kind); i++) {
    const { feature } = state.encounter.pending.about ?? state.encounter.pending;
    const way = choosing(state);
    given[feature ?? way.label] = way.id;
    ({ state } = applyOption(state, way));
  }
  return { given, state };
}
const picked = (given, text) => Object.values(given).find((id) => id?.includes(text));
const night = (level, left, right, { mask = true, change = () => {}, ...setup } = {}) =>
  duel(left.map((x) => x.replace('ME', cleric(level))), right, { ...setup, change: (copy, find) => {
    if (mask) copy.characters[cleric(level)].state.active = ['cleric:the-foxs-mask'];
    change(copy, find);
  } });
const PULL = 'feature:cleric:the-foxs-mask';
const MISS = [[20, 2], [20, 1], [20, 1]];

test('it pulls down the mask when enemies are near, and not for one far away', () => {
  const pulls = (foes) => {
    const ids = [];
    playOut(scene([`${cleric(5)} C5`, `${friend} D5`], foes, { profiles: [steady, steady], seed: 1 }), (_, { who, id }) => { if (who === cleric(5)) ids.push(id); });
    return ids.some((id) => id.startsWith(PULL));
  };
  assert.ok(pulls(['ogre G5', 'ogre G7', 'ogre G3']));
  const far = night(5, ['ME A1'], ['ogre S11'], { mask: false, map: 'open-field-20x12' });
  assert.ok(!choosing(far).id.startsWith(PULL));
});

test('a blow that backfires goes to whoever it would drop, and else to the ground', () => {
  const nothing = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [], stops: [], takes: [], saves: {} };
  const swing = (seen) => answers(night(5, ['ME C5', `${friend} D4`], ['ogre D5', 'ogre F5'], { turn: 'ogre-1', change: (copy) => {
    for (const known of Object.values(copy.learnt)) known['ogre-2'] = { ...nothing, ...seen };
  } }), `attack:Greatclub:${cleric(5)}`, MISS).given;
  assert.equal(picked(swing({}), 'ground'), 'use:ground');
  assert.equal(picked(swing({ damage: 58, whole: 30, bloodiedAt: 30 }), 'friend:'), 'use:friend:ogre-2');
});

test('it takes the snow while it is free, and keeps its highest slots', () => {
  const before = (spent) => night(17, ['ME C5'], ['ogre G5'], { mask: false, change: (copy) => {
    if (spent) copy.characters[cleric(17)].state.uses_spent = { 'cleric:first-snow': 1 };
  } });
  assert.equal(answers(before(false), PULL).given['First Snow'], 'use:snow');
  assert.equal(answers(before(true), PULL).given['First Snow'], 'decline');
});

test('Nearly Had Me is for a hit that would drop somebody, not for a scratch', () => {
  const hit = (hp, foe, strike) => answers(night(6, ['ME C5', `${friend} D4`], [`${foe} D5`], { turn: foe, mask: false, change: (copy) => {
    copy.characters[friend].state.hp.current = hp;
  } }), `${strike}:${friend}`, [[20, 19]]).given['Nearly Had Me'];
  assert.equal(hit(6, 'ogre', 'attack:Greatclub'), 'use:yes');
  assert.equal(hit(44, 'bandit', 'attack:Scimitar'), 'decline');
});

test('The Youngest Leads is for a fighter who could not get to anybody', () => {
  const lead = (at) => answers(night(5, ['ME A5', `${friend} B5`], [`ogre ${at}`], { mask: false, map: 'open-field-20x12' }), PULL).given;
  assert.ok(picked(lead('N5'), `use:${friend}`) || picked(lead('N5'), 'go:'));
  assert.equal(picked(lead('E5'), 'go:'), undefined);
});

test('Nearly Had Me saves a friend from Hold Person', () => {
  const failing = (d20) => answers(night(6, ['ME C5', `${friend} D4`], ['ai-night-holder H5'], { turn: 'ai-night-holder', mask: false }), `spell:hold-person:${friend}`, [[20, d20]]).given['Nearly Had Me'];
  assert.equal(failing(3), 'use:yes');
  // A 20 saves without it.
  assert.equal(failing(20), undefined);
});

test('in the snow it doesn\'t wait for a worse blow, because two can backfire', () => {
  const swing = (snow) => answers(night(17, ['ME C5', `${friend} D4`], ['bandit C4', 'ogre D5'], { turn: 'bandit', change: (copy) => {
    if (snow) copy.encounter.marks.push({ kind: 'snowing', label: 'First Snow', by: cleric(17), on: cleric(17), ends: null, damage: null });
  } }), `attack:Scimitar:${cleric(17)}`, [[20, 2], [20, 2]]).given["The Fox's Mask"];
  assert.equal(swing(true), 'use:yes');
  assert.equal(swing(false), 'decline');
});

// --- after Antigravity's third review ------------------------------------------------------------

test('it doesn\'t send fire back at devils that are known to be Immune to it', () => {
  const nothing = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [], stops: [], takes: [], saves: {} };
  const flame = (known, ...others) => {
    const before = night(5, ['ME C5'], ['barbed-devil H5', ...others], { turn: 'barbed-devil', change: (copy) => {
      if (known) for (const seen of Object.values(copy.learnt)) seen['barbed-devil'] = { ...nothing, shrugs: ['fire'], stops: ['fire'] };
    } });
    const hurl = legalOptions(before).find(({ kind, id }) => kind === 'attack' && id.includes('Hurl Flame'));
    return answers(before, hurl.id, [[20, 1], [20, 1], [20, 1]]).given;
  };
  assert.equal(flame(false)["The Fox's Mask"], 'use:yes', 'nobody has seen it shrug off fire yet');
  assert.equal(flame(true)["The Fox's Mask"], 'decline', 'the miss of another can still backfire');
  const { "The Fox's Mask": mask, "The Fox's Mask: Backfire": back } = flame(true, 'ogre J5');
  assert.deepEqual([mask, back], ['use:yes', 'use:friend:ogre']);
});

/** What this enemy has done so far: enough damage to be feared. */
const feared = (copy, id, dealt) => {
  for (const known of Object.values(copy.learnt)) known[id] = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, deals: {}, spells: false, shrugs: [], stops: [], takes: [], saves: {}, dealt };
};

test('Nearly Had Me isn\'t for a hit that Temporary Hit Points take', () => {
  const hit = (hp, temp) => answers(night(6, ['ME C5', `${friend} D4`], ['ogre D5'], { turn: 'ogre', mask: false, change: (copy) => {
    Object.assign(copy.characters[friend].state.hp, { current: hp, temp });
    feared(copy, 'ogre', 60);
  } }), `attack:Greatclub:${friend}`, [[20, 19]]).given['Nearly Had Me'];
  assert.equal(hit(16, 0), 'use:yes');
  assert.equal(hit(10, 34), 'decline');
});

test('Nearly Had Me isn\'t for a dragon that would most likely hit again', () => {
  const soft = hero('fighter', 17, { name: 'ai-night-soft', wanted: ['champion', 'greatsword'] });
  const rend = (dealt) => {
    const before = night(17, ['ME C5', `${soft} D4`], ['adult-red-dragon E5'], { turn: 'adult-red-dragon', mask: false, change: (copy) => {
      feared(copy, 'adult-red-dragon', dealt);
    } });
    const strike = legalOptions(before).find(({ kind, id, target }) => kind === 'attack' && target === soft && id.includes('Rend'));
    return answers(before, strike.id, [[20, 15]]).given['Nearly Had Me'];
  };
  assert.equal(rend(200), 'decline');
  assert.equal(rend(500), 'use:yes', 'a hit that would drop somebody is worth a try');
});
