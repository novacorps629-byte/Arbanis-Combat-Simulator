// Wild Magic Sorcery (content/arbanis/subclasses/wild-magic-sorcery.json): every row of the Surge
// table that Allen sent, with the simple versions that Allen approved, and what the Sorcerer can do about it.

import assert from 'node:assert/strict';
import test from 'node:test';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, has, hp, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const wild = (level) => hero('sorcerer', level, { wanted: ['wild-magic-sorcery', 'mage-armor', 'magic-missile', 'fire-bolt', 'burning-hands'], name: `wild-${level}` });
const spells = (state, id, more = () => true) => legalOptions(state).filter(({ kind, action }) => kind === 'spell' && action.spell === id && !action.metamagic && more(action));
const TIDES = (state, me) => sheet(state, me).play.uses.find(({ key }) => key.endsWith(':tides-of-chaos')).key;
const surge = (state, id, word) => state.encounter.marks.some((m) => m.kind === 'surge' && m.on === id && m.word === word);
const next = (state, id) => changed(state, (copy, find) => {
  copy.encounter.turn = copy.encounter.order.indexOf(id);
  Object.assign(find(id).used, { action: false, bonus_action: false, reaction: false });
  find(id).cast_this_turn = { slot: false, leveled: false, quickened: false, ...Object.fromEntries(Object.keys(find(id).cast_this_turn).map((key) => [key, false])) };
});

/** Tides of Chaos is spent, so Mage Armor (which rolls nothing) brings a surge with this d100. */
function surges(d100, dice = [], { level = 3, left: mine = [], right = ['ogre D3'], answers = {}, hurt = 0, change = () => {} } = {}) {
  const me = wild(level);
  const fresh = duel([`${me} C3`, ...mine], right);
  const state = changed(fresh, (copy, find) => {
    copy.characters[me].state.uses_spent[TIDES(fresh, me)] = 1;
    if (hurt) copy.characters[me].state.hp.current = viewOf(fresh, me).max_hp - hurt;
    change(copy, find);
  });
  const done = take(state, spells(state, 'mage-armor', ({ targets }) => targets[0] === me)[0], { dice: [[100, d100], ...dice], answers });
  assert.equal(left(done.state, me, 'tides-of-chaos'), 1, 'Tides of Chaos is back');
  return { me, before: state, ...done };
}

test('a surge comes on a 20, once per turn', () => {
  const me = wild(3);
  const state = duel([`${me} C3`], ['ogre D3']);
  const [armor] = spells(state, 'mage-armor', ({ targets }) => targets[0] === me);
  // 49 to 52: the floating shield.
  const done = take(state, armor, { dice: [[20, 20], [100, 50]] });
  assert.equal(viewOf(done.state, me).armor_class, viewOf(take(state, armor, { dice: [[20, 19]] }).state, me).armor_class + 2);
});

test('Tides of Chaos gives Advantage, and is spent', () => {
  const me = wild(3);
  const state = duel([`${me} C3`], ['ogre G3']);
  const [bolt] = spells(state, 'fire-bolt');
  const done = take(state, bolt, { dice: [[20, 2], [20, 18], [10, 5]], answers: { 'Tides of Chaos': 'use' } });
  assert.ok(lost(state, done, 'ogre') > 0);
  assert.equal(left(done.state, me, 'tides-of-chaos'), 0);
  assert.equal(get(done.state, me).used.reaction, false);
});

test('01–04: another surge at the start of each turn', () => {
  const { me, state } = surges(3);
  assert.ok(surge(state, me, 'again'));
});

test('05–08: only a 4 brings the Unicorn, for a minute', () => {
  assert.equal(surges(5, [[4, 2]]).state.encounter.combatants.length, 2);
  const { state, me } = surges(5, [[4, 4]]);
  const guest = state.encounter.combatants.at(-1);
  assert.equal(guest.monster, 'unicorn');
  assert.equal(guest.side, get(state, me).side);
  assert.ok(surge(state, guest.id, 'visitor'));
});

test('09–12: 5 Hit Points at the start of each turn', () => {
  const { state, me } = surges(10, [], { hurt: 9 });
  assert.equal(state.encounter.marks.find(({ modifier }) => modifier?.regenerates)?.modifier.regenerates, 5);
  const ogre = take(state, 'end-turn').state;
  const back = take(ogre, 'end-turn').state;
  assert.equal(hp(back, me), hp(state, me) + 5);
});

test('13–16: Disadvantage on the saves against the next spell that has one', () => {
  const { state, me } = surges(14);
  const now = next(state, me);
  const done = take(now, spells(now, 'burning-hands')[0], { dice: [[6, 3], [6, 3], [6, 3]] });
  assert.ok(!surge(done.state, me, 'baneful'), 'used up');
});

test('17–20: bigger, or a third eye; the rest does nothing', () => {
  assert.ok(surges(18, [[8, 2]]).state.encounter.marks.some(({ modifier }) => modifier?.size === 1));
  const { state, me } = surges(18, [[8, 6]]);
  assert.ok(surge(state, me, 'eye'));
  assert.ok(!surges(18, [[8, 7]]).state.encounter.marks.some(({ label }) => label.startsWith('Wild')));
});

test('21–24: spells take a Bonus Action', () => {
  const { state } = surges(22);
  const [bolt] = spells(state, 'fire-bolt', (action) => action.bonus_action);
  assert.ok(bolt);
  assert.equal(get(take(state, bolt).state, wild(3)).used.bonus_action, true);
});

test('25–28: away until the end of the next turn', () => {
  const { state, me } = surges(26);
  assert.equal(get(state, me).position, null);
  let now = state;
  for (let i = 0; i < 2; i++) {
    now = take(now, 'end-turn').state;
    assert.equal(get(now, me).position, null);
  }
  now = take(now, 'end-turn').state;
  assert.ok(get(now, me).position);
});

test('29–32: the next damaging spell does the most it can', () => {
  const { state, me } = surges(30);
  const now = next(state, me);
  const [missile] = spells(now, 'magic-missile', ({ slot_level: slot }) => slot === 1);
  const done = take(now, missile);
  assert.equal(lost(now, done, 'ogre'), 15);
  assert.ok(!surge(done.state, me, 'greatest'));
});

test('33–36: Resistance to everything', () => {
  const { resistances } = viewOf(surges(34).state, wild(3)).defenses;
  assert.ok(['force', 'piercing', 'radiant'].every((type) => resistances.includes(type)));
});

test('37–40: a potted plant takes double, and a fatal blow only breaks the pot', () => {
  const { state, me } = surges(38);
  assert.ok(has(state, me, 'incapacitated'));
  const club = (now) => legalOptions(now).find(({ kind, action }) => kind === 'attack' && action.target === me);
  const now = changed(next(state, 'ogre'), (copy) => { copy.characters[me].state.hp.max_bonus ??= 0; copy.characters[me].state.hp.current = 13; });
  const done = take(now, club(now), { dice: [[20, 18], [8, 3], [8, 3]] });
  assert.equal(hp(done.state, me), 13, '20 damage would drop it');
  assert.ok(!has(done.state, me, 'incapacitated'));
  assert.ok(!surge(done.state, me, 'plant'));
});

test('41–44: a teleport as a Bonus Action', () => {
  const { state, me } = surges(42);
  const from = get(state, me).position;
  const done = take(state, legalOptions(state).find(({ id }) => id.includes('surge-teleport')));
  assert.notDeepEqual(get(done.state, me).position, from);
  assert.ok(!legalOptions(duel([`${me} C3`], ['ogre D3'])).some(({ id }) => id.includes('surge-teleport')));
});

test('45–48: Invisible, with friends', () => {
  const friend = hero('fighter', 5);
  const { state, me } = surges(46, [], { left: [`${friend} C4`], answers: { 'Invisible friends': friend } });
  assert.ok(has(state, me, 'invisible') && has(state, friend, 'invisible'));
});

test('53–56: another action', () => {
  const { state, me } = surges(54);
  assert.equal(get(state, me).used.action, false);
  assert.ok(spells(state, 'fire-bolt').length);
});

test('57–60: every random spell works, without Concentration', () => {
  for (let d10 = 1; d10 <= 10; d10++) {
    const { state, me } = surges(58, [[10, d10]], { left: ['guard B2'], right: ['ogre H3'] });
    assert.equal(viewOf(state, me).concentration ?? null, null, `spell ${d10}`);
    const { marks, zones } = state.encounter;
    if (d10 === 3) assert.ok(zones.some(({ spell }) => spell === 'fog-cloud'));
    if (d10 === 4) assert.ok(marks.some(({ modifier }) => modifier?.speeds?.fly === 60));
    if (d10 === 5) assert.ok(zones.some(({ spell }) => spell === 'grease'));
    if (d10 === 6) assert.ok(marks.some(({ modifier }) => modifier?.aloft));
    if (d10 === 7) assert.ok(500 - hp(state, 'ogre') >= 14);
    if (d10 === 2) assert.ok(hp(state, 'ogre') < 500);
    if (d10 === 8) assert.ok(marks.some(({ modifier }) => modifier?.duplicates === 3));
    if (d10 === 10) assert.ok(marks.some(({ modifier }) => modifier?.sees_invisible));
  }
});

test('65–68: death lasts a moment', () => {
  const { state, me } = surges(66);
  assert.ok(surge(state, me, 'reborn'));
  // The third failed Death Saving Throw.
  const dying = changed(next(state, 'ogre'), (copy) => {
    copy.characters[me].state.hp.current = 0;
    copy.characters[me].state.conditions.push('unconscious', 'prone');
    copy.characters[me].state.death_saves = { ...copy.characters[me].state.death_saves, failures: 2 };
  });
  const done = take(dying, 'end-turn', { dice: [[20, 5]] });
  assert.equal(done.state.characters[me].state.dead, false);
  assert.equal(hp(done.state, me), 1);
});

test('69–84: fear, a teleport, a poisoned creature, and blinding light', () => {
  const fear = surges(70);
  assert.ok(has(fear.state, fear.me, 'frightened'));
  const jump = surges(74, [], { answers: { 'Come back': ':' } });
  assert.notDeepEqual(get(jump.state, jump.me).position, get(jump.before, jump.me).position);
  assert.ok(has(surges(78).state, 'ogre', 'poisoned'));
  const { state } = surges(82);
  const later = take(next(state, 'ogre'), 'end-turn').state;
  assert.ok(has(later, 'ogre', 'blinded'));
});

test('85–92: up to three enemies pay', () => {
  const drained = surges(86, [[10, 7]], { hurt: 9, answers: { 'stolen life': 'ogre' } });
  assert.equal(lost(drained.before, drained, 'ogre'), 7);
  assert.equal(-lost(drained.before, drained, drained.me), 7);
  const struck = surges(90, [[10, 7], [10, 6], [10, 5]], { answers: { lightning: 'ogre' } });
  assert.ok(lost(struck.before, struck, 'ogre') >= 19);
});

test('93–96: open to Piercing damage, all of them', () => {
  const { state, me } = surges(94);
  assert.ok(surge(state, me, 'pierced') && surge(state, 'ogre', 'pierced'));
});

test('97–00: energy back', () => {
  const healed = surges(98, [[6, 1], [10, 4], [10, 3]], { hurt: 9 });
  assert.equal(-lost(healed.before, healed, healed.me), 7);
  const slot = surges(98, [[6, 3]]);
  assert.equal(sheet(slot.state, slot.me).play.spell_slots[0].spent, 0, 'the one Mage Armor took');
  const points = surges(98, [[6, 5]], { change: (copy) => { copy.characters[wild(3)].state.uses_spent['sorcerer:sorcery-points'] = 2; } });
  assert.equal(left(points.state, points.me, 'sorcery-points'), 3);
});

test('Bend Luck turns an ally’s miss into a hit', () => {
  const me = wild(6);
  const friend = hero('fighter', 5);
  const state = duel([`${friend} C3`, `${me} C5`], ['ogre D3']);
  const line = legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.target === 'ogre');
  const bonus = viewOf(state, friend).attacks.find(({ name }) => name === line.action.attack).attack_bonus;
  const ac = viewOf(state, 'ogre').armor_class;
  const done = take(state, line, { dice: [[20, ac - bonus - 1]], answers: { 'Bend Luck': 'use' } });
  assert.ok(lost(state, done, 'ogre') > 0);
  assert.equal(left(done.state, me, 'sorcery-points'), 5);
});

test('Controlled Chaos rolls twice, and Tamed Surge chooses', () => {
  const chosen = surges(38, [[100, 34]], { level: 14, answers: { 'Controlled Chaos': 'row:8' } });
  assert.ok(viewOf(chosen.state, chosen.me).defenses.resistances.includes('force'));
  const me = wild(18);
  const state = duel([`${me} C3`], ['ogre D3']);
  const [armor] = spells(state, 'mage-armor', ({ targets }) => targets[0] === me);
  const tamed = take(state, armor, { answers: { 'Tamed Surge': 'row:12' } });
  assert.equal(left(tamed.state, me, 'tamed-surge'), 0);
  assert.ok(!tamed.asked.join().includes('energy back'), 'not the last row');
});
