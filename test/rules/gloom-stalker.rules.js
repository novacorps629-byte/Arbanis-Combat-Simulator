// The Gloom Stalker (P51), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { duel, get, has, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const WANTED = ['longbow', 'shortsword', 'archery'];
const stalker = (level) => hero('ranger', level, { wanted: ['gloom-stalker', ...WANTED], name: `stalker-${level}` });
const hunter = (level) => hero('ranger', level, { wanted: ['hunter', ...WANTED], name: `hunter-${level}` });
const SHOT = 'attack:Longbow:ogre';
const HIT = [[20, 15], [8, 4]];
const dex = (state, id) => viewOf(state, id).modifiers.dex;
const uses = (state, id) => sheet(state, id).play.uses.find(({ key }) => key.endsWith(':dreadful-strike'));

test('Dread Ambusher: the Wisdom modifier on Initiative', () => {
  const bonus = (id) => sheet(duel([`${id} C3`], ['ogre H3']), id).initiative.total;
  const wis = viewOf(duel([`${stalker(3)} C3`], ['ogre H3']), stalker(3)).modifiers.wis;
  assert.ok(wis > 0);
  assert.equal(bonus(stalker(3)) - bonus(hunter(3)), wis);
});

test('Dread Ambusher: 10 feet more Speed in the first turn of a fight only', () => {
  const walk = (id, round) => {
    const state = duel([`${id} C3`], ['ogre M9'], { round });
    return engine.moverOf(state.encounter, context(state), get(state, id), { extra: 0 }).budgets.walk;
  };
  assert.equal(walk(stalker(3), 1), walk(stalker(3), 2) + 10);
  assert.equal(walk(hunter(3), 1), walk(hunter(3), 2));
});

test('Dreadful Strike: 2d6 Psychic on a weapon hit, once per turn, as often as its Wisdom modifier', () => {
  const me = stalker(5);
  const before = duel([`${me} C3`], ['ogre H3']);
  const { max } = uses(before, me);
  assert.equal(max, Math.max(1, viewOf(before, me).modifiers.wis));
  const first = take(before, SHOT, { dice: [...HIT, [6, 3], [6, 5]], answers: { 'Dreadful Strike': 'use' } });
  assert.equal(lost(before, first, 'ogre'), 4 + dex(before, me) + 8);
  assert.equal(uses(first.state, me).spent, 1);
  const again = take(first.state, SHOT, { dice: HIT });
  assert.equal(again.asked.join().includes('Dreadful'), false, 'once per turn');
  assert.equal(lost(first.state, again, 'ogre'), 4 + dex(before, me));
  assert.equal(take(before, SHOT, { dice: [[20, 2]] }).asked.length, 0, 'not after a miss');
  const fist = take(duel([`${me} C3`], ['ogre D3']), 'attack:Unarmed Strike:ogre', { dice: [[20, 18]] });
  assert.equal(fist.asked.join().includes('Dreadful'), false, 'only with a weapon');
});

test('Umbral Sight: Darkvision, and creatures that rely on Darkvision cannot see it in Darkness', () => {
  const field = content.maps.get('open-field-20x12');
  content.maps.set('stalker-night', { ...field, id: 'stalker-night', light: 'dark' });
  const seen = (id, map) => {
    const state = duel([`${id} C3`], ['ogre F3', 'giant-bat F5'], { map });
    return ['ogre', 'giant-bat'].map((by) => engine.canSee(state.encounter, context(state), get(state, by), get(state, id)));
  };
  assert.deepEqual(seen(hunter(3), 'stalker-night'), [true, true], 'an Ogre has Darkvision');
  assert.deepEqual(seen(stalker(3), 'stalker-night'), [false, true], 'a Giant Bat has Blindsight');
  assert.deepEqual(seen(stalker(3), 'open-field-20x12'), [true, true], 'not in the light');
  assert.equal(sheet(duel([`${stalker(3)} C3`], ['ogre F3']), stalker(3)).darkvision, 60);
});

test('Iron Mind: proficiency in Wisdom saves from level 7', () => {
  const save = (id) => sheet(duel([`${id} C3`], ['ogre H3']), id).saving_throws.wis.proficient;
  assert.equal(save(stalker(7)), true);
  assert.equal(save(stalker(6)), false);
});

test("Stalker's Flurry: 2d8, and Sudden Strike at someone within 5 feet of the first", () => {
  const me = stalker(11);
  const before = duel([`${me} C3`], ['guard H3', 'knight H4']);
  const done = take(before, 'attack:Longbow:guard', {
    dice: [...HIT, [8, 5], [8, 6], [20, 19], [8, 3]], answers: { 'use Dreadful Strike': 'sudden', 'use Sudden Strike': 'knight' },
  });
  assert.equal(lost(before, done, 'guard'), 4 + dex(before, me) + 11);
  assert.equal(lost(before, done, 'knight'), 3 + dex(before, me));
  assert.equal(get(done.state, me).attacks_left, 1, 'it costs no attack');
});

test("Stalker's Flurry: Mass Fear on the target and whoever is within 10 feet of it", () => {
  const me = stalker(11);
  const before = duel([`${me} C3`], ['guard H3', 'knight H5', 'bandit M9']);
  const done = take(before, 'attack:Longbow:guard', { dice: [...HIT, [8, 5], [8, 6], [20, 1], [20, 20]], answers: { 'use Dreadful Strike': 'fear' } });
  const [first, second, ...others] = only(done.events, 'save');
  assert.equal(others.length, 0);
  assert.equal(first.dc, sheet(before, me).spellcasting[0].save_dc);
  assert.ok(second);
  assert.equal(has(done.state, 'guard', 'frightened'), true);
  assert.equal(has(done.state, 'knight', 'frightened'), false);
  let { state } = done;
  for (let i = 0; i < 4; i++) ({ state } = take(state, 'end-turn'));
  assert.equal(has(state, 'guard', 'frightened'), false, 'until the start of its next turn');
});

test('Shadowy Dodge: Disadvantage on an attack, and then a teleport of up to 30 feet', () => {
  const me = stalker(15);
  const before = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre' });
  const done = take(before, `attack:Greatclub:${me}`, { dice: [[20, 19], [20, 3]], answers: { 'Come back at': '8,2', 'Shadowy Dodge': 'use' } });
  assert.equal(only(done.events, 'attack')[0].mode, 'disadvantage');
  assert.deepEqual({ ...get(done.state, me).position }, { x: 8, y: 2 });
  assert.equal(get(done.state, me).used.reaction, true);
  const stays = take(before, `attack:Greatclub:${me}`, { answers: { 'Come back at': 'decline', 'Shadowy Dodge': 'use' } });
  assert.deepEqual(get(stays.state, me).position, get(before, me).position);
  assert.equal(take(duel([`${stalker(14)} C3`], ['ogre D3'], { turn: 'ogre' }), `attack:Greatclub:${stalker(14)}`).asked.length, 0);
});

test('its spells are always prepared', () => {
  const spells = sheet(duel([`${stalker(17)} C3`], ['ogre H3']), stalker(17)).spells.map(({ id }) => id);
  for (const id of ['disguise-self', 'rope-trick', 'fear', 'greater-invisibility', 'seeming']) assert.ok(spells.includes(id), id);
});
