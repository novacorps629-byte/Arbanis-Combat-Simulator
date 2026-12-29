// The Lampbearer, Allen's own Ranger subclass, from the outline of 29 December 2026. Every feature is
// tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { changed, content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const bearer = (level) => hero('ranger', level, { wanted: ['lampbearer', 'longbow', 'archery'], background: 'criminal', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: `bearer-${level}` });
const friend = hero('fighter', 5, { name: 'friend', wanted: ['defense', 'champion'] });
content.characters.set('burner', caster('Burner', 'wizard', 9, ['fire-bolt', 'fireball', 'greater-invisibility']));

content.characters.set('slayer', caster('Slayer', 'wizard', 17, ['power-word-kill']));
content.maps.set('lamp-wall', { ...content.maps.get('open-field-20x12'), id: 'lamp-wall', walls: [{ from: [0, 7], to: [20, 7], blocks: ['move', 'sight'] }] });
content.maps.set('lamp-night', { ...content.maps.get('open-field-20x12'), id: 'lamp-night', light: 'dark' });

const KINDLE = 'feature:ranger:kindle-lamp';
const BOW = 'attack:Longbow:ogre';
const CLUB = (who) => `attack:Greatclub:${who}`;
const SHOWS = 'use It Shows Them Up';
const GROUND = 'use Safe Ground';
const CALL = 'use The Call';
const SECOND = 'use Light One from Another';
const DARK = 'use The Lamp Goes Dark';
const HIT = [[20, 15]];
const FAR = 'open-field-20x12';

const ids = (state) => legalOptions(state.state ?? state).map(({ id }) => id);
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const spot = (name) => ({ x: name.charCodeAt(0) - 65, y: Number(name.slice(1)) - 1 });
const where = (state, id) => { const { x, y } = get(state.state ?? state, id).position; return `${String.fromCharCode(65 + x)}${y + 1}`; };
const lamps = (state, level) => ((state.state ?? state).encounter.lamps ?? []).filter(({ by }) => by === bearer(level));
const lampOf = (state, level) => lamps(state, level).find(({ second }) => !second);
const flameOf = (state, level) => lamps(state, level).find(({ second }) => second);
const isLit = (state, level) => Boolean(lampOf(state, level)?.kindled);
const setAt = (state, wanted, at, how = {}) => take(state, wanted, { ...how, change: { to: spot(at) } });

/** A fight in which ME's lamp is kindled already: carried, or set `at` a square; and with a `flame`. */
function lit(level, leftSide, rightSide, { at, flame, left: turns = 10, rested = [], called = false, change = () => {}, ...setup } = {}) {
  const me = bearer(level);
  return duel(leftSide.map((x) => x.replace('ME', me)), rightSide, { ...setup, turn: setup.turn ?? me, change: (copy, find) => {
    copy.encounter.lamps = [
      { id: `${me}:lamp`, by: me, bearer: me, second: false, at: at ? spot(at) : null, shut: false, kindled: { left: turns, rested, called } },
      ...(flame ? [{ id: `${me}:flame`, by: me, bearer: flame.bearer, second: true, at: flame.at ? spot(flame.at) : null, shut: false, kindled: null }] : []),
    ];
    change(copy, find, me);
  } });
}
const hurt = (who, now) => (copy) => { copy.characters[who].state.hp.current = now; };
const dice = (state, who) => sheet(state.state ?? state, who).play.hit_dice.reduce((sum, x) => sum + x.total - x.spent, 0);
const both = (...changes) => (...args) => { for (const change of changes) change(...args); };

test('its features and spells come at their levels', () => {
  const at = { kept_lamp: 3, come_to_the_light: 7, light_one_from_another: 11, lamp_goes_dark: 15 };
  const spells = { 'faerie-fire': 3, 'warding-bond': 5, 'beacon-of-hope': 9, 'guardian-of-faith': 13, 'mass-cure-wounds': 17 };
  for (const level of [3, 4, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 20]) {
    const state = duel([`${bearer(level)} C3`], ['ogre D3']);
    const now = sheet(state, bearer(level));
    for (const [rule, from] of Object.entries(at)) assert.equal(now.rules.includes(rule), level >= from, `${rule} at ${level}`);
    const text = JSON.stringify(now.spellcasting);
    for (const [spell, from] of Object.entries(spells)) assert.equal(text.includes(`"${spell}"`), level >= from, `${spell} at ${level}`);
  }
});

// --- Kindling --------------------------------------------------------------------------------------

test('Kindling is a Bonus Action, as often as Wisdom allows and then for a spell slot', () => {
  const me = bearer(3);
  const before = duel([`${me} C5`], ['ogre J5']);
  const most = viewOf(before, me).modifiers.wis;
  assert.equal(left(before, me, 'kindling'), most);
  const done = take(before, KINDLE);
  assert.ok(isLit(done, 3));
  assert.equal(left(done.state, me, 'kindling'), most - 1);
  assert.ok(get(done.state, me).used.bonus_action);
  assert.ok(!ids(done).includes(KINDLE), 'no second Bonus Action');
  const spent = (slots) => duel([`${me} C5`], ['ogre J5'], { change: (copy) => {
    const { state } = copy.characters[me];
    state.uses_spent = { ...state.uses_spent, 'ranger:kindling': most };
    if (slots) state.spell_slots_spent = [3];
  } });
  const slots = (state) => sheet(state, me).play.spell_slots.find(({ level }) => level === 1);
  const paid = take(spent(false), KINDLE);
  assert.ok(isLit(paid, 3));
  assert.equal(slots(paid.state).spent, 1);
  assert.ok(!ids(spent(true)).includes(KINDLE), 'nothing left to pay with');
});

test('it comes along with the Bonus Action of Hunter\'s Mark, cast or moved, and still costs a use', () => {
  const me = bearer(3);
  const answers = { 'use Kindling': 'use:yes' };
  for (const way of ['spell:hunters-mark:ogre', 'feature:ranger:hunters-mark:ogre']) {
    const before = duel([`${me} C5`], ['ogre J5']);
    const done = take(before, way, { answers });
    assert.ok(isLit(done, 3), way);
    assert.equal(left(done.state, me, 'kindling'), left(before, me, 'kindling') - 1);
    assert.ok(!isLit(take(before, way), 3), 'only if it wants to');
  }
  const moving = duel([`${me} C5`], ['ogre J5', 'guard J8'], { change: (copy, find) => {
    find('ogre').hp = 0;
    find('ogre').defeated = true;
    copy.characters[me].state.concentration = "Hunter's Mark";
    copy.encounter.marks.push({ kind: 'quarry', label: "Hunter's Mark", by: me, on: 'ogre', ends: null, damage: { dice: '1d6', type: 'force' } });
  } });
  const moved = take(moving, legalOptions(moving).find(({ action, target }) => action.type === 'move_mark' && target === 'guard').id, { answers });
  assert.ok(isLit(moved, 3));
});

test('it lasts a minute, needs no Concentration, and a new kindling is a new one', () => {
  const me = bearer(3);
  const next = (turns) => take(lit(3, ['ME C5'], ['ogre J5'], { turn: 'ogre', left: turns }), 'end-turn');
  assert.equal(lampOf(next(10), 3).kindled.left, 9);
  assert.ok(!isLit(next(1), 3));
  assert.equal(viewOf(take(duel([`${me} C5`], ['ogre J5']), KINDLE).state, me).concentration ?? null, null);
  const again = take(lit(3, ['ME C5'], ['ogre J5'], { rested: [me], left: 3 }), KINDLE);
  assert.deepEqual(lampOf(again, 3).kindled, { left: 10, rested: [], called: false });
});

test('the light is a 20-foot Emanation with its bearer in it, and walls keep it out', () => {
  const lights = (state) => {
    const [lamp] = engine.lampsOf(state.encounter, context(state));
    return engine.lampSquares(state.encounter, context(state), lamp);
  };
  const carried = lights(lit(3, ['ME F5'], ['ogre J5']));
  for (const [square, inside] of [['F5', true], ['J5', true], ['K5', false], ['B5', true], ['A5', false]])
    assert.equal(carried.has(`${spot(square).x},${spot(square).y}`), inside, square);
  const set = lights(lit(3, ['ME F5'], ['ogre J5'], { at: 'G5' }));
  assert.ok(set.has('10,4') && !set.has('1,4') && set.has('6,4'));
});

// --- carrying and setting --------------------------------------------------------------------------

test('it is set or picked up once a turn, within 5 feet, for nothing', () => {
  const me = bearer(3);
  const before = lit(3, ['ME C5'], ['ogre J5']);
  const option = legalOptions(before).find(({ id }) => id === `lamp:set:${me}:lamp`);
  assert.equal(option.cost, 'none');
  assert.equal(option.choose.to.squares.length, 9);
  const done = setAt(before, `lamp:set:${me}:lamp`, 'D6');
  assert.deepEqual(lampOf(done, 3).at, spot('D6'));
  assert.ok(!ids(done).some((id) => id.startsWith('lamp:')), 'once a turn, set or taken');
  assert.throws(() => setAt(before, `lamp:set:${me}:lamp`, 'E5'));
  const back = take(lit(3, ['ME C5'], ['ogre J5'], { at: 'D6' }), `lamp:take:${me}:lamp`);
  assert.equal(lampOf(back, 3).at, null);
  assert.ok(!ids(lit(3, ['ME C5'], ['ogre J5'], { at: 'E6' })).some((id) => id.startsWith('lamp:')), '10 feet away');
  // The space can be occupied.
  assert.deepEqual(lampOf(setAt(lit(3, ['ME C5'], ['ogre D5']), `lamp:set:${me}:lamp`, 'D5'), 3).at, spot('D5'));
});

test('A Good Throw, from level 7: 30 feet both ways, and not through a wall', () => {
  const me = bearer(7);
  const set = `lamp:set:${me}:lamp`;
  const before = lit(7, ['ME C5'], ['ogre N5'], { map: FAR });
  assert.deepEqual(lampOf(setAt(before, set, 'I5'), 7).at, spot('I5'));
  assert.throws(() => setAt(before, set, 'J5'));
  const taken = (at) => ids(lit(7, ['ME C5'], ['ogre N5'], { at, map: FAR })).includes(`lamp:take:${me}:lamp`);
  const walled = lit(7, ['ME C5'], ['ogre N5'], { map: 'lamp-wall' });
  assert.throws(() => setAt(walled, set, 'C9'));
  assert.deepEqual(lampOf(setAt(walled, set, 'C7'), 7).at, spot('C7'));
  assert.ok(!ids(lit(7, ['ME C5'], ['ogre N5'], { at: 'C9', map: 'lamp-wall' })).includes(`lamp:take:${me}:lamp`));
  assert.ok(taken('I5'));
  assert.ok(!taken('J5'));
});

test('when its bearer is Incapacitated it drops into that space, still kindled', () => {
  const me = bearer(3);
  const before = lit(3, ['ME C5'], ['ogre D5'], { turn: 'ogre', change: hurt(me, 1) });
  const done = take(before, CLUB(me), { dice: [[20, 19], [8, 1], [8, 1]] });
  assert.equal(hp(done.state, me), 0);
  assert.ok(isLit(done, 3));
  assert.deepEqual(lampOf(done, 3).at, spot('C5'));
  assert.equal(only(done.events, 'lamp').at(-1).does, 'drops');
});

test('it goes out when its bearer dies, or ends a turn more than 120 feet from it', () => {
  const me = bearer(3);
  const { max_hp: most } = viewOf(duel([`${me} C5`], ['ogre D5']), me);
  assert.ok(most > 0);
  const dies = take(lit(3, ['ME C5'], ['ogre D5'], { turn: 'ogre', change: (copy) => Object.assign(copy.characters[me].state, { hp: { ...copy.characters[me].state.hp, current: 0 }, death_saves: { successes: 0, failures: 2 } }) }), 'end-turn', { dice: [[20, 2]] });
  assert.ok(dies.state.characters[me].state.dead);
  assert.ok(!isLit(dies, 3));
  // The field is 100 feet long, so the distance here is height.
  const up = (altitude) => take(lit(3, ['ME T5'], ['ogre K9'], { at: 'A5', map: FAR, change: (copy, find, who) => { find(who).altitude = altitude; } }), 'end-turn');
  assert.ok(isLit(up(0), 3), '95 feet');
  assert.ok(!isLit(up(125), 3), '125 feet');
});

test('an open lamp sheds light on a dark map until it is shuttered, and not while kindled', () => {
  const me = bearer(3);
  const at = (state) => state.map.lights?.length ?? 0;
  const before = duel([`${me} C5`], ['ogre N5'], { map: 'lamp-night' });
  const shut = take(before, `lamp:shutter:${me}:lamp`);
  assert.equal(at(shut.state), at(before) - 1);
  assert.equal(at(take(shut.state, `lamp:open:${me}:lamp`).state), at(before));
  const kindled = take(shut.state, KINDLE);
  assert.equal(at(kindled.state), at(before), 'kindling opens it');
  assert.ok(!ids(kindled).some((id) => id.startsWith('lamp:shutter')));
});

// --- It Shows Them Up ------------------------------------------------------------------------------

test('It Shows Them Up: 1d6 Radiant once a turn, on a creature in the light', () => {
  const answers = { [SHOWS]: 'use:yes' };
  const me = bearer(5);
  const before = lit(5, ['ME C5'], ['ogre F5']);
  const done = take(before, BOW, { dice: HIT, answers });
  const [damage] = only(done.events, 'damage');
  assert.equal(damage.parts.at(-1).type, 'radiant');
  assert.equal(damage.parts.at(-1).formula, '1d6');
  assert.deepEqual(done.state.encounter.marks.filter(({ label }) => label === 'It Shows Them Up').map(({ kind }) => kind), ['revealed', 'no_opportunity_attacks']);
  assert.equal(asks(take(done.state, BOW, { dice: HIT, answers }), SHOWS).length, 0, 'once a turn');
  assert.equal(asks(take(before, BOW, { dice: [[20, 1]], answers }), SHOWS).length, 0, 'not on a miss');
  assert.equal(asks(take(lit(5, ['ME C5'], ['ogre K5']), BOW, { dice: HIT, answers }), SHOWS).length, 0, 'not outside the light');
  assert.equal(asks(take(duel([`${me} C5`], ['ogre F5']), BOW, { dice: HIT, answers }), SHOWS).length, 0, 'not without a kindling');
  // The set lamp's light counts, and not the space around its bearer.
  assert.equal(asks(take(lit(5, ['ME C5'], ['ogre K5'], { at: 'I5' }), BOW, { dice: HIT, answers }), SHOWS).length, 1);
  const theirs = lit(5, ['ME C5', `${friend} E5`], ['ogre F5'], { turn: friend });
  assert.equal(asks(take(theirs, ids(theirs).find((id) => /^attack:.*:ogre$/.test(id)), { dice: HIT, answers }), SHOWS).length, 0, 'not for an ally');
});

test('the light clings: no Opportunity Attacks and nothing from Invisible, until the next turn or the end', () => {
  const me = bearer(5);
  const answers = { [SHOWS]: 'use:yes' };
  const fight = (options = {}) => lit(5, ['ME C5'], ['ogre D5'], options);
  const before = fight({ change: (copy, find) => { find('ogre').conditions = ['invisible']; } });
  assert.ok(!engine.canSee(before.encounter, context(before), get(before, me), get(before, 'ogre')));
  const strikes = (state) => take(state, 'move:', {}).asked.length;
  const option = ids(before).find((id) => /^attack:.*:ogre$/.test(id));
  const seen = take(before, option, { dice: [[20, 19], [20, 19]], answers });
  assert.ok(engine.canSee(seen.state.encounter, context(seen.state), get(seen.state, me), get(seen.state, 'ogre')));
  assert.equal(strikes(seen.state), 0);
  const marks = (state) => state.encounter.marks.filter(({ label }) => label === 'It Shows Them Up').length;
  const mine = take(fight(), option, { dice: HIT, answers }).state;
  const theirs = take(mine, 'end-turn').state;
  assert.equal(marks(theirs), 2, 'on the ogre\'s turn');
  assert.equal(marks(take(theirs, 'end-turn').state), 0, 'gone at the start of the next turn');
  // It ends with the kindling as well.
  const anew = take(mine, KINDLE);
  assert.equal(marks(anew.state), 0);
  // The light isn't said to make the creature shed any.
  assert.deepEqual(mine.map.glows ?? [], before.map.glows ?? []);
});

// --- Safe Ground -----------------------------------------------------------------------------------

test('Safe Ground: a Hit Point Die at the start of a turn in the light of the set lamp', () => {
  const answers = { [GROUND]: 'use:dice-1' };
  const start = (options, at = 'E5') => {
    const before = lit(3, ['ME C5', `${friend} ${at}`], ['ogre N5'], { at: 'D5', ...options, change: both(hurt(friend, 5), options?.change ?? (() => {})) });
    return { before, done: take(before, 'end-turn', { answers, dice: [[10, 6]] }) };
  };
  const { before, done } = start();
  const con = viewOf(before, friend).modifiers.con;
  assert.equal(hp(done.state, friend), 5 + 6 + con);
  assert.equal(dice(done, friend), dice(before, friend) - 1);
  assert.deepEqual(lampOf(done, 3).kindled.rested, [friend]);
  assert.equal(asks(start({ rested: [friend] }).done, GROUND).length, 0, 'once in a kindling');
  assert.equal(asks(start({ at: undefined }).done, GROUND).length, 0, 'not while it is carried');
  assert.equal(asks(start({}, 'I5').done, GROUND).length, 0, '25 feet from the lamp');
  assert.equal(asks(start({}, 'H5').done, GROUND).length, 1, '20 feet from the lamp');
  assert.equal(asks(start({ change: hurt(friend, null) }).done, GROUND).length, 0, 'nothing to heal');
  assert.equal(asks(start({ change: hurt(friend, 0) }).done, GROUND).length, 0, 'not at 0 Hit Points');
  assert.equal(asks(start({ change: (copy) => { copy.characters[friend].state.hit_dice_spent = { 10: 5 }; } }).done, GROUND).length, 0, 'no dice left');
  const chilled = start({ change: (copy) => copy.encounter.marks.push({ kind: 'no_healing', label: 'Chill Touch', by: 'ogre', on: friend, ends: null, damage: null }) });
  assert.equal(asks(chilled.done, GROUND).length, 0, 'it can\'t regain Hit Points');
});

test('Safe Ground is no ground for an enemy, and its bearer can use it too', () => {
  const me = bearer(3);
  const answers = { [GROUND]: 'use:dice-1' };
  const mine = lit(3, ['ME C5'], ['ogre D5'], { at: 'C5', turn: 'ogre', change: hurt(me, 5) });
  assert.ok(hp(take(mine, 'end-turn', { answers }).state, me) > 5);
  const foe = lit(3, ['ME C5'], [`${friend} D5`], { at: 'C5', change: hurt(friend, 5) });
  assert.equal(asks(take(foe, 'end-turn', { answers }), GROUND).length, 0);
});

test('Safe Ground: up to two dice from level 11, each at least 1, and the highest with Beacon of Hope', () => {
  const start = (level, change = () => {}) => lit(level, ['ME C5', `${friend} E5`], ['ogre N5'], { at: 'D5', change: both(hurt(friend, 5), change) });
  const before = start(11);
  const con = viewOf(before, friend).modifiers.con;
  const done = take(before, 'end-turn', { answers: { [GROUND]: 'use:dice-2' }, dice: [[10, 6], [10, 3]] });
  assert.equal(hp(done.state, friend), 5 + 9 + 2 * con);
  assert.equal(dice(done, friend), 3);
  assert.ok(!asks(take(start(10), 'end-turn'), GROUND)[0].includes('dice-2'));
  const hope = start(3, (copy) => copy.encounter.marks.push({ kind: 'modifier', label: 'Beacon of Hope', by: bearer(3), on: friend, ends: null, damage: null, modifier: { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0, heals_most: true } }));
  assert.equal(hp(take(hope, 'end-turn', { answers: { [GROUND]: 'use:dice-1' } }).state, friend), 5 + 10 + con);
});

// --- Putting It Out --------------------------------------------------------------------------------

test('an enemy beside the set lamp smothers it with the Utilize action and a Wisdom save', () => {
  const me = bearer(5);
  const smother = `lamp:smother:${me}:lamp`;
  const before = lit(5, ['ME A5', `${friend} E8`], ['ogre D5'], { at: 'C5', turn: 'ogre' });
  const out = take(before, smother, { dice: [[20, 20]] });
  assert.ok(!isLit(out, 5));
  assert.ok(get(out.state, 'ogre').used.action);
  const [save] = only(out.events, 'save');
  assert.equal(save.ability, 'wis');
  assert.equal(save.dc, sheet(before, me).spellcasting.find(({ list }) => list === 'ranger').save_dc);
  const burns = take(before, smother, { dice: [[20, 1]] });
  assert.ok(isLit(burns, 5));
  assert.ok(get(burns.state, 'ogre').used.action);
  assert.ok(!ids(lit(5, ['ME A5'], ['ogre E5'], { at: 'C5', turn: 'ogre' })).includes(smother), '10 feet away');
  assert.ok(!ids(lit(5, ['ME C5'], ['ogre D5'], { turn: 'ogre' })).includes(smother), 'not while it is carried');
  assert.ok(!ids(lit(5, ['ME A5', `${friend} D5`], ['ogre J5'], { at: 'C5', turn: friend })).includes(smother), 'not by an ally');
  assert.match(readableLog([...before.opening, ...out.events]), /isn't kindled any more \(Smother the lamp\)/);
});

// --- Come to the Light -----------------------------------------------------------------------------

test('The Call: allies within 60 feet can move closer with a Reaction, once per kindling', () => {
  const me = bearer(7);
  const set = `lamp:set:${me}:lamp`;
  const fight = (at, options) => lit(7, ['ME C5', `${friend} ${at}`], ['ogre K6'], { map: FAR, ...options });
  const before = fight('J5');
  const done = setAt(before, set, 'D5', { answers: { [CALL]: 'go:4,4' } });
  assert.equal(where(done, friend), 'E5');
  assert.ok(get(done.state, friend).used.reaction);
  assert.ok(lampOf(done, 7).kindled.called);
  assert.equal(only(done.events, 'reaction').length, 0, 'no Opportunity Attack');
  const [asked] = asks(done, CALL);
  assert.ok(!asked.includes('go:9,') && !asked.includes('go:10,'), 'only closer');
  assert.ok(!asked.includes('go:2,'), 'and no further than its Speed');
  assert.equal(asks(setAt(fight('J5', { called: true }), set, 'D5'), CALL).length, 0, 'once');
  assert.equal(asks(setAt(fight('P5'), set, 'D5'), CALL).length, 1, '60 feet');
  assert.equal(asks(setAt(fight('Q5'), set, 'D5'), CALL).length, 0, '65 feet');
  assert.equal(asks(setAt(fight('J5', { change: (copy, find) => { find(friend).used.reaction = true; } }), set, 'D5'), CALL).length, 0, 'no Reaction left');
  assert.equal(asks(setAt(fight('J5', { change: (copy) => { copy.characters[friend].state.conditions = ['blinded']; } }), set, 'D5'), CALL).length, 0, 'it can\'t see the lamp');
  assert.ok(!lampOf(setAt(before, set, 'D5'), 7).kindled.called, 'nobody came, so it can still call');
  assert.equal(asks(setAt(lit(6, ['ME C5', `${friend} J5`], ['ogre N5']), `lamp:set:${bearer(6)}:lamp`, 'D5'), CALL).length, 0, 'not before level 7');
});

// --- Light One from Another ------------------------------------------------------------------------

test('from level 11 a second flame goes to an ally within 20 feet', () => {
  const me = bearer(11);
  const to = (at, level = 11) => take(duel([`${bearer(level)} C5`, `${friend} ${at}`], ['ogre N5']), KINDLE, { answers: { [SECOND]: `use:${friend}` } });
  assert.equal(flameOf(to('G5'), 11).bearer, friend);
  assert.equal(asks(to('H5'), SECOND).length, 0, '25 feet');
  assert.equal(asks(to('D5', 10), SECOND).length, 0, 'not at level 10');
  // Its light is 10 feet, and both are the light for both.
  const answers = { [SHOWS]: 'use:yes' };
  const strike = (state) => take(state, ids(state).find((id) => /^attack:.*:ogre$/.test(id)), { dice: HIT, answers });
  const flame = { bearer: friend };
  const theirs = strike(lit(11, ['ME A5', `${friend} J5`], ['ogre K5'], { flame, turn: friend }));
  assert.equal(only(theirs.events, 'damage')[0].parts.at(-1).type, 'radiant');
  assert.deepEqual(theirs.state.encounter.marks.filter(({ label }) => label === 'It Shows Them Up').map(({ by }) => by), [friend, friend]);
  const mine = lit(11, ['ME A5', `${friend} J5`], ['ogre K5'], { flame });
  assert.equal(asks(take(mine, BOW, { dice: HIT, answers }), SHOWS).length, 1, 'in the light of the flame');
  assert.equal(asks(take(lit(11, ['ME A5', `${friend} J5`], ['ogre M5'], { flame }), BOW, { dice: HIT, answers }), SHOWS).length, 0, '15 feet from the flame');
  assert.ok(me);
});

test('the bearer of the flame sets it within 5 feet, for Safe Ground and not for The Call', () => {
  const me = bearer(11);
  const flame = { bearer: friend };
  const before = lit(11, ['ME A5', `${friend} J5`], ['ogre N9'], { flame, turn: friend, map: FAR });
  const set = `lamp:set:${me}:flame`;
  assert.throws(() => setAt(before, set, 'L5'));
  const done = setAt(before, set, 'K5');
  assert.deepEqual(flameOf(done, 11).at, spot('K5'));
  assert.equal(asks(done, CALL).length, 0);
  assert.ok(!ids(before).includes(`lamp:set:${me}:lamp`), 'the lamp itself is its owner\'s');
  const rests = (at, rested = []) => asks(take(lit(11, ['ME A5', `${friend} J5`], ['ogre N9'], { flame: { ...flame, at }, rested, change: hurt(friend, 5) }), 'end-turn'), GROUND).length;
  assert.equal(rests('K5'), 1);
  assert.equal(rests(undefined), 0, 'carried');
  assert.equal(rests('K5', [friend]), 0, 'once in a kindling, whichever light');
});

test('the flame goes out alone, and with the lamp', () => {
  const me = bearer(11);
  const flame = { bearer: friend, at: 'K5' };
  const before = lit(11, ['ME A5', `${friend} J8`], ['ogre L5'], { flame, turn: 'ogre' });
  const out = take(before, `lamp:smother:${me}:flame`, { dice: [[20, 20]] });
  assert.ok(isLit(out, 11));
  assert.equal(flameOf(out, 11), undefined);
  const all = take(lit(11, ['ME A5', `${friend} J8`], ['ogre D5'], { at: 'C5', flame, turn: 'ogre' }), `lamp:smother:${me}:lamp`, { dice: [[20, 20]] });
  assert.equal(lamps(all, 11).length, 1);
  const dead = take(lit(11, ['ME A5', `${friend} J8`], ['ogre N5'], { flame: { bearer: friend }, change: (copy) => Object.assign(copy.characters[friend].state, { hp: { ...copy.characters[friend].state.hp, current: 0 }, death_saves: { successes: 0, failures: 2 } }) }), 'end-turn', { dice: [[20, 2]] });
  assert.ok(isLit(dead, 11));
  assert.equal(flameOf(dead, 11), undefined);
  // Its bearer more than 120 feet away.
  const far = take(lit(11, ['ME A5', `${friend} J8`], ['ogre N5'], { flame, turn: friend, change: (copy, find) => { find(friend).altitude = 130; } }), 'end-turn');
  assert.equal(flameOf(far, 11), undefined);
  assert.ok(isLit(far, 11));
});

// --- The Lamp Goes Dark ----------------------------------------------------------------------------

const BLOW = [[20, 19], [8, 8], [8, 8]];

test('The Lamp Goes Dark: 1 Hit Point instead of 0, Hit Point Dice, and it is dark until a rest', () => {
  const me = bearer(15);
  const answers = { 'Hit Point Dice?': 'use:dice-2', [DARK]: 'use:yes' };
  const fight = (options = {}) => lit(15, ['ME C5', `${friend} E5`], ['ogre F5'], { turn: 'ogre', ...options, change: both(hurt(friend, 5), options.change ?? (() => {})) });
  const before = fight();
  const con = viewOf(before, friend).modifiers.con;
  const plain = take(before, CLUB(friend), { dice: BLOW, answers: { 'Hit Point Dice?': 'decline', [DARK]: 'use:yes' } });
  assert.equal(hp(plain.state, friend), 1);
  assert.ok(!isLit(plain, 15));
  assert.equal(left(plain.state, me, 'lamp-goes-dark'), 0);
  const done = take(before, CLUB(friend), { dice: [...BLOW, [10, 4], [10, 7]], answers });
  assert.equal(hp(done.state, friend), 1 + 11 + 2 * con);
  assert.equal(dice(done, friend), 3);
  assert.equal(hp(take(before, CLUB(friend), { dice: BLOW }).state, friend), 0, 'only if its bearer wants to');
  assert.equal(asks(take(fight({ at: 'M5' }), CLUB(friend), { dice: BLOW }), DARK).length, 0, 'not outside the light');
  assert.equal(asks(take(lit(14, ['ME C5', `${friend} E5`], ['ogre F5'], { turn: 'ogre', change: hurt(friend, 5) }), CLUB(friend), { dice: BLOW }), DARK).length, 0, 'not at level 14');
  // No kindling before a Short Rest.
  const { build, state } = plain.state.characters[me];
  const mine = changed(plain.state, (copy) => { copy.encounter.turn = copy.encounter.order.indexOf(me); });
  assert.ok(!ids(mine).includes(KINDLE));
  assert.equal(asks(take(mine, 'spell:hunters-mark:ogre'), 'use Kindling').length, 0);
  const rested = engine.applyAction(build, state, content.catalog, { type: 'short_rest', hit_dice: [] }).state;
  const use = engine.computePlaySheet(build, rested, content.catalog).play.uses.find(({ key }) => key.endsWith(':lamp-goes-dark'));
  assert.equal(use.spent, 0);
});

test('its bearer saves itself too, and somebody at 0 Hit Points from being killed outright', () => {
  const me = bearer(15);
  const answers = { 'Hit Point Dice?': 'decline', [DARK]: 'use:yes' };
  const self = take(lit(15, ['ME C5'], ['ogre D5'], { turn: 'ogre', change: hurt(me, 3) }), CLUB(me), { dice: BLOW, answers });
  assert.equal(hp(self.state, me), 1);
  const { max_hp: most } = viewOf(duel([`${friend} C5`], ['ogre D5']), friend);
  const falls = (amount) => {
    const before = lit(15, ['ME C5', `${friend} E5`], ['ogre F5'], { turn: 'ogre', change: hurt(friend, 0) });
    return engine.applyEncounterAction(before.encounter, { type: 'effects', id: friend, actions: [{ type: 'damage', amount }] }, { ...context(before), settings: { ...context(before).settings, decisions: 'auto', decisions_by: {} } });
  };
  const outright = falls(most);
  const now = outright.states[friend] ?? {};
  assert.ok(!now.dead, 'a yes is what the engine recommends');
  assert.ok(now.hp?.current === null || now.hp?.current >= 1);
  // A failed Death Saving Throw is another matter.
  const small = falls(5);
  assert.equal(small.states[friend].hp.current, 0);
  assert.equal(small.states[friend].death_saves.failures, 1);
});

test('somebody whom a spell would kill keeps the Hit Points it has', () => {
  const before = lit(15, ['ME C5', `${friend} E5`], ['slayer H5'], { turn: 'slayer', change: hurt(friend, 20) });
  const word = `spell:power-word-kill:${friend}`;
  const done = take(before, word, { answers: { 'Hit Point Dice?': 'decline', [DARK]: 'use:yes' } });
  assert.equal(hp(done.state, friend), 20);
  assert.ok(!isLit(done, 15));
  assert.ok(take(before, word).state.characters[friend].state.dead);
});

test('the last of the light blinds enemies in it who fail a Constitution save', () => {
  const answers = { 'Hit Point Dice?': 'decline', [DARK]: 'use:yes' };
  const before = lit(15, ['ME C5', `${friend} E5`], ['ogre F5', 'guard D6', 'bandit P5'], { turn: 'ogre', change: hurt(friend, 5) });
  const blow = (faces) => take(before, CLUB(friend), { dice: [...BLOW, ...faces], answers });
  const done = blow([[20, 1], [20, 20]]);
  assert.deepEqual(only(done.events, 'save').map(({ who, ability }) => [who, ability]), [['ogre', 'con'], ['guard', 'con']]);
  assert.ok(has(done.state, 'ogre', 'blinded'));
  assert.ok(!has(done.state, 'guard', 'blinded'));
  assert.ok(!has(done.state, 'bandit', 'blinded'));
  // "Until the end of its next turn": this one is the ogre's own.
  const over = take(done.state, 'end-turn').state;
  assert.ok(has(over, 'ogre', 'blinded'));
});
