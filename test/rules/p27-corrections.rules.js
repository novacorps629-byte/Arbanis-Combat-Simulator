// The faults found when the spells of levels 6 to 9 (P27) were checked against the SRD 5.2.1 a
// second time. Page numbers are from the SRD.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, createFight, legalOptions, observe, viewOf, whyNot } from '../../src/rules/fight.js';
import { content, onTurnOf } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, formulas, has, ids, later, lost, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const holds = (state, id = 'mage') => state.characters[id].state.concentration ?? null;
const marks = (state, id, label) => state.encounter.marks.filter((m) => m.on === id && m.label === label);
const zone = (state, label) => state.encounter.zones.find((z) => z.label === label);
const starting = (state, start) => { const id = ids(state).find((x) => x.startsWith(start)); if (!id) assert.fail(`${start}: ${ids(state).filter((x) => x.startsWith('spell:')).join()}`); return id; };
/** Puts a creature somewhere on its own turn, and lets it end that. */
const standAt = (state, id, x, y) => later(state, id, (_, get) => { get(id).position = { x, y }; });
/** A caster with an area around it, as if a rival had cast it. */
const guarded = (level, around, spells, foes, change) => {
  mage(level, ...spells);
  const rival = hero('wizard', 17, { name: 'rival', wanted: ['fire-bolt', 'globe-of-invulnerability', 'antimagic-field'] });
  const start = scene(['mage C3', 'cleric C6'], [`${rival} H3`, ...foes], rival, change);
  const slots = around === 'globe-of-invulnerability' ? { slot_level: 9 } : {};
  return take(start, starting(start, `spell:${around}`), { change: slots }).state;
};
const sheltered = (copy, get) => { for (const id of ['rival']) { get(id); copy.characters[id].state.hp.current = 60; } };

test('a Globe of Invulnerability and an Antimagic Field stop Power Words and Maze too (pages 109 and 136)', () => {
  for (const around of ['globe-of-invulnerability', 'antimagic-field']) {
    const up = later(guarded(17, around, ['power-word-stun', 'maze', 'power-word-kill'], [], sheltered), 'mage');
    const stunned = take(up, 'spell:power-word-stun:rival').state;
    assert.ok(!has(stunned, 'rival', 'stunned'), around);
    const lostOne = take(up, 'spell:maze:rival').state;
    assert.ok(at(lostOne, 'rival').position, around);
    assert.equal(marks(lostOne, 'rival', 'Maze').length, 0);
    // A globe of level 9 stops spells of level 8 and lower, and nothing of level 9.
    const killed = take(up, 'spell:power-word-kill:rival').state;
    assert.equal(viewOf(killed, 'rival').hp > 0, around === 'antimagic-field', around);
  }
});

test('healing magic doesn’t reach into an Antimagic Field either (page 109)', () => {
  mage(17, 'mass-heal', 'power-word-heal', 'antimagic-field');
  const start = scene(['mage C3', 'fighter K3', 'ranger D8'], ['ogre S9'], 'mage', (copy) => { copy.characters.fighter.state.hp.current = 3; copy.characters.fighter.state.conditions = ['poisoned']; });
  const up = take(start, 'spell:antimagic-field').state;
  // Somebody else's field, with the fighter in it.
  const field = later(up, 'mage', (copy, get) => {
    const z = zone(copy, 'Antimagic Field');
    Object.assign(z, { by: 'ogre', concentration: false });
    get('ogre').position = { x: 12, y: 2 };
    copy.characters.mage.state.concentration = null;
  });
  for (const spell of ['mass-heal', 'power-word-heal']) {
    const option = legalOptions(field).find(({ id }) => id.startsWith(`spell:${spell}`));
    const healed = take(field, option, { change: { targets: ['fighter'] } }).state;
    assert.equal(viewOf(healed, 'fighter').hp, 3, spell);
    assert.ok(has(healed, 'fighter', 'poisoned'), spell);
  }
});

test('Disintegrate reaches 60 feet, ends a Wall of Force, and makes a hole in a cage (pages 124, 134 and 172)', () => {
  mage(17, 'forcecage', 'disintegrate');
  const cage = scene(['mage E3'], ['ogre D9', 'bandit T9'], 'mage', (copy, get) => {
    tough('ogre')(copy, get);
    copy.characters.mage.state.inventory.push({ id: 'ruby-dust', item: 'ruby-dust', qty: 1, equipped: false, attuned: false, base: null });
  });
  const bars = legalOptions(cage).find(({ id, action }) => id.startsWith('spell:forcecage') && action.word === 'cage');
  const shut = later(take(cage, bars).state, 'ogre');
  const { x } = zone(shut, 'Forcecage').point;
  const out = (state) => legalOptions(state).some(({ to }) => to && to.charCodeAt(0) - 65 >= x + 4);
  assert.ok(!out(shut));
  const mine = later(shut, 'mage');
  const ray = legalOptions(mine).find(({ action }) => action.spell === 'disintegrate' && action.zone);
  const holed = later(take(mine, ray).state, 'ogre');
  assert.ok(zone(holed, 'Forcecage'), 'only a 10-foot Cube of it is gone');
  assert.ok(out(holed), 'and there is a way out');
  const far = later(shut, 'mage', (_, get) => { get('mage').position = { x: 19, y: 11 }; });
  assert.ok(whyNot(far, { ...ray, who: 'mage' }).length, 'too far away');

  mage(17, 'wall-of-force', 'disintegrate');
  const open = scene(['mage C3'], ['ogre G3'], 'mage');
  const walled = take(open, starting(open, 'spell:wall-of-force')).state;
  const theirs = later(walled, 'mage');
  const end = legalOptions(theirs).find(({ action }) => action.spell === 'disintegrate' && action.zone);
  assert.equal(zone(take(theirs, end).state, 'Wall of Force'), undefined, '"A Disintegrate spell destroys the wall instantly"');
});

test('Flesh to Stone: stone for good once it has been kept up for its whole minute (page 133)', () => {
  mage(11, 'flesh-to-stone');
  let now = take(scene(['mage C3', 'cleric B8'], ['ogre G3', 'ogre R11'], 'mage', tough('ogre-1', 'ogre-2')), 'spell:flesh-to-stone:ogre-1', { dice: [FAIL] }).state;
  for (let i = 0; i < 3; i++) now = take(later(now, 'ogre-1'), 'end-turn', { dice: [FAIL] }).state;
  assert.ok(has(now, 'ogre-1', 'petrified'));
  const early = later(now, 'mage', (copy) => { copy.characters.mage.state.concentration = null; });
  assert.ok(!has(take(early, 'end-turn').state, 'ogre-1', 'petrified'), 'not when it is let go of before that');
  for (let i = 0; i < 12; i++) now = until(now, 'mage').state;
  assert.equal(holds(now), null, 'the minute is over');
  assert.ok(has(now, 'ogre-1', 'petrified'));
});

test('Eyebite: Panicked ends 60 feet away and out of sight (page 129)', () => {
  mage(11, 'eyebite');
  const cast = take(scene(['mage C3'], ['ogre G3', 'ogre R11'], 'mage', tough('ogre-1', 'ogre-2')), 'spell:eyebite:frightened:ogre-1', { dice: [FAIL] }).state;
  assert.ok(has(take(standAt(cast, 'ogre-1', 18, 2), 'end-turn').state, 'ogre-1', 'frightened'), 'far away in plain sight it goes on');
  const wall = {
    id: 'zone-90', label: 'Wall', spell: 'wall-of-stone', by: 'cleric', opaque: true,
    segments: [{ from: { x: 12, y: 0 }, to: { x: 12, y: 12 } }],
  };
  const behind = standAt(cast, 'ogre-1', 18, 2);
  const shape = take(scene([`${mage(11, 'wall-of-stone')} C3`], ['ogre G3'], 'mage'), 'end-turn').state;
  assert.ok(shape);
  behind.encounter.zones.push(engine.ZoneSchema ? engine.ZoneSchema.parse({ ...wall, area: { shape: 'cube', size: 5, width: 5 }, point: null, save: null, damage: [], conditions: [], triggers: [], saved: [], ends: null }) : wall);
  assert.ok(!has(take(behind, 'end-turn').state, 'ogre-1', 'frightened'));
});

test('Sunbeam: a mote of sunlight above its caster for as long as the spell lasts (page 166)', () => {
  mage(11, 'sunbeam');
  const start = scene(['mage C3'], ['vampire F3', 'ogre L9'], 'mage', tough('vampire', 'ogre'));
  const up = take(start, starting(start, 'spell:sunbeam'), { dice: [MAKE] }).state;
  const [light] = observe(up, 'left').ground.lights;
  assert.deepEqual([light.bright, light.dim, light.sun], [30, 60, true]);
  const burnt = until(up, 'vampire');
  assert.equal(lost(burnt.events, 'vampire'), 20, 'its Sunlight weakness');
  const over = take(later(up, 'mage', (copy) => { copy.characters.mage.state.concentration = null; }), 'end-turn').state;
  assert.equal(observe(over, 'left').ground.lights?.length ?? 0, 0);
});

test('Conjure Celestial does something to a creature only once a turn, healing as it appears too (page 118)', () => {
  mage(13, 'conjure-celestial');
  const start = scene(['mage C3', 'fighter D3'], ['ogre L9'], 'mage', (copy) => { copy.characters.fighter.state.hp.current = 1; });
  const cast = take(start, starting(start, 'spell:conjure-celestial')).state;
  assert.ok(viewOf(cast, 'fighter').hp > 1);
  assert.ok(zone(cast, 'Conjure Celestial').saved.includes('fighter'));
});

test('Reverse Gravity: only whoever has something fixed beside it makes a save (page 159)', () => {
  mage(13, 'reverse-gravity');
  const state = scene(['mage A1'], ['ogre N3', 'ogre N7'], 'mage', tough('ogre-1', 'ogre-2'));
  const change = { area: { point: { x: 14, y: 6 } } };
  const plain = take(state, 'spell:reverse-gravity', { change });
  assert.equal(only(plain.events, 'save').length, 0);
  assert.deepEqual(['ogre-1', 'ogre-2'].map((id) => at(plain.state, id).altitude), [100, 100]);
  const rock = later(state, 'mage', (copy) => { copy.encounter.map.blocked.push({ x: 12, y: 2 }); });
  const held = take(rock, 'spell:reverse-gravity', { change, dice: [MAKE] });
  assert.deepEqual(only(held.events, 'save').map(({ who }) => who), ['ogre-1']);
  assert.deepEqual(['ogre-1', 'ogre-2'].map((id) => at(held.state, id).altitude), [0, 100]);
});

const before = (level, spell, { left = [], right = ['ogre K5'], carry, others = [], map = 'open-field-20x12' } = {}) => {
  mage(level, spell, ...others);
  const profiles = new Map(content.profiles).set('ready', { rules: [{ if: 'before-fight', do: spell, strength: 'always', on: true }] });
  const from = { ...content, profiles };
  const member = (text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] });
  const sides = [{ name: 'left', members: [{ ...member('mage E5'), profile: 'ready', ...(carry ? { carry } : {}) }, ...left.map(member)] }, { name: 'right', members: right.map(member) }];
  return { state: createFight({ id: 'test', map, sides }, from, 1), from };
};

test('a simulacrum takes its turn right after its caster, and can’t cast Simulacrum (page 162)', () => {
  const { state, from } = before(13, 'simulacrum', { left: ['fighter F5'], carry: { 'powdered-ruby': 2 } });
  const copy = state.encounter.combatants.find(({ simulacrum }) => simulacrum);
  const { order } = state.encounter;
  assert.equal(order[(order.indexOf('mage') + 1) % order.length], copy.id);
  assert.equal(copy.initiative, at(state, 'mage').initiative);
  const own = onTurnOf(state, 'mage', (all, get) => { get('mage').simulacrum = { of: 'mage', by: 'fighter' }; }, from);
  assert.throws(() => engine.applyEncounterAction({ ...own.encounter, round: 0, order: [] }, { type: 'cast', id: 'mage', spell: 'simulacrum', targets: ['fighter'], slot_level: 7 }, context(own), {}), /simulacrum/);
});

test('Animal Shapes leaves three scores as they are, and its target can end it (page 108)', () => {
  mage(15, 'animal-shapes');
  const wizard = hero('wizard', 13, { name: 'wizard-13', wanted: ['fire-bolt'] });
  const state = scene(['mage C3', `${wizard} D3`], ['ogre L3'], 'mage');
  const option = legalOptions(state).find(({ id, target }) => id.startsWith('spell:animal-shapes') && target === wizard);
  const shaped = later(take(state, option, { change: { form: 'giant-scorpion' } }).state, wizard);
  const [own, now, beast] = [viewOf(state, wizard), viewOf(shaped, wizard), content.catalog.monsters['giant-scorpion']];
  for (const a of ['int', 'wis', 'cha']) assert.equal(now.modifiers[a], own.modifiers[a], a);
  assert.equal(now.modifiers.str, Math.floor((beast.abilities.str - 10) / 2));
  assert.ok(!ids(shaped).some((id) => id.startsWith('spell:')), 'it can’t cast spells');
  const back = take(shaped, 'shape:own').state;
  assert.equal(viewOf(back, wizard).temp_hp, 0);
  assert.equal(at(back, wizard).used.bonus_action, true);
  assert.equal(viewOf(back, wizard).armor_class, own.armor_class);
});

test('Antimagic Field: time goes on for what it suppresses, and forms and Mage Armor are suppressed too (page 109)', () => {
  mage(17, 'antimagic-field', 'mage-armor');
  const druid = hero('druid', 17, { name: 'shaper', wanted: ['bless', 'animal-shapes', 'mage-armor'] });
  const state = scene(['mage D5', 'fighter D11', `${druid} B11`], ['ogre S9'], 'mage', (copy) => {
    copy.characters.fighter.state.lasting = [{ spell: 'aid', slot_level: 2 }, { spell: 'heroes-feast', slot_level: 6, rolled: 9 }];
  });
  const plain = viewOf(state, 'fighter');
  const shaping = later(take(state, 'spell:antimagic-field').state, druid);
  const shape = legalOptions(shaping).find(({ id, target }) => id.startsWith('spell:animal-shapes') && target === 'fighter');
  let now = take(shaping, shape, { change: { form: 'giant-scorpion' } }).state;
  now = later(now, 'fighter', (copy, get) => {
    copy.characters.fighter.state.hp.temp = 7;
    copy.encounter.marks.push({ ...structuredClone(marks(copy, 'fighter', 'Animal Shapes')[0]), kind: 'modifier', label: 'Bless', level: 1, by: druid, modifier: engine.ModifierSchema?.parse({ dice: '1d4', rolls: ['attack'] }) ?? { dice: '1d4', rolls: ['attack'], sign: 'add', speed: 0, ac: 0, bonus: 0 }, ends: { at: 'start', of: druid, count: 2, skip_current: false }, concentration: false });
    get('fighter').position = { x: 4, y: 4 };
  });
  const into = take(now, 'end-turn').state;
  const inside = viewOf(into, 'fighter');
  assert.equal(inside.temp_hp, 0);
  assert.equal(inside.armor_class, plain.armor_class, 'its own form');
  assert.equal(inside.max_hp, plain.max_hp - 5, 'without Aid, and with the Heroes’ Feast that is Instantaneous');
  const { suppressed } = at(into, 'fighter');
  assert.ok(suppressed.marks.some(({ label }) => label === 'Bless'));
  let next = into;
  for (let i = 0; i < 2; i++) next = until(next, druid).state;
  assert.ok(!at(next, 'fighter').suppressed.marks.some(({ label }) => label === 'Bless'), 'its time is up');
  const out = take(standAt(next, 'fighter', 3, 10), 'end-turn').state;
  const again = viewOf(out, 'fighter');
  assert.equal(again.temp_hp, 7, 'the form is back, with what was left');
  assert.equal(out.characters.fighter.state.shape.source, 'animal-shapes');
  assert.equal(marks(out, 'fighter', 'Bless').length, 0);
  assert.equal(again.max_hp, plain.max_hp);
});

/** Prone, six fissures, into one of them, and 50 feet deep. */
const FALLS = [[20, 1], [6, 6], [20, 1], [10, 5]];
test('Earthquake: whoever falls into a fissure has to climb out of it (page 127)', () => {
  mage(15, 'earthquake');
  const state = scene(['mage A1'], ['ogre S11'], 'mage', tough('ogre'));
  const cast = take(state, starting(state, 'spell:earthquake'), { change: { area: { point: { x: 30, y: 20 } } }, dice: [MAKE] }).state;
  const found = take(cast, 'end-turn', { dice: FALLS }).state;
  assert.equal(marks(found, 'ogre', 'Fissure').length, 1, 'it has fallen in');
  const [pit] = marks(found, 'ogre', 'Fissure');
  assert.equal(pit.modifier.speed_zero, true);
  let now = found;
  let turns = 0;
  while (marks(now, 'ogre', 'Fissure').length && turns < 30) {
    if (now.encounter.order[now.encounter.turn] === 'ogre') assert.ok(!legalOptions(now).some(({ to }) => to), 'nowhere to go down there');
    now = until(take(now, 'end-turn').state, 'ogre').state;
    turns++;
  }
  assert.ok(turns >= 1 && turns < 30);
});

test('Mind Blank takes an action, so it can be cast in a fight, and before it (page 149)', () => {
  mage(15, 'mind-blank');
  const state = scene(['mage C3', 'fighter D3'], ['ogre L3'], 'mage');
  const cast = take(state, 'spell:mind-blank:fighter').state;
  assert.equal(at(cast, 'mage').used.action, true);
  assert.ok(viewOf(cast, 'fighter').condition_immunities.includes('charmed'));
  assert.ok(marks(before(15, 'mind-blank', { left: ['fighter F5'] }).state, 'fighter', 'Mind Blank').length === 1);
});

test('Tsunami: 1d10 less each turn, and there until the sixth (page 171)', () => {
  const { state } = before(15, 'tsunami', { right: ['ogre H5', 'ogre H8'] });
  let now = state;
  const left = [];
  for (let i = 0; i < 7 && zone(now, 'Tsunami'); i++) {
    const turn = until(now, 'mage');
    now = turn.state;
    left.push(zone(now, 'Tsunami')?.count ?? 'over');
  }
  assert.deepEqual(left.slice(-3), [4, 5, 'over'].slice(-3));
  assert.ok(left.includes(5), left.join());
});

test('Mass Heal ends conditions only on whoever it heals (page 147)', () => {
  mage(17, 'mass-heal');
  const state = scene(['mage C3', 'fighter D3', 'cleric D5'], ['ogre L3'], 'mage', (copy) => {
    copy.characters.fighter.state.conditions = ['blinded'];
    copy.characters.cleric.state.conditions = ['blinded'];
    copy.characters.cleric.state.hp.current = 1;
  });
  const option = legalOptions(state).find(({ id }) => id.startsWith('spell:mass-heal'));
  assert.deepEqual(option.action.targets, ['cleric'], 'and is only suggested for those');
  const healed = take(state, option, { change: { targets: ['cleric', 'fighter'] } }).state;
  assert.ok(!has(healed, 'cleric', 'blinded'));
  assert.ok(has(healed, 'fighter', 'blinded'));
});

test('Prismatic Wall: Dispel Magic and Antimagic Field do nothing to it, it sheds light, and only who sees it is Blinded (page 155)', () => {
  mage(17, 'prismatic-wall', 'dispel-magic');
  const state = scene(['mage C3', 'fighter D8'], ['ogre M5', 'ogre S11'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:prismatic-wall:straight', { change: { wall: { from: { x: 9, y: 0 }, to: { x: 9, y: 11 } } } }).state;
  const wall = zone(cast, 'Prismatic Wall');
  assert.ok(!legalOptions(later(cast, 'mage')).some(({ action }) => action.spell === 'dispel-magic' && action.zone === wall.id));
  const { lights } = observe(cast, 'left').ground;
  assert.ok(lights.length && lights.every(({ bright, dim }) => bright === 100 && dim === 200));
  assert.ok(has(until(cast, 'ogre-1', { dice: [FAIL] }).state, 'ogre-1', 'blinded'));
  // Something solid between them.
  const hidden = later(cast, 'mage', (copy) => {
    copy.encounter.zones.push({ ...structuredClone(wall), id: 'zone-90', label: 'Stone', spell: 'wall-of-stone', unique: undefined, light: undefined, close: undefined, segments: [{ from: { x: 11, y: 0 }, to: { x: 11, y: 12 } }] });
  });
  assert.ok(!has(until(hidden, 'ogre-1', { dice: [FAIL] }).state, 'ogre-1', 'blinded'));
});

test('Storm of Vengeance is round, and its wind blows fog away from the fifth turn on (page 165)', () => {
  mage(17, 'storm-of-vengeance');
  const start = scene(['mage A1', 'cleric C6'], ['ogre S11'], 'mage', tough('ogre'));
  const round = take(start, starting(start, 'spell:storm-of-vengeance'), { change: { area: { point: { x: 59, y: -3 } } }, dice: [MAKE] }).state;
  const { squares } = zone(round, 'Storm of Vengeance');
  assert.ok(!squares.some(({ x, y }) => x === 0 && y === 11) && squares.some(({ x, y }) => x === 19 && y === 11));
  const cast = take(start, starting(start, 'spell:storm-of-vengeance'), { dice: [MAKE] }).state;
  const foggy = (count) => later(cast, 'ogre', (copy) => {
    const storm = zone(copy, 'Storm of Vengeance');
    storm.count = count;
    copy.encounter.zones.push({ ...structuredClone(storm), id: 'zone-90', label: 'Fog Cloud', spell: 'fog-cloud', by: 'ogre', unique: undefined, gas: true, concentration: false, squares: [{ x: 5, y: 5 }] });
    copy.characters.mage.state.concentration = 'Storm of Vengeance';
    copy.characters.mage.state.hp.current = null;
  });
  assert.ok(zone(until(foggy(2), 'mage').state, 'Fog Cloud'));
  assert.equal(zone(until(foggy(4), 'mage').state, 'Fog Cloud'), undefined);
});

test('True Polymorph changes the creature type, Polymorph doesn’t (pages 153 and 170)', () => {
  const friend = hero('fighter', 12);
  mage(17, 'true-polymorph', 'polymorph');
  const state = scene(['mage C3', `${friend} D3`], ['ogre G3'], 'mage');
  const typeOf = (now, id) => engine.creatureTypeOf(context(now), at(now, id));
  const cast = (spell, target, form) => take(state, legalOptions(state).find((o) => o.id.startsWith(`spell:${spell}`) && o.target === target), { change: { form }, dice: [FAIL] }).state;
  assert.equal(typeOf(cast('true-polymorph', friend, 'troll'), friend), 'Giant');
  assert.equal(typeOf(cast('true-polymorph', 'ogre', 'rat'), 'ogre'), 'Beast');
  assert.equal(typeOf(cast('polymorph', friend, 'mammoth'), friend), 'Humanoid');
  assert.equal(typeOf(cast('polymorph', 'ogre', 'rat'), 'ogre'), 'Giant');
});
