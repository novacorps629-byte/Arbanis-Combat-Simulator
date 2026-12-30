// The Mirage Walker, Allen's own Ranger subclass, from the outline of 29 December 2026. Every feature
// is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, context, legalOptions, observe, viewOf } from '../../src/rules/fight.js';
import { changed, content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const walker = (level) => hero('ranger', level, { wanted: ['mirage-walker', 'longbow', 'archery'], background: 'criminal', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: `walker-${level}` });
content.characters.set('scorcher', caster('Scorcher', 'wizard', 9, ['fire-bolt', 'fireball', 'hold-person', 'web']));
content.characters.set('freezer', caster('Freezer', 'wizard', 9, ['ice-knife', 'fire-bolt']));
content.maps.set('mirage-wall', { ...content.maps.get('open-field-20x12'), id: 'mirage-wall', walls: [{ from: [0, 7], to: [20, 7], blocks: ['move', 'sight'] }] });

const LEAVE = 'feature:ranger:leave-image';
const STEP = 'feature:ranger:image-step';
const MARK = 'spell:hunters-mark:ogre';
const BOW = 'attack:Longbow:ogre';
const CLUB = (who) => `attack:Greatclub:${who}`;
const TRICK = 'use The Wrong One';
const HARM = 'use No Harm Done';
const LEAVES = 'use Leave an Image';
const HAZE = 'Strike from the Haze';
const HIT = [[20, 15]];
const MISS = [[20, 1]];
const CRIT = [[20, 20]];

const ids = (state) => legalOptions(state.state ?? state).map(({ id }) => id);
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const spot = (name) => ({ x: name.charCodeAt(0) - 65, y: Number(name.slice(1)) - 1 });
const named = ({ x, y }) => `${String.fromCharCode(65 + x)}${y + 1}`;
const where = (state, id) => named(get(state.state ?? state, id).position);
const images = (state) => (state.state ?? state).encounter.zones.filter(({ after }) => after);
const at = (state) => images(state).map(({ point }) => named(point)).sort();
const uses = (state, level) => left(state.state ?? state, walker(level), 'the-wrong-one');

/** An image as the engine leaves it. */
const pattern = structuredClone(images(take(duel([`${walker(3)} C5`], ['ogre J5']), LEAVE))[0]);
/** A fight in which ME has left images at these squares already; the first is "zone-91". */
function mirage(level, leftSide, rightSide, { images: there = [], change = () => {}, ...setup } = {}) {
  const me = walker(level);
  return duel(leftSide.map((x) => x.replace('ME', me)), rightSide, { ...setup, turn: setup.turn ?? me, change: (copy, find) => {
    const friends = copy.encounter.combatants.filter(({ side }) => side === find(me).side).map(({ id }) => id);
    there.forEach((square, i) => copy.encounter.zones.push({ ...structuredClone(pattern), id: `zone-${91 + i}`, by: me, point: spot(square), unaffected: friends, ends: { ...pattern.ends, of: me } }));
    change(copy, find, me);
  } });
}
const spend = (level, count) => (copy, _, me) => { copy.characters[me].state.uses_spent = { ...copy.characters[me].state.uses_spent, 'ranger:the-wrong-one': count }; };

test('its features and spells come at their levels', () => {
  const rules = { afterimage: 3, nobody_there: 7, two_places_at_once: 11, never_there: 15 };
  const spells = { 'disguise-self': 3, 'minor-illusion': 3, 'mirror-image': 5, 'major-image': 9, 'dimension-door': 13, mislead: 17 };
  for (const level of [3, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 20]) {
    const state = duel([`${walker(level)} C3`], ['ogre D3']);
    const now = sheet(state, walker(level));
    for (const [rule, from] of Object.entries(rules)) assert.equal(now.rules.includes(rule), level >= from, `${rule} at ${level}`);
    const text = JSON.stringify(now.spellcasting);
    for (const [spell, from] of Object.entries(spells)) assert.equal(text.includes(`"${spell}"`), level >= from, `${spell} at ${level}`);
    assert.equal(uses(state, level), level >= 11 ? 3 : 2);
  }
});

// --- leaving an image ------------------------------------------------------------------------------

test('an image is left in its own space with a Bonus Action, one at a time', () => {
  const me = walker(3);
  const done = take(duel([`${me} C5`], ['ogre J5']), LEAVE);
  assert.deepEqual(at(done), ['C5']);
  assert.ok(get(done.state, me).used.bonus_action);
  assert.ok(!ids(done).includes(LEAVE));
  assert.equal(legalOptions(duel([`${me} C5`], ['ogre J5'])).find(({ id }) => id === LEAVE).choose, undefined, 'nowhere else before level 7');
  assert.throws(() => take(duel([`${me} C5`], ['ogre J5']), LEAVE, { change: { to: spot('D5') } }));
  assert.deepEqual(at(take(mirage(3, ['ME C5'], ['ogre J5'], { images: ['H5'] }), LEAVE)), ['C5'], 'the first one is gone');
});

test('it comes along with Hunter\'s Mark, cast or moved', () => {
  const me = walker(3);
  const answers = { [LEAVES]: 'image:here' };
  assert.deepEqual(at(take(duel([`${me} C5`], ['ogre J5']), MARK, { answers })), ['C5']);
  assert.deepEqual(at(take(duel([`${me} C5`], ['ogre J5']), MARK)), [], 'only if it wants to');
  const moving = duel([`${me} C5`], ['ogre J5', 'guard J8'], { change: (copy, find) => {
    Object.assign(find('ogre'), { hp: 0, defeated: true });
    copy.characters[me].state.concentration = "Hunter's Mark";
    copy.encounter.marks.push({ kind: 'quarry', label: "Hunter's Mark", by: me, on: 'ogre', ends: null, damage: { dice: '1d6', type: 'force' } });
  } });
  const move = legalOptions(moving).find(({ action, target }) => action.type === 'move_mark' && target === 'guard').id;
  assert.deepEqual(at(take(moving, move, { answers })), ['C5']);
});

test('it lasts a minute, and goes when its ranger is too far off, Incapacitated or down', () => {
  const me = walker(3);
  const next = (count) => {
    const state = mirage(3, ['ME C5'], ['ogre J5'], { images: ['D5'], turn: 'ogre', change: (copy) => { copy.encounter.zones[0].ends.count = count; } });
    return at(take(state, 'end-turn'));
  };
  assert.deepEqual(next(10), ['D5']);
  assert.deepEqual(next(1), []);
  const ends = (square) => at(take(mirage(3, ['ME A5'], ['ogre R9'], { images: [square] }), 'end-turn'));
  assert.deepEqual(ends('M5'), ['M5'], '60 feet');
  assert.deepEqual(ends('N5'), [], '65 feet');
  const low = mirage(3, ['ME I5'], ['ogre J5'], { images: ['A5'], turn: 'ogre', change: (copy) => { copy.characters[me].state.hp.current = 1; } });
  assert.deepEqual(at(take(low, CLUB(me), { dice: HIT })), []);
  const held = mirage(3, ['ME C5'], ['scorcher J5'], { images: ['D5'], turn: 'scorcher' });
  const done = take(held, `spell:hold-person:${me}`, { dice: MISS });
  assert.ok(has(done.state, me, 'paralyzed'));
  assert.deepEqual(at(done), []);
});

test('it is in nobody\'s way', () => {
  const state = mirage(3, ['ME C5'], ['ogre F5'], { images: ['E5'], turn: 'ogre' });
  const move = legalOptions(state).find(({ kind }) => kind === 'move');
  assert.ok(move);
  const done = applyOption(state, { ...move, action: { type: 'move', id: 'ogre', path: [spot('E5')] } });
  assert.equal(where(done, 'ogre'), 'E5');
});

test('an attack roll against AC 10 makes it vanish, and a miss doesn\'t', () => {
  const me = walker(3);
  const state = mirage(3, ['ME C5'], ['ogre F5'], { images: ['E5'], turn: 'ogre' });
  const strike = 'attack:image:zone-91:Greatclub';
  assert.ok(ids(state).includes(strike));
  const [hit, missed] = [[[20, 4]], [[20, 3]]].map((dice) => take(state, strike, { dice }));
  assert.deepEqual(at(hit), [], '4 + 6 = 10');
  assert.deepEqual(at(missed), ['E5'], '3 + 6 = 9');
  assert.equal(hp(hit.state, me), hp(state, me));
  assert.deepEqual(asks(hit, TRICK), [], 'nobody was hit');
  assert.ok(get(hit.state, 'ogre').used.action);
  assert.ok(!ids(mirage(3, ['ME C5'], ['ogre F5'], { images: ['D5'] })).some((id) => id.startsWith('attack:image')), 'not its own');
});

test('an enemy takes it for the ranger until it touches it, studies it or sees the trick', () => {
  const me = walker(3);
  const seen = (state) => observe(state.state ?? state, 'right').images[0];
  const state = mirage(3, ['ME C5'], ['ogre F5'], { images: ['E5'], turn: 'ogre' });
  assert.ok(seen(state).fools);
  const study = legalOptions(state).find(({ action }) => action.type === 'study' && action.zone === 'zone-91');
  assert.ok(study);
  assert.ok(!seen(take(state, study.id, { dice: CRIT })).fools);
  assert.ok(seen(take(state, study.id, { dice: [[20, 1]] })).fools);
  const swapped = take(mirage(3, ['ME C5'], ['ogre J5'], { images: ['E5'] }), STEP);
  assert.ok(!seen(swapped).fools, 'it saw the two change places');
  assert.ok(observe(state, 'left').images[0].own);
});

// --- Step ------------------------------------------------------------------------------------------

test('Step trades places for 15 feet of movement, once a turn, within 30 feet', () => {
  const me = walker(3);
  const before = mirage(3, ['ME C5'], ['ogre J8'], { images: ['H5'] });
  const done = take(before, STEP);
  assert.equal(where(done, me), 'H5');
  assert.deepEqual(at(done), ['C5']);
  assert.equal(get(done.state, me).moved, 15);
  assert.ok(!ids(done).some((id) => id.startsWith(STEP)), 'once a turn');
  assert.ok(!get(done.state, me).used.bonus_action && !get(done.state, me).used.action);
  assert.ok(ids(mirage(3, ['ME C5'], ['ogre J8'], { images: ['I5'] })).some((id) => id.startsWith(STEP)), '30 feet');
  assert.ok(!ids(mirage(3, ['ME C5'], ['ogre J8'], { images: ['J5'] })).some((id) => id.startsWith(STEP)), '35 feet');
  const tired = mirage(3, ['ME C5'], ['ogre J8'], { images: ['H5'], change: (_, find, id) => { find(id).moved = 20; } });
  assert.ok(!ids(tired).some((id) => id.startsWith(STEP)), 'no movement left for it');
});

test('Step goes to an image that it can\'t see, and provokes nobody', () => {
  const me = walker(3);
  const done = take(mirage(3, ['ME C7'], ['ogre D6'], { map: 'mirage-wall', images: ['C9'] }), STEP);
  assert.equal(where(done, me), 'C9');
  assert.deepEqual(done.asked, []);
});

test('with somebody in the image\'s space it stays, spends nothing, and can try again', () => {
  const me = walker(3);
  const before = mirage(3, ['ME C5'], ['ogre H5'], { images: ['H5'] });
  assert.ok(!ids(before).some((id) => id.startsWith(STEP)), 'it sees that there is no room');
  const hidden = mirage(3, ['ME C7'], ['ogre C9'], { map: 'mirage-wall', images: ['C9'] });
  const done = take(hidden, STEP);
  assert.equal(where(done, me), 'C7');
  assert.deepEqual(at(done), ['C9']);
  assert.equal(get(done.state, me).moved, 0);
  assert.ok(ids(done).some((id) => id.startsWith(STEP)));
  assert.equal(only(done.events, 'image').length, 1, 'the log says that it failed');
});

// --- Strike from the Haze --------------------------------------------------------------------------

test('Strike from the Haze is 1d6 of the attack\'s own type, once a turn', () => {
  const me = walker(5);
  const state = mirage(5, ['ME C5'], ['ogre J5'], { images: ['I5'] });
  const first = take(state, BOW, { dice: [...HIT, [8, 4], [6, 5]] });
  const plain = take(mirage(5, ['ME C5'], ['ogre J5']), BOW, { dice: [...HIT, [8, 4]] });
  assert.equal(lost(state, first, 'ogre') - lost(state, plain, 'ogre'), 5);
  assert.ok(only(first.events, 'hp')[0].parts.every(({ type }) => type === 'piercing'));
  const second = take(first.state, BOW, { dice: [...HIT, [8, 4]] });
  assert.equal(lost(first.state, second, 'ogre'), lost(state, plain, 'ogre'), 'once a turn');
  const far = mirage(5, ['ME C5'], ['ogre J5'], { images: ['G5'] });
  assert.equal(lost(far, take(far, BOW, { dice: [...HIT, [8, 4]] }), 'ogre'), lost(state, plain, 'ogre'), 'the image is 10 feet or more away');
  const missed = take(state, BOW, { dice: MISS });
  assert.ok(!get(missed.state, me).features_used.includes(HAZE), 'a miss keeps it');
});

test('and after a Step it goes with a hit on anybody', () => {
  const me = walker(5);
  const stepped = take(mirage(5, ['ME C5'], ['ogre J8'], { images: ['D5'] }), STEP);
  const done = take(stepped.state, BOW, { dice: [...HIT, [8, 4], [6, 5]] });
  assert.ok(get(done.state, me).features_used.includes(HAZE));
});

// --- The Wrong One ---------------------------------------------------------------------------------

test('The Wrong One turns a hit, even a Critical Hit, into a miss', () => {
  const me = walker(3);
  const state = mirage(3, ['ME I5'], ['ogre J5'], { images: ['D5'], turn: 'ogre' });
  for (const dice of [HIT, CRIT]) {
    const done = take(state, CLUB(me), { dice, answers: { [TRICK]: 'zone-91' } });
    assert.equal(lost(state, done, me), 0);
    assert.equal(where(done, me), 'D5');
    assert.deepEqual(at(done), []);
    assert.equal(uses(done, 3), 1);
    assert.ok(get(done.state, me).used.reaction);
    assert.equal(only(done.events, 'attack')[0].hit, false);
    assert.ok(!has(done.state, me, 'invisible'), 'Vanish comes at level 7');
  }
  const kept = take(state, CLUB(me), { dice: HIT });
  assert.ok(lost(state, kept, me) > 0);
  assert.equal(uses(kept, 3), 2);
});

test('it needs a hit, a use, a Reaction and an image within 30 feet', () => {
  const me = walker(3);
  const asked = (setup, dice = HIT) => asks(take(mirage(3, ['ME I5'], ['ogre J5'], { images: ['D5'], turn: 'ogre', ...setup }), CLUB(me), { dice }), TRICK).length;
  assert.equal(asked({}), 1);
  assert.equal(asked({}, MISS), 0);
  assert.equal(asked({ images: ['C5'] }), 1, '30 feet');
  assert.equal(asked({ images: ['B5'] }), 0, '35 feet');
  assert.equal(asked({ images: [] }), 0);
  assert.equal(asked({ change: spend(3, 2) }), 0, 'no use left');
  assert.equal(asked({ change: (_, find, id) => { find(id).used.reaction = true; } }), 0);
});

test('with somebody hidden from it in the way the hit stands, and only the Reaction is spent', () => {
  const me = walker(3);
  const state = mirage(3, ['ME C7'], ['ogre D6', 'guard C9'], { map: 'mirage-wall', images: ['C9'], turn: 'ogre' });
  const done = take(state, CLUB(me), { dice: HIT, answers: { [TRICK]: 'zone-91' } });
  assert.equal(asks(done, TRICK).length, 1);
  assert.ok(lost(state, done, me) > 0);
  assert.equal(where(done, me), 'C7');
  assert.equal(uses(done, 3), 2);
  assert.ok(get(done.state, me).used.reaction);
  assert.deepEqual(at(done), ['C9']);
});

// --- level 7 ---------------------------------------------------------------------------------------

test('Farther Images: from level 7 it can stand in any free space within 30 feet that the ranger sees', () => {
  const me = walker(7);
  const state = duel([`${me} C5`], ['ogre J5']);
  const { squares } = legalOptions(state).find(({ id }) => id === LEAVE).choose.to;
  assert.ok(squares.includes('I5') && !squares.includes('J5'));
  assert.deepEqual(at(take(state, LEAVE, { change: { to: spot('I5') } })), ['I5']);
  assert.throws(() => take(state, LEAVE, { change: { to: spot('J6') } }), 'too far');
  assert.deepEqual(at(take(state, MARK, { answers: { [LEAVES]: 'image:8,4' } })), ['I5']);
  const walled = duel([`${me} C7`], ['ogre J5'], { map: 'mirage-wall' });
  assert.ok(!legalOptions(walled).find(({ id }) => id === LEAVE).choose.to.squares.includes('C9'), 'out of sight');
});

test('Step is free from level 7, and it and The Wrong One work within 60 feet', () => {
  const me = walker(7);
  const before = mirage(7, ['ME A5'], ['ogre R9'], { images: ['M5'], change: (_, find, id) => { find(id).moved = 30; } });
  const done = take(before, STEP);
  assert.equal(where(done, me), 'M5');
  assert.equal(get(done.state, me).moved, 30);
  assert.ok(!ids(mirage(7, ['ME A5'], ['ogre R9'], { images: ['N5'] })).some((id) => id.startsWith(STEP)));
  const hit = take(mirage(7, ['ME M5'], ['ogre N5'], { images: ['A5'], turn: 'ogre' }), CLUB(me), { dice: HIT, answers: { [TRICK]: 'zone-91' } });
  assert.equal(where(hit, me), 'A5');
});

test('Vanish: Invisible after The Wrong One, until the end of its next turn or its next attack', () => {
  const me = walker(7);
  const state = mirage(7, ['ME I5'], ['ogre J5'], { images: ['D5'], turn: 'ogre' });
  const gone = take(state, CLUB(me), { dice: HIT, answers: { [TRICK]: 'zone-91' } });
  assert.ok(has(gone.state, me, 'invisible'));
  const mine = take(gone.state, 'end-turn');
  assert.ok(has(mine.state, me, 'invisible'));
  assert.ok(!has(take(mine.state, 'end-turn').state, me, 'invisible'));
  assert.ok(!has(take(mine.state, BOW, { dice: MISS }).state, me, 'invisible'));
});

// --- level 11 --------------------------------------------------------------------------------------

test('two images at level 11, and a third takes the place of the one it chooses', () => {
  const me = walker(11);
  const one = take(mirage(11, ['ME C5'], ['ogre J5'], { images: ['H5'] }), LEAVE);
  assert.deepEqual(at(one), ['C5', 'H5']);
  const state = mirage(11, ['ME C5'], ['ogre J5'], { images: ['H5', 'E5'] });
  assert.deepEqual(at(take(state, LEAVE, { answers: { 'use Which image vanishes': 'zone-91' } })), ['C5', 'E5']);
  assert.deepEqual(at(take(state, LEAVE, { answers: { 'use Which image vanishes': 'zone-92' } })), ['C5', 'H5']);
  assert.equal(ids(state).filter((id) => id.startsWith(STEP)).length, 2, 'it chooses which one to trade places with');
  const attacked = mirage(11, ['ME I5'], ['ogre J5'], { images: ['H9', 'E5'], turn: 'ogre' });
  const done = take(attacked, CLUB(me), { dice: HIT, answers: { [TRICK]: 'zone-92' } });
  assert.equal(where(done, me), 'E5');
  assert.deepEqual(at(done), ['H9'], 'the other one stays');
});

test('A Blow from Elsewhere is one more attack, from where an image stands, and the image goes', () => {
  const me = walker(11);
  const state = mirage(11, ['ME C5'], ['ogre J5'], { images: ['I5', 'H8'] });
  const BLOW = 'attack:from-image:zone-91:Scimitar';
  assert.ok(ids(state).some((id) => id.startsWith(BLOW)), 'in reach of the image, not of the ranger');
  assert.ok(!ids(state).some((id) => id.startsWith('attack:from-image:zone-92:Scimitar:ogre')));
  let done = take(state, BOW, { dice: MISS });
  done = take(done.state, BOW, { dice: MISS });
  assert.ok(!ids(done).some((id) => id === BOW), 'its own two attacks are used');
  for (const dice of [HIT, MISS]) {
    const blow = take(done.state, BLOW, { dice });
    assert.deepEqual(at(blow), ['H8'], 'hit or miss');
    assert.equal(where(blow, me), 'C5');
    assert.equal(lost(done.state, blow, 'ogre') > 0, dice === HIT);
    assert.ok(!ids(blow).some((id) => id.startsWith('attack:from-image')), 'one in each Attack action');
  }
});

test('the Blow goes without the ability modifier, unless that is negative', () => {
  const me = walker(11);
  const BLOW = 'attack:from-image:zone-91:Scimitar';
  const state = mirage(11, ['ME C5'], ['ogre J5'], { images: ['I5'] });
  const beside = mirage(11, ['ME I5'], ['ogre J5'], { images: ['H9'] });
  const { dex } = viewOf(state, me).modifiers;
  assert.ok(dex > 0);
  // The image beside the ogre adds Strike from the Haze, here a 1.
  const blow = take(state, BLOW, { dice: [...HIT, [6, 4], [6, 1]] });
  assert.equal(lost(state, blow, 'ogre'), 4 + 1);
  assert.equal(lost(beside, take(beside, 'attack:Scimitar:ogre', { dice: [...HIT, [6, 4]] }), 'ogre'), 4 + dex);
  const longbow = mirage(11, ['ME C5'], ['ogre J5'], { images: ['C9'] });
  assert.equal(lost(longbow, take(longbow, 'attack:from-image:zone-91:Longbow', { dice: [...HIT, [8, 4]] }), 'ogre'), 4);
  const weak = hero('ranger', 11, { wanted: ['mirage-walker', 'wis', 'con'], background: 'sage', bonus: { con: 2, wis: 1 }, scores: { dex: 8, wis: 15, con: 14, str: 10, int: 12, cha: 13 }, name: 'walker-weak' });
  const clumsy = duel([`${weak} C5`], ['ogre J5'], { change: (copy) => {
    copy.encounter.zones.push({ ...structuredClone(pattern), id: 'zone-91', by: weak, point: spot('C9'), unaffected: [weak], ends: { ...pattern.ends, of: weak } });
  } });
  assert.equal(viewOf(clumsy, weak).modifiers.dex, -1);
  // Too heavy a bow for them, so with Disadvantage.
  assert.equal(lost(clumsy, take(clumsy, 'attack:from-image:zone-91:Longbow', { dice: [...HIT, ...HIT, [8, 4]] }), 'ogre'), 4 - 1);
});

test('the Blow needs the Attack action, an image within 60 feet and a target it sees itself', () => {
  const can = (state) => ids(state).some((id) => id.startsWith('attack:from-image'));
  assert.ok(can(mirage(11, ['ME A5'], ['ogre N6'], { images: ['M5'] })));
  assert.ok(!can(mirage(11, ['ME A5'], ['ogre N6'], { images: ['N5'] })), '65 feet');
  assert.ok(!can(mirage(7, ['ME C5'], ['ogre J5'], { images: ['I5'] })), 'not at level 7');
  assert.ok(!can(mirage(11, ['ME C5'], ['ogre J5'], { images: ['I5'], change: (_, find, id) => { find(id).used.action = true; } })), 'the action went to something else');
  const walled = mirage(11, ['ME C7'], ['ogre C9'], { map: 'mirage-wall', images: ['C10'] });
  assert.ok(!can(walled), 'a wall is between them');
  const { encounter } = walled;
  assert.throws(() => engine.applyEncounterAction(encounter, { type: 'attack', id: walker(11), attack: 'Longbow', target: 'ogre', from_image: 'zone-91' }, context(walled)), /can't see/);
});

// --- level 15 --------------------------------------------------------------------------------------

const burns = (setup, answers = { [HARM]: 'zone-91' }) => {
  const state = mirage(15, ['ME J5'], ['scorcher A5'], { images: ['E11'], turn: 'scorcher', ...setup });
  return { state, done: take(state, 'spell:fireball', { dice: MISS, answers, change: { area: { point: { x: 10, y: 4 } } } }) };
};

test('No Harm Done: a failed save against an area does nothing, if the image is outside it', () => {
  const me = walker(15);
  const { state, done } = burns();
  assert.equal(asks(done, HARM).length, 1);
  assert.equal(lost(state, done, me), 0);
  assert.equal(where(done, me), 'E11');
  assert.equal(uses(done, 15), 2);
  assert.deepEqual(at(done), []);
  assert.ok(lost(...(({ state: a, done: b }) => [a, b, me])(burns({}, {}))) > 0, 'only if it wants to');
  const inside = burns({ images: ['L5'] });
  assert.deepEqual(asks(inside.done, HARM), []);
  assert.ok(lost(inside.state, inside.done, me) > 0);
});

test('it works on a spell with one target, and not for a save that comes later', () => {
  const me = walker(15);
  const state = mirage(15, ['ME J5'], ['scorcher D5'], { images: ['E11'], turn: 'scorcher' });
  const spared = take(state, `spell:hold-person:${me}`, { dice: MISS, answers: { [HARM]: 'zone-91' } });
  assert.ok(!has(spared.state, me, 'paralyzed'));
  assert.equal(where(spared, me), 'E11');
  const young = mirage(11, [`${walker(11)} J5`], ['scorcher D5'], { images: ['E11'], turn: 'scorcher' });
  assert.deepEqual(asks(take(young, `spell:hold-person:${walker(11)}`, { dice: MISS }), HARM), [], 'not at level 11');
});

test('when a hit forces the save, the hit still deals its damage', () => {
  const me = walker(15);
  const state = mirage(15, ['ME I5'], ['ghoul J5'], { images: ['D5'], turn: 'ghoul' });
  const done = take(state, `attack:Claw:${me}`, { dice: [[20, 19], [4, 2], [4, 2], [20, 1]], answers: { [HARM]: 'zone-91' } });
  assert.equal(asks(done, HARM).length, 1);
  assert.ok(lost(state, done, me) > 0);
  assert.ok(!has(done.state, me, 'paralyzed'));
  assert.equal(where(done, me), 'D5');
});

test('an area that stays counts only the first time it reaches the ranger', () => {
  const me = walker(15);
  const web = (reached) => {
    const cast = take(mirage(15, ['ME J5'], ['scorcher A5'], { images: ['E11'], turn: 'scorcher' }), 'spell:web', { change: { area: { point: { x: 9, y: 4 } } } });
    return changed(cast.state, (_, find) => { if (reached) find(me).mirage = { seen: [], reached: [reached] }; });
  };
  const first = take(web(), 'end-turn', { dice: [[20, 1]], answers: { [HARM]: 'zone-91' } });
  assert.equal(asks(first, HARM).length, 1);
  assert.ok(!has(first.state, me, 'restrained'));
  const later = take(web('scorcher:Web'), 'end-turn', { dice: [[20, 1]] });
  assert.deepEqual(asks(later, HARM), []);
  assert.ok(has(later.state, me, 'restrained'));
});

test('saves to keep Concentration are none of its business', () => {
  const me = walker(15);
  const state = mirage(15, ['ME I5'], ['ogre J5'], { images: ['D5'], turn: 'ogre', change: (copy) => { copy.characters[me].state.concentration = "Hunter's Mark"; } });
  const done = take(state, CLUB(me), { dice: HIT });
  assert.ok(lost(state, done, me) > 0);
  assert.equal(asks(done, TRICK).length, 1);
  assert.deepEqual(asks(done, HARM), []);
});

test('One More Trick: with no uses left, Initiative gives one back', () => {
  for (const [level, spent, after] of [[15, 3, 1], [15, 2, 1], [15, 0, 3], [11, 3, 0]]) {
    const state = mirage(level, ['ME C5'], ['ogre J5'], { change: spend(level, spent) });
    const { states } = engine.applyEncounterAction(state.encounter, { type: 'roll_initiative', ids: [walker(level)] }, context(state));
    const me = walker(level);
    const now = { ...state, characters: { ...state.characters, [me]: { ...state.characters[me], state: states[me] ?? state.characters[me].state } } };
    assert.equal(uses(now, level), after, `level ${level}, ${spent} spent`);
  }
});

test('No Harm Done: also for the burst of an Ice Knife, whose hit still hurts', () => {
  const me = walker(15);
  const knife = (images, answers, dice = [[20, 19], [10, 4], [20, 1]]) => {
    const state = mirage(15, ['ME J5'], ['freezer D5'], { images, turn: 'freezer' });
    return { state, done: take(state, `spell:ice-knife:${me}`, { dice, answers }) };
  };
  const { state, done } = knife(['E11'], { [HARM]: 'zone-91' });
  assert.equal(asks(done, HARM).length, 1);
  assert.equal(where(done, me), 'E11');
  assert.equal(lost(state, done, me), 4, 'only the 1d10 of the hit');
  const missed = knife(['E11'], { [HARM]: 'zone-91' }, [[20, 1], [20, 1]]);
  assert.equal(lost(missed.state, missed.done, me), 0, 'it bursts after a miss as well');
  assert.deepEqual(asks(knife(['K5'], {}).done, HARM), [], 'not with the image in the burst');
});

test('and for what a monster does when it dies', () => {
  const me = walker(15);
  const dies = (image) => {
    const state = mirage(15, ['ME D5'], ['balor H5', 'ogre S11'], { images: [image], change: (_, find) => { find('balor').hp = 1; } });
    return { state, done: take(state, 'attack:Longbow:balor', { dice: [[20, 19], [8, 4], [20, 1]], answers: { [HARM]: 'zone-91' } }) };
  };
  const { state, done } = dies('A5');
  assert.equal(asks(done, HARM).length, 1);
  assert.equal(lost(state, done, me), 0);
  assert.equal(where(done, me), 'A5');
  const inside = dies('D9');
  assert.deepEqual(asks(inside.done, HARM), [], 'not with the image in the burst');
  assert.ok(lost(inside.state, inside.done, me) > 0);
});

test('an image is as big as its ranger, whoever looks at it', () => {
  const knows = (square) => {
    const { state } = { state: mirage(3, ['ME B8'], ['adult-red-dragon P5'], { images: [square], turn: 'adult-red-dragon', change: () => {} }) };
    return engine.knowsImage(state.encounter, context(state), get(state, 'adult-red-dragon'), images(state)[0]);
  };
  assert.equal(knows('D5'), true, '60 feet');
  assert.equal(knows('C5'), false, '65 feet');
});

test('No Harm Done: also for a verse of the First Song, and for the Fox\'s Mask', () => {
  const me = walker(15);
  const singer = hero('druid', 14, { wanted: ['circle-of-the-first-song'], name: 'mirage-singer' });
  const sung = mirage(15, ['ME F5'], [`${singer} N5`], { images: ['A9'], turn: singer });
  const roots = { who: singer, kind: 'feature', id: 'by-hand', label: 'by hand', action: { type: 'feature', id: singer, feature: 'druid:the-first-song', verse: 'roots', target: me, area: { point: { x: 6, y: 5 } } } };
  const dice = [[20, 1]];
  const hurt = take(sung, roots, { dice });
  assert.equal(asks(hurt, HARM).length, 1);
  assert.ok(lost(sung, hurt, me) > 0);
  const spared = take(sung, roots, { dice, answers: { [HARM]: 'zone-91' } });
  assert.equal(lost(sung, spared, me), 0);
  assert.equal(where(spared, me), 'A9');

  const fox = hero('cleric', 15, { wanted: ['wild-night-domain'], name: 'mirage-fox' });
  const masked = mirage(15, ['ME C5'], [`${fox} D5`], { images: ['A9'], change: (copy) => { copy.characters[fox].state.active = ['cleric:the-foxs-mask']; } });
  const strike = `attack:Scimitar:${fox}`;
  const answers = { "use The Fox's Mask (": 'use', "use The Fox's Mask: Backfire": 'ground' };
  assert.ok(lost(masked, take(masked, strike, { dice: [[20, 1], [20, 1]], answers }), me) > 0, 'into the ground');
  assert.equal(lost(masked, take(masked, strike, { dice: [[20, 1], [20, 1]], answers: { ...answers, [HARM]: 'zone-91' } }), me), 0);
});

test('No Harm Done: also for the Wyrmguard\'s hook, which has read it all the same', () => {
  const me = walker(15);
  const guard = hero('fighter', 5, { wanted: ['wyrmguard', 'greatsword', 'defense', 'nature'], background: 'soldier', bonus: { str: 2, con: 1 }, name: 'mirage-guard' });
  const state = mirage(15, ['ME F5'], [`${guard} J5`], { images: ['A9'], turn: guard });
  const throws = `feature:fighter:throw-hook:${me}`;
  const hurt = take(state, throws, { dice: MISS });
  assert.equal(asks(hurt, HARM).length, 1);
  assert.ok(lost(state, hurt, me) > 0);
  assert.ok(has(hurt.state, me, 'hooked'));
  const spared = take(state, throws, { dice: MISS, answers: { [HARM]: 'zone-91' } });
  assert.equal(lost(state, spared, me), 0);
  assert.ok(!has(spared.state, me, 'hooked'));
  assert.equal(where(spared, me), 'A9');
  assert.deepEqual(spared.state.encounter.marks.filter(({ kind }) => kind === 'read').map(({ on }) => on), [me]);
});
