// The Inquisitor, Allen's own Wizard subclass, from the text approved on 29 December 2026. Every
// feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableLog } from '../../src/log/readable.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { content, onTurnOf } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, hp, left, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const SCORES = { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 };
const WANTED = ['detect-magic', 'fire-bolt', 'acid-splash', 'ray-of-frost', 'burning-hands', 'hold-person', 'web', 'misty-step', 'fireball', 'banishment', 'disintegrate'];
const like = (subclass) => (level) => hero('wizard', level, { wanted: [subclass, ...WANTED], background: 'sage', bonus: { int: 2, con: 1 }, scores: SCORES, name: `${subclass}-${level}` });
const inq = like('inquisitor');
const evoker = like('evoker');
const SPELLS = ['fire-bolt', 'fireball', 'hold-person', 'misty-step', 'counterspell', 'web'];
content.characters.set('foe-wizard', caster('Foe', 'wizard', 9, SPELLS));
content.characters.set('foe-cleric', caster('Zealot', 'cleric', 9, ['hold-person', 'guiding-bolt', 'sacred-flame']));
content.characters.set('friend', caster('Friend', 'cleric', 9, ['hold-person', 'bless']));

const RESTRAINT = 'use Arcane Restraint';
const INTERFERENCE = 'use Arcane Interference';
const NONLETHAL = 'use Nonlethal Spellcasting';
/** The Inquisitor's own Counterspell, and not the one against that. */
const MINE = 'inquisitor-6: cast Counterspell';
const COUNTER = 'use Investigative Counterspell';
const FAILS = [[20, 1]];
const SAVES = [[20, 20]];
const ids = (state) => legalOptions(state).map(({ id }) => id);
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const kinds = (state, on) => state.encounter.marks.filter((m) => m.on === on).map(({ label }) => label);
const held = (state, id) => state.encounter.effects.filter((x) => x.target === id && x.label === 'Arcane Restraint').length;
const slots = (state, id, level) => sheet(state, id).play.spell_slots.find((x) => x.level === level).spent;
/** An Arcane Interference that someone has on it already. */
const under = (kind, label, by, on) => ({ kind, label, by, on, ends: { at: 'end', of: by, count: 1, skip_current: false }, damage: null, ...(kind === 'weakened' ? { spells: [] } : {}) });
/** Lets turns pass until it is this creature's, and says no to everything. */
const until = (state, id, at = (s) => s.encounter.order[s.encounter.turn] === id) => {
  for (let i = 0; i < 6 && (i === 0 || !at(state)); i++) ({ state } = take(state, 'end-turn'));
  assert.ok(at(state));
  return state;
};

test('its features come at levels 3, 6, 10 and 14', () => {
  const at = { containment_specialist: 3, investigative_counterspell: 6, arcane_interference: 10, inescapable_binding: 14 };
  for (const level of [3, 5, 6, 9, 10, 13, 14, 20]) {
    const me = inq(level);
    const mine = sheet(duel([`${me} C3`], ['ogre G3']), me);
    for (const [rule, from] of Object.entries(at)) assert.equal(mine.rules.includes(rule), level >= from, `${rule} at ${level}`);
    assert.equal(mine.spells.some(({ id }) => id === 'counterspell'), level >= 6, `Counterspell at ${level}`);
  }
});

test('Arcane Forensics: Expertise in Arcana, and Detect Magic in its spellbook', () => {
  const me = inq(3);
  const state = duel([`${me} C3`], ['ogre G3']);
  const arcana = sheet(state, me).skills.find(({ skill }) => skill === 'arcana');
  assert.equal(arcana.expertise, true);
  assert.equal(arcana.modifier, viewOf(state, me).modifiers.int + 2 * viewOf(state, me).proficiency_bonus);
  const { choices } = state.characters[me].build;
  const [[, free]] = Object.entries(choices).filter(([key]) => key.endsWith('#arcane_forensics'));
  assert.equal(content.catalog.spells[free[0]].level, 1);
  assert.ok(Object.values(choices).flat().includes('detect-magic'));
});

test('Arcane Restraint: a failed save, one use for each creature, until the start of its next turn', () => {
  const me = inq(5);
  const before = duel([`${me} C3`], ['bandit G3', 'guard G4']);
  const uses = left(before, me, 'arcane-restraint');
  assert.equal(uses, viewOf(before, me).modifiers.int);
  const done = take(before, 'spell:hold-person:bandit', { dice: FAILS, answers: { [RESTRAINT]: 'use' } });
  assert.ok(has(done.state, 'bandit', 'restrained'));
  assert.equal(left(done.state, me, 'arcane-restraint'), uses - 1);
  assert.match(readableLog([...before.opening, ...done.events]), /Arcane Restraint/);
  const later = take(done.state, 'end-turn').state;
  assert.equal(held(later, 'bandit'), 1);
  assert.equal(held(until(later, me), 'bandit'), 0);
});

test('Arcane Restraint: not after a save that succeeds, without a use left, or for another Wizard', () => {
  const me = inq(5);
  const saved = take(duel([`${me} C3`], ['bandit G3']), 'spell:hold-person:bandit', { dice: SAVES });
  assert.deepEqual(asks(saved, RESTRAINT), []);
  const spent = duel([`${me} C3`], ['bandit G3'], { change: (copy) => { copy.characters[me].state.uses_spent['wizard:arcane-restraint'] = 3; } });
  assert.deepEqual(asks(take(spent, 'spell:hold-person:bandit', { dice: FAILS }), RESTRAINT), []);
  const other = evoker(5);
  assert.deepEqual(asks(take(duel([`${other} C3`], ['bandit G3']), 'spell:hold-person:bandit', { dice: FAILS }), RESTRAINT), []);
});

test('Arcane Restraint: only on enemies that can be Restrained', () => {
  const me = inq(5);
  // A specter is immune to the condition.
  const ghost = duel([`${me} C3`], ['specter E3', 'bandit E4'], { change: (_, find) => { find('specter').conditions.push('paralyzed'); find('bandit').conditions.push('paralyzed'); } });
  const done = take(ghost, 'spell:burning-hands', { change: { area: { toward: { x: 7, y: 2 } } } });
  assert.equal(asks(done, RESTRAINT).length, 1);
  assert.ok(asks(done, RESTRAINT)[0].includes('use:bandit'));
  assert.ok(!asks(done, RESTRAINT)[0].includes('use:specter'));
});

test('Arcane Restraint: several creatures at once take a use each', () => {
  const me = inq(5);
  const before = duel([`${me} C3`], ['bandit E3', 'guard E4'], { change: (_, find) => { for (const id of ['bandit', 'guard']) find(id).conditions.push('paralyzed'); } });
  const uses = left(before, me, 'arcane-restraint');
  const done = take(before, 'spell:burning-hands', { change: { area: { toward: { x: 7, y: 2 } } }, answers: { 'use:bandit': 'bandit', 'use:guard': 'guard' } });
  assert.ok(has(done.state, 'bandit', 'restrained') && has(done.state, 'guard', 'restrained'));
  assert.equal(left(done.state, me, 'arcane-restraint'), uses - 2);
});

test('Arcane Restraint: also when a save against its spell is repeated on a later turn', () => {
  const me = inq(5);
  const first = take(duel([`${me} C3`], ['bandit G3', 'guard G5']), 'spell:hold-person:bandit', { dice: FAILS });
  const its = take(first.state, 'end-turn').state;
  const again = take(its, 'end-turn', { dice: FAILS, answers: { [RESTRAINT]: 'bandit' } });
  assert.equal(held(again.state, 'bandit'), 1);
});

test('Arcane Restraint: only once on a creature for each casting of a spell', () => {
  const me = inq(5);
  const before = duel([`${me} C3`], ['bandit G3', 'guard G5']);
  const uses = left(before, me, 'arcane-restraint');
  // Used on the first save, so not on a later one of the same casting.
  const first = take(before, 'spell:hold-person:bandit', { dice: FAILS, answers: { [RESTRAINT]: 'use' } });
  const later = take(take(first.state, 'end-turn').state, 'end-turn', { dice: FAILS });
  assert.ok(has(later.state, 'bandit', 'paralyzed'));
  assert.deepEqual(asks(later, RESTRAINT), []);
  assert.equal(left(later.state, me, 'arcane-restraint'), uses - 1);
  // Not used on the first, so on a later one, and then not again.
  const none = take(before, 'spell:hold-person:bandit', { dice: FAILS });
  const its = take(take(none.state, 'end-turn').state, 'end-turn', { dice: FAILS, answers: { [RESTRAINT]: 'bandit' } });
  assert.equal(left(its.state, me, 'arcane-restraint'), uses - 1);
  let { state } = its;
  let done;
  for (let i = 0; i < 6 && state.encounter.round < 3; i++) ({ state } = done = take(state, 'end-turn', { dice: FAILS }));
  assert.deepEqual(asks(done, RESTRAINT), []);
  // Another casting is another chance.
  while (state.encounter.order[state.encounter.turn] !== me) ({ state } = take(state, 'end-turn', { dice: FAILS }));
  assert.equal(asks(take(state, 'spell:hold-person:bandit', { dice: FAILS }), RESTRAINT).length, 1);
});

test('Arcane Restraint: a second Blindness on someone else leaves the first casting as it was', () => {
  const me = hero('wizard', 5, { wanted: ['inquisitor', 'blindness-deafness'], background: 'sage', bonus: { int: 2, con: 1 }, scores: SCORES, name: 'inquisitor-blinds' });
  const before = duel([`${me} C3`], ['bandit G3', 'guard G5']);
  const one = take(before, 'spell:blindness-deafness:blinded:bandit', { dice: FAILS, answers: { [RESTRAINT]: 'use' } });
  let state = take(one.state, 'end-turn').state;
  const repeats = [];
  for (let i = 0; i < 9 && state.encounter.round < 4; i++) {
    const mine = state.encounter.order[state.encounter.turn] === me && state.encounter.round === 3;
    if (mine) ({ state } = take(state, 'spell:blindness-deafness:blinded:guard', { dice: FAILS }));
    const done = take(state, 'end-turn', { dice: FAILS });
    repeats.push(...asks(done, RESTRAINT));
    ({ state } = done);
  }
  assert.ok(has(state, 'bandit', 'blinded') && has(state, 'guard', 'blinded'));
  assert.ok(repeats.length && repeats.every((x) => x.includes('use:guard') || !x.includes('bandit')), repeats.join());
});

test('Nonlethal Spellcasting: an enemy at 0 Hit Points is knocked out and lives', () => {
  const me = inq(3);
  const before = duel([`${me} C3`], ['bandit G3', 'guard G5'], { change: (_, find) => { find('bandit').hp = 1; } });
  const done = take(before, 'spell:fire-bolt:bandit', { dice: [[20, 19]], answers: { [NONLETHAL]: 'yes' } });
  assert.equal(get(done.state, 'bandit').captured, true);
  assert.equal(hp(done.state, 'bandit'), 0);
  assert.deepEqual(only(done.events, 'status').map(({ who, status }) => [who, status]), [['bandit', 'knocked-out']]);
  assert.match(readableLog([...before.opening, ...done.events]), /knocked out, and lives/);
  const killed = take(before, 'spell:fire-bolt:bandit', { dice: [[20, 19]] });
  assert.equal(get(killed.state, 'bandit').captured, undefined);
  assert.equal(only(killed.events, 'status')[0].status, 'dead');
});

test('Nonlethal Spellcasting: a character is Stable, even when the damage would kill outright', () => {
  const me = inq(3);
  content.characters.set('frail', caster('Frail', 'wizard', 1, ['fire-bolt']));
  const before = duel([`${me} C3`], ['frail G3'], { change: (copy) => { copy.characters.frail.state.hp.current = 1; copy.characters.frail.state.hp.max_bonus = undefined; } });
  const done = take(before, 'spell:fire-bolt:frail', { dice: [[20, 19]], answers: { [NONLETHAL]: 'yes' } });
  const { state } = done.state.characters.frail;
  assert.deepEqual([state.hp.current, state.stable, state.dead], [0, true, false]);
  assert.ok(has(done.state, 'frail', 'unconscious'));
});

test('Nonlethal Spellcasting: not for a weapon, a spell of another class or another Wizard', () => {
  const me = inq(3);
  const weak = (_, find) => { find('bandit').hp = 1; };
  const stab = take(duel([`${me} F3`], ['bandit G3', 'guard G5'], { change: weak }), 'attack:Dagger:bandit', { dice: [[20, 19]] });
  assert.equal(get(stab.state, 'bandit').defeated, true);
  assert.deepEqual(asks(stab, NONLETHAL), []);
  const other = evoker(3);
  assert.deepEqual(asks(take(duel([`${other} C3`], ['bandit G3', 'guard G5'], { change: weak }), 'spell:fire-bolt:bandit', { dice: [[20, 19]] }), NONLETHAL), []);
});

test('Nonlethal Spellcasting: Disintegrate leaves nothing to spare', () => {
  const me = 'duster';
  const build = structuredClone(content.characters.get(inq(11)));
  build.choices['class:wizard#prepared'][0] = 'disintegrate';
  content.characters.set(me, build);
  const before = duel([`${me} C3`], ['bandit G3', 'guard G5'], { change: (_, find) => { find('bandit').hp = 1; } });
  const done = take(before, 'spell:disintegrate:bandit', { dice: FAILS });
  assert.equal(get(done.state, 'bandit').defeated, true);
  assert.deepEqual(asks(done, NONLETHAL), []);
});

test('Nonlethal Spellcasting: whoever is knocked out has no Death Burst', () => {
  const me = inq(3);
  const before = duel([`${me} C3`], ['magma-mephit G3', 'guard G4'], { change: (_, find) => { find('magma-mephit').hp = 1; } });
  const spare = take(before, 'spell:ray-of-frost:magma-mephit', { dice: [[20, 19]], answers: { [NONLETHAL]: 'yes' } });
  const burst = (done) => only(done.events, 'save').filter(({ who }) => who === 'guard').length;
  assert.equal(burst(spare), 0);
  assert.equal(burst(take(before, 'spell:ray-of-frost:magma-mephit', { dice: [[20, 19]] })), 1);
});

const countering = (me, { spent = 0 } = {}) => duel([`${me} C3`], ['foe-wizard G3'], { turn: 'foe-wizard', change: (copy) => {
  if (spent) copy.characters[me].state.uses_spent['wizard:investigative-counterspell'] = 1;
} });
const BOLT = (me) => `spell:fire-bolt:${me}`;

test('Investigative Counterspell: the slot stays when the creature saves, once per Long Rest', () => {
  const me = inq(6);
  const before = countering(me);
  const kept = take(before, BOLT(me), { dice: SAVES, answers: { [COUNTER]: 'yes', [MINE]: 'use' } });
  assert.equal(slots(kept.state, me, 3), 0);
  assert.equal(left(kept.state, me, 'investigative-counterspell'), 0);
  const declined = take(before, BOLT(me), { dice: SAVES, answers: { [COUNTER]: 'decline', [MINE]: 'use' } });
  assert.equal(slots(declined.state, me, 3), 1);
  assert.equal(left(declined.state, me, 'investigative-counterspell'), 1);
  const again = take(countering(me, { spent: 1 }), BOLT(me), { dice: SAVES, answers: { [MINE]: 'use' } });
  assert.deepEqual(asks(again, COUNTER), []);
  assert.equal(slots(again.state, me, 3), 1);
});

test('Investigative Counterspell: a spell that it stops costs the slot, and can be followed by Arcane Restraint', () => {
  const me = inq(6);
  const done = take(countering(me), BOLT(me), { dice: FAILS, answers: { [RESTRAINT]: 'foe-wizard', [MINE]: 'use' } });
  assert.deepEqual(asks(done, COUNTER), []);
  assert.equal(slots(done.state, me, 3), 1);
  assert.equal(held(done.state, 'foe-wizard'), 1);
});

test('Arcane Interference: one creature, once per turn, from level 10', () => {
  const me = inq(10);
  const before = duel([`${me} C3`], ['bandit G3', 'guard G4']);
  const done = take(before, 'spell:hold-person:bandit', { dice: FAILS, answers: { [INTERFERENCE]: 'broken:bandit' } });
  assert.deepEqual(kinds(done.state, 'bandit'), ['Broken Focus']);
  assert.ok(get(done.state, me).features_used.includes('arcane-interference'));
  assert.match(readableLog([...before.opening, ...done.events]), /Broken Focus/);
  const used = duel([`${me} C3`], ['bandit G3'], { change: (_, find) => { find(me).features_used.push('arcane-interference'); } });
  assert.deepEqual(asks(take(used, 'spell:hold-person:bandit', { dice: FAILS }), INTERFERENCE), []);
  const young = inq(9);
  assert.deepEqual(asks(take(duel([`${young} C3`], ['bandit G3']), 'spell:hold-person:bandit', { dice: FAILS }), INTERFERENCE), []);
});

test('Arcane Interference: a new one takes the place of an old one, and lasts until the end of its next turn', () => {
  const me = inq(10);
  const before = duel([`${me} C3`], ['bandit G3'], { change: (copy) => copy.encounter.marks.push(under('unstable', 'Unstable Casting', me, 'bandit')) });
  const done = take(before, 'spell:hold-person:bandit', { dice: FAILS, answers: { [INTERFERENCE]: 'weakened:bandit' } });
  assert.deepEqual(kinds(done.state, 'bandit'), ['Weakened Casting']);
  const mine = until(done.state, me);
  assert.deepEqual(kinds(mine, 'bandit'), ['Weakened Casting'], 'still there on its next turn');
  assert.deepEqual(kinds(take(mine, 'end-turn').state, 'bandit'), []);
});

/** The first attack roll or save of a kind among the events. */
const modeOf = (done, type) => only(done.events, type)[0]?.mode ?? 'normal';
const marked = (foe, me, kind, label) => duel([`${me} C3`], [`${foe} G3`], { turn: foe, change: (copy) => { copy.encounter.marks.push(under(kind, label, me, foe)); copy.characters[me].state.spell_slots_spent = [0, 0, 3, 3, 3]; } });

test('Broken Focus: Disadvantage on the next attack roll only', () => {
  const me = inq(10);
  const first = take(duel([`${me} C3`], ['bandit G3']), 'spell:hold-person:bandit', { dice: FAILS, answers: { [INTERFERENCE]: 'broken:bandit' } });
  const free = onTurnOf(first.state, 'bandit', (copy) => { copy.encounter.effects = []; copy.encounter.combatants.find(({ id }) => id === 'bandit').conditions = []; });
  const shot = take(free, `attack:Light Crossbow:${me}`);
  assert.equal(only(shot.events, 'attack')[0].mode ?? only(shot.events, 'attack')[0].dice?.length, 'disadvantage');
  assert.deepEqual(kinds(shot.state, 'bandit'), []);
});

test('Unstable Casting: Disadvantage on the attack rolls of arcane spells, and no others', () => {
  const me = inq(10);
  const bolt = take(marked('foe-wizard', me, 'unstable', 'Unstable Casting'), BOLT(me));
  assert.equal(modeOf(bolt, 'attack'), 'disadvantage');
  const divine = take(marked('foe-cleric', me, 'unstable', 'Unstable Casting'), `spell:guiding-bolt:${me}`);
  assert.equal(modeOf(divine, 'attack'), 'normal');
  const blow = take(marked('foe-wizard', me, 'unstable', 'Unstable Casting'), 'attack:Dagger:thrown');
  assert.equal(modeOf(blow, 'attack'), 'normal');
});

test('Weakened Casting: Advantage on saves against the arcane spells it casts meanwhile, and no others', () => {
  const me = inq(10);
  const hold = `spell:hold-person:${me}`;
  assert.equal(modeOf(take(marked('foe-wizard', me, 'weakened', 'Weakened Casting'), hold), 'save'), 'advantage');
  assert.equal(modeOf(take(marked('foe-cleric', me, 'weakened', 'Weakened Casting'), hold), 'save'), 'normal');
  // A spell from before is as hard to shake off as ever.
  const old = marked('foe-wizard', me, 'weakened', 'Weakened Casting');
  const plain = duel([`${me} C3`], ['foe-wizard G3'], { turn: 'foe-wizard', change: (copy) => { copy.characters[me].state.spell_slots_spent = [0, 0, 3, 3, 3]; } });
  const begin = (state) => take(state, hold, { dice: [[20, 1], [20, 1]] }).state;
  const repeats = (state) => {
    const mine = onTurnOf(state, me);
    return modeOf(take(mine, 'end-turn'), 'save');
  };
  assert.equal(repeats(begin(old)), 'advantage', 'cast while it lasted');
  const before = begin(plain);
  assert.equal(repeats(onTurnOf(before, me, (copy) => copy.encounter.marks.push(under('weakened', 'Weakened Casting', me, 'foe-wizard')))), 'normal', 'cast before');
});

/** The foe is Restrained by the Inquisitor's Arcane Restraint. */
const restrained = (me, more = () => {}, label = 'Arcane Restraint') => duel([`${me} C3`, 'friend C6'], ['foe-wizard G3'], { turn: 'foe-wizard', change: (copy, find) => {
  find('foe-wizard');
  copy.characters['foe-wizard'].state.conditions.push('restrained');
  copy.encounter.effects.push({ id: 'effect-900', target: 'foe-wizard', condition: 'restrained', source: me, label, concentration: false, ends: { at: 'start', of: me, count: 1, skip_current: false }, escape_dc: null, escape_skill: null, ends_on: [], repeat_save: null });
  more(copy);
} });
const jumps = (state) => ids(state).some((id) => id.startsWith('spell:misty-step'));

test('Inescapable Binding: no teleporting while its Arcane Restraint or its Wizard spell holds', () => {
  assert.ok(!jumps(restrained(inq(14))));
  assert.ok(!jumps(restrained(inq(14), () => {}, 'Web')));
  assert.ok(jumps(restrained(inq(13))), 'not before level 14');
  assert.ok(jumps(restrained(inq(14), () => {}, 'Entangle')), 'not a Wizard spell');
  assert.ok(jumps(restrained(inq(14), (copy) => { copy.encounter.effects = []; })), 'Restrained by something else');
});

test('Inescapable Binding: it keeps the creature on this plane as well', () => {
  const me = inq(14);
  const state = onTurnOf(restrained(me), me);
  const done = take(state, 'spell:banishment:foe-wizard', { dice: FAILS });
  assert.ok(get(done.state, 'foe-wizard').position, 'still there');
  assert.ok(!has(done.state, 'foe-wizard', 'incapacitated'));
  const free = take(onTurnOf(restrained(inq(13)), inq(13)), 'spell:banishment:foe-wizard', { dice: FAILS });
  assert.equal(get(free.state, 'foe-wizard').position, null);
});
