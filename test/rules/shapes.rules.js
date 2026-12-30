// Changing shape does what the SRD 5.2.1 PDF says: Wild Shape (pages 42 and 43), Polymorph (page
// 153) and what both have in common (page 187, "Shape-Shifting").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, resourcesOf, viewOf, whyNot } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { calmly, changed, content, fight, onTurnOf, optionCalled, withDice } from './arena.js';
import { hero, mage } from './heroes.js';

const { monsters } = content.catalog;
const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const find = (state, id) => {
  const found = optionCalled(state, id);
  if (!found) assert.fail(`${id} isn't an option. These are: ${legalOptions(state).map((o) => o.id).join(', ')}`);
  return found;
};
const ids = (state) => legalOptions(state).map(({ id }) => id);
const declining = (done) => {
  while (done.state.encounter.pending) {
    const { state, events } = applyOption(done.state, find(done.state, 'decline'));
    done = { state, events: [...done.events, ...events] };
  }
  return done;
};
const take = (state, id, change = {}) => {
  const option = find(state, id);
  return declining(calmly(state, { ...option, action: { ...option.action, ...change } }));
};
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** The same fight on this creature's turn, with nothing used yet. */
const later = (state, who, change = () => {}) => onTurnOf(state, who, (copy, get) => {
  Object.assign(get(who), structuredClone(FRESH));
  change(copy, get);
});
const start = (left, right, who, setup) => onTurnOf(fight(left, right, setup), who);
const now = (state, id) => state.characters[at(state, id).character].state;
const shapeIn = (state, id) => observe(state, 'left').creatures.find((c) => c.id === id).shape;

/** A Druid who knows these forms. */
function druid(level, forms, options = {}) {
  const id = hero('druid', level, options);
  content.characters.set(id, { ...content.characters.get(id), forms });
  return id;
}
const FORMS = ['wolf', 'riding-horse', 'spider', 'rat'];

// --- Wild Shape, pp. 42-43 --------------------------------------------------------------------------

test('Wild Shape is a Bonus Action that spends a use and gives the statistics of the Beast', () => {
  const who = druid(5, [...FORMS, 'black-bear', 'ape']);
  const before = start([`${who} C3`], ['zombie K9'], who);
  const own = viewOf(before, who);
  const { state, events } = take(before, 'shape:wolf');
  const wolf = viewOf(state, who);
  assert.equal(at(state, who).used.bonus_action, true);
  assert.equal(at(state, who).used.action, false);
  assert.equal(resourcesOf(state, who)['uses:druid:wild-shape'].left, resourcesOf(before, who)['uses:druid:wild-shape'].left - 1);
  // "a number of Temporary Hit Points equal to your Druid level", and its own Hit Points.
  assert.equal(wolf.temp_hp, 5);
  assert.deepEqual([wolf.hp, wolf.max_hp], [own.hp, own.max_hp]);
  // "you retain your ... Intelligence, Wisdom, and Charisma scores".
  const { abilities } = monsters.wolf;
  const mod = (score) => Math.floor((score - 10) / 2);
  for (const a of ['str', 'dex', 'con']) assert.equal(wolf.modifiers[a], mod(abilities[a]), a);
  for (const a of ['int', 'wis', 'cha']) assert.equal(wolf.modifiers[a], own.modifiers[a], a);
  assert.equal(wolf.armor_class, monsters.wolf.armor_class);
  assert.deepEqual(wolf.attacks.map(({ name }) => name).filter((name) => name !== 'Unarmed Strike'), ['Bite']);
  assert.equal(wolf.level, 5);
  assert.deepEqual(shapeIn(state, who), { form: 'wolf', source: 'wild-shape' });
  assert.equal(only(events, 'shape')[0].form, 'Wolf');
});

test('a Druid has its own scores and Hit Points again when it changes back', () => {
  const who = druid(5, FORMS);
  const before = start([`${who} C3`], ['zombie K9'], who);
  const hurt = changed(take(before, 'shape:wolf').state, (copy) => { copy.characters[who].state.hp = { current: 20, temp: 0 }; });
  const wolf = later(hurt, who);
  const back = take(wolf, 'shape:own').state;
  const [own, again] = [viewOf(before, who), viewOf(back, who)];
  assert.deepEqual(again.modifiers, own.modifiers);
  assert.deepEqual([again.armor_class, again.max_hp, again.hp], [own.armor_class, own.max_hp, 20]);
  assert.deepEqual(again.attacks.map(({ name }) => name), own.attacks.map(({ name }) => name));
  assert.equal(at(back, who).used.bonus_action, true);
  assert.equal(shapeIn(back, who), null);
});

test('it uses the better of its own and the Beast\'s skills and saving throws', () => {
  const who = druid(5, FORMS);
  const before = start([`${who} C3`], ['zombie K9'], who);
  const own = viewOf(before, who);
  const wolf = viewOf(take(before, 'shape:wolf').state, who);
  // A Druid is proficient in Wisdom saves, and a Wolf isn't. A Wolf's Dexterity is better.
  assert.equal(wolf.saving_throws.wis, own.saving_throws.wis);
  assert.equal(wolf.saving_throws.dex, Math.max(monsters.wolf.saving_throws.dex, wolf.modifiers.dex));
  assert.ok(wolf.skills.perception >= monsters.wolf.skills.perception);
});

test("changing shape doesn't break Concentration, and no spells are cast in the form", () => {
  const who = druid(5, FORMS, { wanted: ['moonbeam'], name: 'moon-druid' });
  const cast = take(start([`${who} C3`], ['zombie F3'], who), 'spell:moonbeam').state;
  assert.equal(now(cast, who).concentration, 'Moonbeam');
  const wolf = take(cast, 'shape:wolf').state;
  assert.equal(now(wolf, who).concentration, 'Moonbeam');
  assert.equal(wolf.encounter.zones.length, 1);
  assert.ok(!ids(later(wolf, who)).some((id) => id.startsWith('spell:') && !id.startsWith('spell:move')), ids(later(wolf, who)).join());
  const back = take(later(wolf, who), 'shape:own').state;
  assert.equal(now(back, who).concentration, 'Moonbeam');
  assert.ok(ids(later(back, who)).some((id) => id.startsWith('spell:')));
});

test('a Druid of level 18 casts in the form, but no spell with a costly component', () => {
  const who = druid(18, FORMS, { wanted: ['cure-wounds', 'stoneskin', 'heroes-feast'], name: 'old-druid' });
  const wolf = later(take(start([`${who} C3`], ['zombie F3'], who), 'shape:wolf').state, who);
  assert.ok(ids(wolf).includes(`spell:cure-wounds:${who}`));
  assert.ok(!ids(wolf).some((id) => /stoneskin|heroes-feast/.test(id)));
});

test('the form ends when the Druid is Incapacitated or falls to 0 Hit Points', () => {
  const who = druid(5, FORMS);
  const wolf = take(start([`${who} C3`], ['zombie D3'], who), 'shape:wolf').state;
  const weak = later(changed(wolf, (copy) => { copy.characters[who].state.hp = { current: 1, temp: 0 }; }), 'zombie');
  let state = weak;
  for (let i = 0; i < 40 && now(state, who).hp.current > 0; i++) {
    state = declining(calmly(state, find(state, `attack:Slam:${who}`))).state;
    if (now(state, who).hp.current > 0) state = later(state, 'zombie');
  }
  assert.equal(now(state, who).hp.current, 0);
  assert.equal(shapeIn(state, who), null);
});

test('what it carries is part of the form', () => {
  const who = druid(5, FORMS);
  const party = [{ use: who, at: 'C3', carry: { 'potion-of-healing': 1 } }];
  const state = onTurnOf(fight([], [], { sides: [{ name: 'left', members: party }, { name: 'right', members: [{ use: 'zombie', at: 'K9' }] }] }), who);
  const potion = find(changed(state, (copy) => { copy.characters[who].state.hp.current = 5; }), `feature:potion-of-healing:${who}`);
  const wolf = take(state, 'shape:wolf').state;
  assert.match(whyNot(wolf, potion)[0], /part of its form/);
});

test('it knows as many forms as its level allows, of the right Challenge Rating', () => {
  const all = ['wolf', 'rat', 'black-bear', 'brown-bear', 'blood-hawk', 'zombie', 'swarm-of-bats'];
  const known = (level) => {
    const who = druid(level, all);
    return ids(start([`${who} C3`], ['zombie K9'], who)).filter((id) => id.startsWith('shape:')).map((id) => id.slice(6));
  };
  assert.deepEqual(known(2), ['wolf', 'rat']);
  assert.deepEqual(known(4), ['wolf', 'rat', 'black-bear']);
  assert.deepEqual(known(8), ['wolf', 'rat', 'black-bear', 'brown-bear', 'blood-hawk']);
});

test('a bigger form needs room for it', () => {
  const who = druid(8, ['brown-bear', 'wolf']);
  const free = take(start([`${who} C3`], ['zombie K9'], who), 'shape:brown-bear').state;
  assert.equal(viewOf(free, who).size.toLowerCase(), 'large');
  const crowded = start([`${who} C3`, 'commoner B2', 'commoner B4', 'commoner D2', 'commoner D4'], ['zombie K9'], who);
  assert.ok(!ids(crowded).includes('shape:brown-bear'));
  assert.ok(ids(crowded).includes('shape:wolf'));
});

test("a Beast's Multiattack goes by its own words", () => {
  const who = druid(8, ['brown-bear']);
  const near = take(start([`${who} C3`], ['ogre E3'], who), 'shape:brown-bear').state;
  const first = ids(near).filter((id) => id.startsWith('attack:') && id.endsWith(':ogre'));
  assert.ok(first.includes('attack:Bite:ogre') && first.includes('attack:Claw:ogre'), first.join());
  const tough = changed(near, (copy, get) => { get('ogre').hp = 300; });
  const bitten = take(tough, 'attack:Bite:ogre').state;
  assert.equal(at(bitten, who).attacks_left, 1);
  assert.ok(!ids(bitten).includes('attack:Bite:ogre'));
  assert.ok(ids(bitten).includes('attack:Claw:ogre'));
});

test('Primal Strike works with the attacks of a Beast form', () => {
  const who = druid(7, FORMS, { wanted: ['primal-strike'], name: 'primal-druid' });
  const wolf = viewOf(take(start([`${who} C3`], ['zombie D3'], who), 'shape:wolf').state, who);
  assert.ok(wolf.attacks.find(({ name }) => name === 'Bite').riders.some(({ name }) => name === 'Primal Strike'));
});

// --- Polymorph, p. 153 ------------------------------------------------------------------------------

const caster = () => mage(9, 'polymorph', 'faerie-fire');

test('Polymorph gives an enemy the stat block of a Beast, with the Hit Points of the Beast as Temporary ones', () => {
  const who = caster();
  const state = start([`${who} C3`], ['ogre F3'], who);
  const option = find(state, 'spell:polymorph:ogre');
  const failing = withDice(state, [20, 2]);
  const done = declining(calmly(failing, { ...option, action: { ...option.action, form: 'rat' } }));
  const rat = viewOf(done.state, 'ogre');
  assert.equal(rat.armor_class, monsters.rat.armor_class);
  assert.equal(rat.temp_hp, monsters.rat.hit_points);
  assert.equal(rat.hp, monsters.ogre.hit_points);
  assert.equal(only(done.events, 'save')[0].ability, 'wis');
  // "The spell ends early on the target if it has no Temporary Hit Points left."
  const hit = changed(done.state, (copy, get) => { get('ogre').temp_hp = 0; });
  const { state: after } = declining(calmly(hit, find(hit, 'end-turn')));
  assert.equal(at(after, 'ogre').shape, undefined);
  assert.equal(viewOf(after, 'ogre').armor_class, monsters.ogre.armor_class);
  assert.equal(now(after, who).concentration, null);
});

test('a friend is changed without a save, can cast nothing, and is itself again when the spell ends', () => {
  const who = caster();
  const state = start([`${who} C3`, 'cleric D5'], ['ogre K3'], who);
  const { state: ape, events } = take(state, 'spell:polymorph:cleric');
  assert.equal(only(events, 'save').length, 0);
  const { shape } = now(ape, 'cleric');
  assert.equal(shape.source, 'polymorph');
  assert.equal(viewOf(ape, 'cleric').temp_hp, monsters[shape.form].hit_points);
  assert.ok(!ids(later(ape, 'cleric')).some((id) => id.startsWith('spell:')));
  const ended = changed(ape, (copy) => { copy.characters[who].state.concentration = null; });
  const { state: after } = declining(calmly(ended, find(ended, 'end-turn')));
  assert.equal(shapeIn(after, 'cleric'), null);
  assert.equal(viewOf(after, 'cleric').temp_hp, 0);
  assert.equal(viewOf(after, 'cleric').armor_class, viewOf(state, 'cleric').armor_class);
});

test("the Beast's Challenge Rating is at most the target's, or its level", () => {
  const who = caster();
  const state = start([`${who} C3`, 'cleric D5'], ['ogre F3'], who);
  const { cr } = monsters.ogre;
  const wrong = (target, form) => whyNot(state, { action: { ...find(state, `spell:polymorph:${target}`).action, form } }).join();
  assert.equal(cr, '2');
  assert.match(wrong('ogre', 'giant-ape'), /Challenge Rating 7, more than Ogre's 2/);
  assert.match(wrong('ogre', 'zombie'), /isn't a Beast/);
  assert.equal(wrong('ogre', 'plesiosaurus'), '');
  assert.match(wrong('cleric', 'elephant'), /more than/);
});

test('the log says what someone turns into', () => {
  const who = druid(5, FORMS);
  const before = start([`${who} C3`], ['zombie K9'], who);
  const { state, events } = take(before, 'shape:wolf');
  const end = declining(calmly(state, find(state, 'end-turn')));
  const text = readableLog([...before.opening, ...events, ...end.events]);
  assert.match(text, /takes the form of a Wolf/);
});
