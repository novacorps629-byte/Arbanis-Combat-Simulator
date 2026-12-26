// What the review of the last group of subclasses (P53) found wrong, each as it should be, and
// where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed, content, fight } from './arena.js';
import { duel, get, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const maker = (id, klass, ...wanted) => (level) => hero(klass, level, { wanted: [id, ...wanted], name: `fifth-${id}-${level}` });
const oldOne = maker('great-old-one-patron', 'warlock', 'eldritch-blast', 'charm-person');
const illusionist = maker('illusionist', 'wizard', 'minor-illusion', 'fire-bolt', 'phantasmal-force');
const trickster = maker('trickery-domain', 'cleric', 'sacred-flame');
const master = maker('beast-master', 'ranger', 'longbow');
const ids = (state) => legalOptions(state).map(({ id }) => id);
const modifier = (by, on, more) => ({ kind: 'modifier', label: 'Silence', by, on, ends: null, damage: null, modifier: { rolls: [], ...more } });
const spiritOf = (state) => state.encounter.combatants.find(({ summon }) => summon);

test('Psychic Spells: the spells of the patron need no words either', () => {
  const me = oldOne(5);
  const quiet = ids(duel([`${me} C3`], ['ogre F3'], { change: (copy) => copy.encounter.marks.push(modifier('ogre', me, { no_verbal: true })) }));
  for (const id of ['hideous-laughter', 'dissonant-whispers', 'phantasmal-force']) assert.ok(quiet.some((x) => x.startsWith(`spell:${id}`)), id);
  assert.ok(!quiet.some((x) => x.startsWith('spell:eldritch-blast')), 'an Evocation still needs them');
});

test('Psychic Spells: Hex and Hunger of Hadar can deal Psychic damage', () => {
  const me = oldOne(10);
  const start = duel([`${me} C3`], ['ogre F3']);
  const markOf = (more) => take(start, 'spell:hex', more).state.encounter.marks.find(({ kind }) => kind === 'quarry').damage.type;
  assert.equal(markOf({ change: { damage_type: 'psychic' } }), 'psychic');
  assert.equal(markOf({}), 'necrotic');
  assert.throws(() => markOf({ change: { damage_type: 'cold' } }));
  const hunger = ids(start).find((x) => x.startsWith('spell:hunger-of-hadar'));
  const option = legalOptions(start).find(({ id }) => id === hunger);
  assert.ok(option.choose.damage_type.includes('psychic'));
  // The Cold damage at the start of a turn there is Psychic too.
  const cast = take(start, option, { change: { damage_type: 'psychic' } }).state;
  assert.equal(cast.encounter.zones[0].starts.type, 'psychic');
  const { events } = take(cast, 'end-turn');
  assert.match(JSON.stringify(events), /psychic/);
  assert.doesNotMatch(JSON.stringify(events), /"cold"|"acid"/);
});

test('Create Thrall: what Hex adds is Psychic damage', () => {
  const me = oldOne(14);
  const hexed = take(duel([`${me} C3`], ['ogre E3']), 'spell:hex').state;
  const own = changed(hexed, (copy, find) => { find(me).used.action = false; Object.assign(find(me).cast_this_turn, { slot: false, leveled: false }); });
  const done = take(take(own, ids(own).find((id) => id.startsWith('spell:summon-aberration:unbound:slaad')) ?? 'spell:summon-aberration:unbound').state, 'end-turn').state;
  const near = changed(done, (copy, find) => { find(spiritOf(copy).id).position = { x: 3, y: 2 }; });
  const strike = legalOptions(near).find(({ kind, action }) => kind === 'attack' && action.target === 'ogre');
  const { events } = take(near, strike, { dice: [[20, 15]] });
  assert.match(JSON.stringify(events), /psychic/);
  assert.doesNotMatch(JSON.stringify(events), /necrotic/);
});

test('Phantasmal Creatures: both spirits come as Illusions, without words and from farther away', () => {
  const me = illusionist(6);
  const quiet = (id) => ids(duel([`${id} C3`], ['ogre F3'], { change: (copy) => copy.encounter.marks.push(modifier('ogre', id, { no_verbal: true })) }));
  const mine = quiet(me);
  for (const start of ['spell:summon-beast:land:free', 'spell:summon-fey:fuming:free', 'spell:summon-beast:land']) assert.ok(mine.includes(start), start);
  const druid = hero('druid', 5, { wanted: ['summon-beast'], name: 'fifth-druid' });
  assert.ok(ids(duel([`${druid} C3`], ['ogre F3'])).some((id) => id.startsWith('spell:summon-beast')));
  assert.ok(!quiet(druid).some((id) => id.startsWith('spell:summon-beast')));
  const reach = (id) => legalOptions(duel([`${id} C3`], ['ogre F3'])).find((x) => x.id.startsWith('spell:summon-beast:land')).choose.to.feet;
  assert.deepEqual([reach(me), reach(druid)], [150, 90]);
});

test('Summon Fey is no Sorcerer spell', () => {
  assert.deepEqual(content.catalog.spells['summon-fey'].lists, ['druid', 'ranger', 'warlock', 'wizard']);
});

test('a Tricksy spirit puts its Darkness right beside it, and not with a gap', () => {
  const me = illusionist(6);
  const called = take(take(duel([`${me} C3`], ['ogre N9']), 'spell:summon-fey:tricksy').state, 'end-turn').state;
  const id = spiritOf(called).id;
  const step = legalOptions(called).find(({ action }) => action.type === 'deed' && action.ability === 'Fey Step');
  // A Cube of two squares right beside the spirit reaches an ogre two squares away, and not one with two squares between them.
  const ogre = get(called, 'ogre').position;
  const zones = (gap) => take(changed(called, (copy, find) => { find(id).position = { x: ogre.x - 5, y: 8 }; }), step, { change: { to: { x: ogre.x - 1 - gap, y: 8 } } }).state.encounter.zones;
  assert.equal(zones(1).length, 1);
  assert.equal(zones(2).length, 0);
});

test('Blessing of the Trickster: not on someone who is dead', () => {
  const me = trickster(3);
  const friend = hero('fighter', 5);
  const start = duel([`${me} C3`, `${friend} D3`], ['ogre H3']);
  const bless = legalOptions(start).find(({ id }) => id === `feature:cleric:blessing-of-the-trickster:${friend}`);
  assert.ok(bless);
  const dead = changed(start, (copy) => { const { state } = copy.characters[friend]; Object.assign(state, { dead: true, hp: { ...state.hp, current: 0 } }); });
  assert.ok(!ids(dead).includes(bless.id));
  assert.throws(() => take(dead, bless));
});

test('Invoke Duplicity: no Advantage against someone who can’t see the illusion in the dark', () => {
  const me = trickster(3);
  const made = take(duel([`${me} C3`], ['ogre D3']), 'feature:cleric:invoke-duplicity', { change: { to: { x: 5, y: 2 } } }).state;
  const why = (state) => JSON.stringify(take(state, legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.target === 'ogre'), { dice: [[20, 19], [20, 19]] }).events);
  assert.match(why(made), /Invoke Duplicity/);
  const dark = changed(made, (copy) => { const { double, ...zone } = copy.encounter.zones[0]; copy.encounter.zones.push({ ...zone, id: 'zone-dark', spell: 'darkness', label: 'Darkness', by: 'ogre', area: { ...zone.area, size: 10 }, obscures: 'darkness' }); });
  // The map takes the Darkness in with the next thing that happens.
  const round = (state) => take(take(state, 'end-turn').state, 'end-turn').state;
  assert.match(why(round(made)), /Invoke Duplicity/);
  assert.doesNotMatch(why(round(dark)), /Invoke Duplicity/);
});

/** The Ranger and its companion, in this form. */
const pair = (level, form) => {
  const id = master(level);
  return fight([], [], { sides: [{ name: 'left', members: [{ use: id, at: 'C3', familiar: { form } }] }, { name: 'right', members: [{ use: 'ogre', at: 'H3' }] }] });
};

test('Primal Companion: it vanishes when its Ranger dies, and not when they only fall', () => {
  const state = pair(5, 'land');
  const after = (dead) => {
    const down = changed(state, (copy) => { const { state: mine } = copy.characters[master(5)]; Object.assign(mine, { hp: { ...mine.hp, current: 0 }, conditions: ['unconscious'], dead }); copy.encounter.turn = copy.encounter.order.indexOf('ogre'); });
    return Boolean(take(down, 'end-turn').state.encounter.combatants.some(({ id, defeated }) => id === 'beast-of-the-land' && !defeated));
  };
  assert.deepEqual([after(false), after(true)], [true, false]);
});

test('Primal Companion: its kind of damage, its checks and its eyes', () => {
  const kinds = (form, id) => viewOf(pair(5, form), id).attacks[0].damage_parts[0].type;
  assert.deepEqual(['land', 'land-bludgeoning', 'land-piercing'].map((form) => kinds(form, 'beast-of-the-land')), ['slashing', 'bludgeoning', 'piercing']);
  assert.deepEqual(['sea', 'sea-bludgeoning'].map((form) => kinds(form, 'beast-of-the-sea')), ['piercing', 'bludgeoning']);
  const block = (id) => content.catalog.summons[id].stat_block;
  assert.match(block('beast-of-the-sea').senses, /Darkvision 90/);
  assert.match(block('beast-of-the-land').senses, /Darkvision 60/);
  for (const id of ['beast-of-the-land', 'beast-of-the-sea', 'beast-of-the-sky']) assert.equal(Object.keys(block(id).skills).length, 18);
});
