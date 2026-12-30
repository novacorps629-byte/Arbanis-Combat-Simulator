// Corrections of the tactics after Antigravity's review of Allen's own subclasses: the Spellwise, the
// Inquisitor, the Blood Hawk, the Inked Debt and the College of the Cant.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { caster } from '../rules/casters.js';
import { content, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { duel, get } from '../rules/duel.js';

content.characters.set('sixth-caster', caster('Caster', 'wizard', 9, ['fire-bolt', 'scorching-ray', 'fireball', 'hold-person', 'shield']));
content.characters.set('sixth-ward', caster('Ward', 'wizard', 9, ['fire-bolt', 'hold-person']));
const soldier = hero('fighter', 5, { name: 'sixth-soldier', wanted: ['defense', 'champion'] });
const NOTHING = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [], stops: [], takes: [], saves: {} };
/** What everyone else has seen of somebody. */
const seen = (copy, id, what) => { for (const known of Object.values(copy.learnt)) known[id] = { ...NOTHING, ...what }; };
const choosing = (state, tactics) => decide(state, new Map(content.profiles), tactics);
const studied = (by, on) => ({ kind: 'studied', label: 'Study Opponent', by, on, ends: null, damage: null });
/** Takes an option, and what the tactics answer to each question after it, by feature. `yes` is for a feature that is used anyway. */
function answers(before, wanted, { dice = [], change = {}, yes = null } = {}) {
  const option = legalOptions(before).find(({ id }) => id.startsWith(wanted));
  assert.ok(option, `${wanted} isn't among: ${legalOptions(before).filter(({ kind }) => kind !== 'move').map(({ id }) => id).join(', ')}`);
  let { state } = applyOption(dice.length ? withDice(before, ...dice) : before, { ...option, action: { ...option.action, ...change } });
  const said = {};
  for (let i = 0; i < 30 && ['choice', 'reaction'].includes(legalOptions(state)[0]?.kind); i++) {
    const { feature } = state.encounter.pending?.about ?? {};
    const way = feature === yes ? legalOptions(state)[0] : choosing(state);
    (said[feature ?? way.label] ??= []).push(way.id);
    ({ state } = applyOption(state, way));
  }
  return { said, state };
}
/** Everything somebody does on this turn. */
function turnOf(state, tactics) {
  const { turn } = state.encounter;
  const ids = [];
  while (!state.over && state.encounter.turn === turn && ids.length < 40) {
    const option = choosing(state, tactics);
    ids.push(option.id);
    ({ state } = applyOption(state, option));
  }
  return { ids, state };
}

// --- College of the Cant -------------------------------------------------------------------------
const cant = (level) => hero('bard', level, { wanted: ['college-of-the-cant', 'hypnotic-pattern', 'healing-word', 'shatter'], background: 'acolyte', bonus: { cha: 2, wis: 1 }, scores: { cha: 15, dex: 14, con: 13, wis: 12, int: 10, str: 8 }, name: `sixth-ai-cant-${level}` });
const sides = (left, right) => [left, right].map((members, i) => ({ name: ['left', 'right'][i], members }));
const names = (members) => members.map(({ use, at }) => `${use} ${at}`);
const scene = (left, right, how) => duel(names(left), names(right), { sides: sides(left, right), ...how });

test('an Earworm is not set off among its own side', () => {
  const bard = cant(14);
  const blurts = (friends) => {
    for (let seed = 1; seed < 40; seed++) {
      const state = scene([{ use: bard, at: 'B5', verses: [], lifted: ['fireball'], earworm: { to: 'ogre', spell: 'fireball', level: 3 } }, ...friends], [{ use: 'ogre', at: 'J5' }], { seed });
      if (get(state, 'ogre').verse) return turnOf(state).ids.some((id) => id.startsWith('earworm:'));
    }
    return assert.fail('the ogre never failed its save');
  };
  assert.equal(blurts([]), true);
  assert.equal(blurts([{ use: soldier, at: 'I5' }, { use: 'guard', at: 'I6' }]), false);
});

test('a planted Healing Word is kept for a real wound', () => {
  const uses = (hp) => {
    const state = scene([{ use: cant(5), at: 'B2', verses: [{ to: 'sixth-soldier', spell: 'healing-word', level: 1 }] }, { use: soldier, at: 'D5' }], [{ use: 'ogre', at: 'E5' }], { turn: soldier, change: (copy) => { Object.assign(copy.characters[soldier].state, { uses_spent: { 'fighter:second-wind': 9 } }); copy.characters[soldier].state.hp.current = hp; } });
    return turnOf(state).ids.some((id) => id.startsWith('item:planted-verse'));
  };
  assert.equal(uses(38), false);
  assert.equal(uses(8), true);
});

test('Bardic Inspiration goes to a carrier whose verse has a roll to add it to', () => {
  const rogue = hero('fighter', 5, { name: 'sixth-other', wanted: ['defense', 'champion'] });
  const inspired = (to) => {
    const state = scene([{ use: cant(5), at: 'B4', verses: [{ to, spell: 'shatter', level: 2 }] }, { use: soldier, at: 'D3' }, { use: rogue, at: 'D5' }], [{ use: 'ogre', at: 'K5' }]);
    return turnOf(state).ids.find((id) => id.includes('bardic-inspiration'));
  };
  assert.match(inspired(soldier), new RegExp(`${soldier}$`));
  assert.match(inspired(rogue), new RegExp(`${rogue}$`));
});

test('whoever holds the last enemy with a planted Hypnotic Pattern has no Action Surge for waking it', () => {
  const state = scene([{ use: cant(5), at: 'B2', verses: [{ to: 'sixth-soldier', spell: 'hypnotic-pattern', level: 3 }] }, { use: soldier, at: 'D5' }], [{ use: 'troll', at: 'I5' }], { turn: soldier });
  const option = legalOptions(state).find(({ id }) => id.startsWith('item:planted-verse'));
  const held = applyOption(withDice(state, [20, 1]), option).state;
  assert.ok(get(held, 'troll').conditions?.includes('incapacitated') || held.encounter.effects.some(({ target, condition }) => target === 'troll' && condition === 'incapacitated'));
  assert.ok(legalOptions(held).some(({ id }) => id.includes('action-surge')));
  assert.ok(!turnOf(held).ids.some((id) => id.includes('action-surge')));
});

// --- Warrior of the Blood Hawk -------------------------------------------------------------------
test('Into the Wind goes by the hit itself: it takes a ray of a mighty enemy that it can turn aside', () => {
  const me = hero('monk', 17, { wanted: ['warrior-of-the-blood-hawk'], background: 'soldier', bonus: { dex: 2, con: 1 }, name: 'sixth-ai-hawk' });
  const said = (wanted, hp) => {
    const before = duel([`${me} C3`, 'sixth-ward D3'], ['adult-red-dragon K3'], { turn: 'adult-red-dragon', change: (copy) => {
      Object.assign(copy.characters['sixth-ward'].state, { concentration: 'Hold Monster' });
      copy.characters[me].state.hp.current = hp;
    } });
    const option = legalOptions(before).find(({ id, label }) => id.includes(wanted) && (id.includes('sixth-ward') || label.includes('Ward')));
    return answers(before, option.id, { dice: [[20, 19]] }).said['Into the Wind']?.[0];
  };
  assert.equal(said('scorching-ray', 60), 'use:yes');
});

// --- Path of the Inked Debt ----------------------------------------------------------------------
const debtor = (level) => hero('barbarian', level, { wanted: ['path-of-the-inked-debt', 'greataxe'], background: 'soldier', bonus: { str: 2, con: 1 }, name: `sixth-ai-debtor-${level}` });
const raging = (level, left, right, marks, { turn = debtor(level), change = () => {}, ...setup } = {}) =>
  duel(left.map((x) => x.replace('ME', debtor(level))), right, { ...setup, turn, change: (copy, find) => {
    Object.assign(copy.characters[debtor(level)].state, { active: ['barbarian:rage'], inked: marks });
    change(copy, find);
  } });
const HIT = [[20, 15], [12, 5], [12, 5]];

test('The Reckoning waits while the only enemy flies out of reach', () => {
  const calls = (altitude) => turnOf(raging(14, ['ME C5'], ['adult-red-dragon F5'], 1, { change: (_, find) => { find('adult-red-dragon').altitude = altitude; } })).ids.some((id) => id.endsWith(':the-reckoning'));
  assert.equal(calls(15), false);
  assert.equal(calls(0), true);
});

test('Service takes a hard hitter away from a friend who would not last', () => {
  const said = (at) => answers(raging(14, ['ME C5', `${soldier} ${at}`], ['fire-giant D5'], 3, { change: (copy) => { seen(copy, 'fire-giant', { dealt: 100 }); copy.characters[soldier].state.hp.current = 26; copy.characters[soldier].state.hp.temp = 20; } }), 'attack:Greataxe', { dice: HIT }).said['Goats, Iron and Service'][0];
  assert.equal(said('C4'), 'use:service');
  assert.notEqual(said('A12'), 'use:service');
});

test('Blood: with all its marks it does not count on an enemy having as little left as it seems', () => {
  // Bloodied at 84 of 162: that leaves up to 49, though it may be as few as 1.
  const what = { damage: 119, whole: 40, bloodiedAt: 84 };
  const spends = (marks) => answers(raging(14, ['ME C5'], ['fire-giant D5'], marks, { change: (copy) => seen(copy, 'fire-giant', what) }), 'attack:Greataxe', { dice: HIT }).said.Blood[0];
  assert.match(spends(5), /^use:marks-/);
  assert.equal(spends(3), 'decline');
});

test('No Debt Outrun goes after an enemy that keeps its distance', () => {
  const spent = (what) => {
    const { state } = answers(raging(11, ['ME A5'], ['ogre H5'], 2, { turn: 'ogre', change: (copy) => seen(copy, 'ogre', what) }), 'end-turn');
    return 2 - state.characters[debtor(11)].state.inked;
  };
  assert.equal(spent({ dealt: 25 }), 1);
  assert.equal(spent({}), 0);
});

// --- Inquisitor ----------------------------------------------------------------------------------
const inq = (level) => hero('wizard', level, {
  wanted: ['inquisitor', 'fire-bolt', 'ray-of-frost', 'burning-hands', 'hold-person', 'counterspell'], background: 'sage', bonus: { int: 2, con: 1 },
  scores: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, name: `sixth-ai-inq-${level}`,
});

test('Unstable Casting is for an enemy that has been seen to use spell attacks', () => {
  const said = (what) => answers(duel([`${inq(10)} C3`], ['sixth-caster G3'], { change: (copy) => seen(copy, 'sixth-caster', { spells: true, ...what }) }), 'spell:hold-person', { dice: [[20, 1]] }).said['Arcane Interference'][0];
  assert.equal(said({ rays: 2, blasts: 1 }), 'use:unstable:sixth-caster');
  assert.equal(said({ rays: 1, blasts: 1 }), 'use:weakened:sixth-caster');
  // The first Fire Bolt already shows it.
  const { state } = answers(duel([`${inq(10)} C3`], ['sixth-caster G3'], { turn: 'sixth-caster' }), 'spell:fire-bolt');
  assert.equal(state.learnt.left['sixth-caster'].rays, 1);
});

test('Broken Focus is not for whoever attacks with Disadvantage already', () => {
  const cone = { change: { area: { toward: { x: 7, y: 2 } } }, dice: [[20, 1], [20, 1]] };
  const said = (change) => answers(duel([`${inq(10)} C3`], ['bandit E3', 'ogre E4'], { change: (copy, find) => { copy.characters[inq(10)].state.uses_spent['wizard:arcane-restraint'] = 9; change?.(copy, find); } }), 'spell:burning-hands', cone).said['Arcane Interference'][0];
  assert.equal(said(), 'use:broken:ogre');
  assert.equal(said((_, find) => { find('ogre').conditions.push('restrained'); }), 'use:broken:bandit');
});

test('whoever fails its save against a Counterspell is a caster', () => {
  // It has cast nothing before the Shield that is stopped.
  const before = duel([`${soldier} F3`, `${inq(10)} C3`], ['sixth-caster G3'], { change: (copy) => { copy.characters[inq(10)].state.uses_spent['wizard:arcane-restraint'] = 9; } });
  const { said } = answers(before, 'attack:Greatsword', { dice: [[20, 9], [20, 1]], yes: 'Shield' });
  assert.equal(said['Arcane Interference'][0], 'use:weakened:sixth-caster');
});

// --- Spellwise -----------------------------------------------------------------------------------
const wise = (level) => hero('fighter', level, { wanted: ['spellwise', 'greatsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, scores: { str: 15, int: 14, con: 13, dex: 12, wis: 10, cha: 8 }, name: `sixth-ai-wise-${level}` });

test('nobody is warned of a spell that only makes attack rolls', () => {
  const said = (spell) => answers(duel([`${wise(7)} C3`, 'sixth-ward D3'], ['sixth-caster K3'], { turn: 'sixth-caster', change: (copy) => { copy.encounter.marks.push(studied(wise(7), 'sixth-caster')); copy.characters['sixth-ward'].state.hp.current = 20; } }), spell).said;
  const rays = said('spell:scorching-ray:sixth-ward');
  assert.deepEqual(rays.Reaction, ['decline']);
  assert.equal(rays.Forewarning, undefined);
  assert.match(said('spell:hold-person:sixth-ward').Reaction?.[0] ?? 'use:warn', /use:warn|decline/);
});

test('Stagger only while there is a Reaction that it could stop', () => {
  const said = (change, friends = []) => answers(duel([`${wise(15)} C3`, ...friends], ['sixth-caster D3'], { change: (copy, find) => {
    copy.encounter.marks.push(studied(wise(15), 'sixth-caster'));
    seen(copy, 'sixth-caster', { spells: true, wards: true });
    find(wise(15)).attacks_left = 0;
    change?.(copy, find);
  } }), 'attack:Greatsword', { dice: [[20, 12]] }).said['Spellwise Techniques'][0];
  // Alone, with its Reaction used: it can only shield itself again after the Stagger has ended.
  assert.equal(said((_, find) => { find('sixth-caster').used.reaction = true; }), 'use:exploit');
});
