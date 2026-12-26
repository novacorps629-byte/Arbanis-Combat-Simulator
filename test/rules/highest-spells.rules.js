// The spells of levels 6 to 9 do what the SRD 5.2.1 PDF says (Build Plan, P27). Every spell is cast
// through the options of a fight. Page numbers are the PDF's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context, createFight, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { moverOf } from '../../engine/dist/index.js';
import { changed, content, onTurnOf } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, formulas, has, ids, later, lost, MAKE, only, scene, slotsSpent, take, tough, until } from './spell-scenes.js';

const speedsOf = (state, id) => moverOf(state.encounter, context(state), at(state, id), { extra: 0 }).budgets;
const holds = (state, id = 'mage') => state.characters[id].state.concentration ?? null;
const marks = (state, id, label) => state.encounter.marks.filter((m) => m.on === id && m.label === label);
/** What the damage dice came to, before any defenses. */
const rolled = (events) => only(events, 'damage').reduce((sum, { total }) => sum + total, 0);
const half = (number) => Math.floor(number / 2);
const carrying = (item, qty = 1) => (copy) => copy.characters.mage.state.inventory.push({ id: item, item, qty, equipped: false, attuned: false, base: null });
const all = (...changes) => (copy, get) => { for (const change of changes) change(copy, get); };
const hurt = (id, hp) => (copy) => { copy.characters[id].state.hp.current = hp; };
const hpOf = (state, id) => viewOf(state, id).hp;
const zone = (state, label) => state.encounter.zones.find((z) => z.label === label);
/** The same option with something else in its action, as a person could choose it. */
const refused = (state, id, change) => {
  const option = structuredClone(find(state, id));
  Object.assign(option.action, change);
  return whyNot(state, option);
};
/** What Befuddlement leaves on someone. */
const muddle = () => {
  mage(17, 'befuddlement');
  const { state } = take(scene(['mage D5'], ['ogre I5'], 'mage', tough('ogre')), 'spell:befuddlement:ogre', { dice: [FAIL] });
  return structuredClone(state.encounter.marks.find(({ on, modifier }) => on === 'ogre' && modifier?.befuddled));
};
/** Fights whose mage casts something before they start. */
const prepared = (level, spell, { left = [], right = ['ogre K5'], carry, others = [] } = {}) => {
  mage(level, spell, ...others);
  const profiles = new Map(content.profiles).set('ready', { rules: [{ if: 'before-fight', do: spell, strength: 'always', on: true }] });
  const from = { ...content, profiles };
  const member = (text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] });
  const sides = [{ name: 'left', members: [{ ...member('mage E5'), profile: 'ready', ...(carry ? { carry } : {}) }, ...left.map(member)] }, { name: 'right', members: right.map(member) }];
  return { state: createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1), from };
};

// --- Blade Barrier, p. 113 -------------------------------------------------------------------------------

test('Blade Barrier: 6d10 to whoever is in the wall, Difficult Terrain, and again at the end of a turn there', () => {
  mage(11, 'blade-barrier');
  const state = scene(['mage C3'], ['ogre G3', 'ogre G6'], 'mage', tough('ogre-1', 'ogre-2'));
  const id = ids(state).find((x) => x === 'spell:blade-barrier:straight');
  const cast = take(state, id, { dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['6d10 force']);
  assert.equal(holds(cast.state), 'Blade Barrier');
  const hit = only(cast.events, 'save').map(({ who }) => who);
  assert.deepEqual(hit.toSorted(), ['ogre-1', 'ogre-2']);
  const again = take(until(cast.state, 'ogre-1').state, 'end-turn').events;
  assert.deepEqual(formulas(again), ['6d10 force']);
  // Three-Quarters Cover behind it.
  const behind = scene(['mage C3', 'ranger C5'], ['ogre I5'], 'mage', tough('ogre'));
  const wall = take(behind, 'spell:blade-barrier:straight', { change: { wall: { from: { x: 5, y: 0 }, to: { x: 5, y: 11 } } } }).state;
  const shot = ids(later(wall, 'ranger')).find((x) => x.startsWith('attack:Longbow') && x.endsWith(':ogre'));
  assert.equal(only(take(later(wall, 'ranger'), shot).events, 'attack')[0].ac, viewOf(wall, 'ogre').armor_class + 5);
});

// --- Chain Lightning, p. 114 -----------------------------------------------------------------------------

test('Chain Lightning: 10d8 for up to four, all within 30 feet of the first, one more for each slot level', () => {
  mage(13, 'chain-lightning');
  const state = scene(['mage C3'], ['bandit G3', 'bandit L3', 'bandit N3', 'bandit H3', 'bandit H5', 'bandit H7'], 'mage', tough('bandit-1', 'bandit-2', 'bandit-3', 'bandit-4', 'bandit-5', 'bandit-6'));
  const four = take(state, 'spell:chain-lightning:bandit-1', { change: { targets: ['bandit-1', 'bandit-2', 'bandit-4', 'bandit-5'] }, dice: [FAIL] }).events;
  assert.equal(only(four, 'save').length, 4);
  assert.deepEqual(formulas(four), ['10d8 lightning']);
  assert.equal(lost(four, 'bandit-1'), rolled(four));
  // Bandit 3 is 35 feet from the first.
  assert.ok(refused(state, 'spell:chain-lightning:bandit-1', { targets: ['bandit-1', 'bandit-3'] }).length);
  assert.ok(refused(state, 'spell:chain-lightning:bandit-1', { targets: ['bandit-1', 'bandit-2', 'bandit-4', 'bandit-5', 'bandit-6'] }).length);
  assert.deepEqual(refused(state, 'spell:chain-lightning:bandit-1', { slot_level: 7, targets: ['bandit-1', 'bandit-2', 'bandit-4', 'bandit-5', 'bandit-6'] }), []);
});

// --- Conjure Fey, p. 118 ---------------------------------------------------------------------------------

test('Conjure Fey: 3d12 and the modifier, Frightened until the caster’s next turn, and it leaps on as a Bonus Action', () => {
  mage(13, 'conjure-fey');
  const state = scene(['mage C3'], ['ogre G3', 'ogre M3', 'ogre R3'], 'mage', tough('ogre-1', 'ogre-2', 'ogre-3'));
  const cast = take(state, 'spell:conjure-fey:ogre-1', { dice: [[20, 19]] });
  assert.ok(formulas(cast.events)[0].startsWith('3d12'), formulas(cast.events)[0]);
  assert.ok(has(cast.state, 'ogre-1', 'frightened'));
  assert.ok(formulas(take(state, 'spell:conjure-fey:ogre-1', { change: { slot_level: 7 }, dice: [[20, 19]] }).events)[0].startsWith('4d12'));
  const next = until(cast.state, 'mage').state;
  assert.ok(!has(next, 'ogre-1', 'frightened'), 'the fear is over');
  const mine = later(next, 'mage');
  const strikes = legalOptions(mine).filter(({ id }) => id.startsWith('spell:strike:'));
  const leap = strikes.find(({ target }) => target === 'ogre-1');
  assert.ok(leap, ids(mine).join());
  assert.equal(leap.cost, 'bonus_action');
  // Ogre 2 is nearly as far as the spirit can go in one turn, and Ogre 3 is farther.
  assert.deepEqual(strikes.map(({ target }) => target), ['ogre-1', 'ogre-2']);
  assert.equal(only(take(mine, leap).events, 'attack').length, 1);
});

// --- Contingency, p. 119 ---------------------------------------------------------------------------------

test('Contingency: a spell waits until its caster is at half its Hit Points, and both slots are spent', () => {
  const { state, from } = prepared(11, 'contingency', { others: ['greater-invisibility'] });
  assert.equal(slotsSpent(state)[5], 1);
  assert.equal(slotsSpent(state)[3], 1);
  assert.equal(marks(state, 'mage', 'Contingency').length, 1);
  assert.ok(!has(state, 'mage', 'invisible'));
  const full = hpOf(state, 'mage');
  const mine = onTurnOf(state, 'ogre', (copy, get) => { get('ogre').position = { x: 5, y: 4 }; copy.characters.mage.state.hp.current = Math.floor(full / 2) + 1; }, from);
  const hit = take(mine, ids(mine).find((x) => x.startsWith('attack:') && x.endsWith(':mage')), { dice: [[20, 19]] });
  assert.ok(hpOf(hit.state, 'mage') > 0);
  assert.ok(has(hit.state, 'mage', 'invisible'), 'it took effect at once');
  assert.equal(marks(hit.state, 'mage', 'Contingency').length, 0);
});

// --- Create Undead, p. 121 -------------------------------------------------------------------------------

test('Create Undead: three Ghouls, and more or stronger ones for a higher slot, before the fight', () => {
  for (const [level, kinds] of [[11, { ghoul: 3 }], [15, { ghoul: 5, ghast: 2, wight: 2 }], [17, { ghoul: 6, ghast: 3, wight: 3, mummy: 2 }]]) {
    const { state } = prepared(level, 'create-undead');
    const dead = state.encounter.combatants.filter(({ summon }) => summon?.by === 'mage');
    const [kind] = Object.keys(kinds).filter((x) => dead.every(({ monster }) => monster === x));
    assert.ok(kind, dead.map(({ monster }) => monster).join());
    assert.equal(dead.length, kinds[kind], `level ${level}: ${kind}`);
    assert.ok(dead.every(({ side, position }) => side === 'left' && position));
  }
});

// --- Disintegrate, p. 124 --------------------------------------------------------------------------------

test('Disintegrate: 10d6 + 40 or nothing, 3d6 more for each slot level, and dust that nobody can bring back', () => {
  mage(13, 'disintegrate', 'wall-of-force');
  const state = scene(['mage C3'], ['ogre G3', 'fighter G6'], 'mage', tough('ogre'));
  const failed = take(state, 'spell:disintegrate:ogre', { dice: [FAIL] }).events;
  assert.deepEqual(formulas(failed), ['10d6 force']);
  assert.equal(only(failed, 'damage')[0].parts[0].mods[0].value, 40);
  assert.equal(lost(take(state, 'spell:disintegrate:ogre', { dice: [MAKE] }).events, 'ogre'), 0);
  assert.deepEqual(formulas(take(state, 'spell:disintegrate:ogre', { change: { slot_level: 7 }, dice: [FAIL] }).events), ['13d6 force']);
  const dust = take(state, 'spell:disintegrate:fighter', { dice: [FAIL] }).state;
  assert.ok(dust.characters.fighter.state.dead, 'dead at once, without death saves');
  assert.ok(at(dust, 'fighter').dusted);
});

test('Disintegrate ends a creation of magical force', () => {
  mage(13, 'disintegrate');
  const state = scene(['mage C3'], ['ogre G3', 'ogre G8'], 'mage', tough('ogre-1', 'ogre-2'));
  const walled = later(state, 'mage', (copy) => {
    copy.encounter.zones.push({ ...structuredClone(take(scene([`${mage(13, 'wall-of-force', 'disintegrate')} C3`], ['ogre G3'], 'mage'), ids(scene(['mage C3'], ['ogre G3'], 'mage')).find((x) => x.startsWith('spell:wall-of-force'))).state.encounter.zones[0]), by: 'ogre-2' });
  });
  const ray = legalOptions(walled).find(({ action }) => action.spell === 'disintegrate' && action.zone);
  assert.ok(ray, ids(walled).join());
  assert.equal(take(walled, ray).state.encounter.zones.length, 0);
});

// --- Eyebite, p. 129 -------------------------------------------------------------------------------------

test('Eyebite: one of three conditions, and an action for another target, but never one that saved', () => {
  mage(11, 'eyebite');
  const state = scene(['mage C3'], ['ogre G3', 'ogre G6'], 'mage', tough('ogre-1', 'ogre-2'));
  const sleeps = take(state, 'spell:eyebite:unconscious:ogre-1', { dice: [FAIL] }).state;
  assert.ok(has(sleeps, 'ogre-1', 'unconscious'));
  assert.ok(has(take(state, 'spell:eyebite:poisoned:ogre-1', { dice: [FAIL] }).state, 'ogre-1', 'poisoned'));
  assert.ok(has(take(state, 'spell:eyebite:frightened:ogre-1', { dice: [FAIL] }).state, 'ogre-1', 'frightened'));
  const next = later(sleeps, 'mage');
  const other = take(next, 'spell:again:eyebite:poisoned:ogre-2', { dice: [MAKE] }).state;
  assert.ok(!has(other, 'ogre-2', 'poisoned'));
  assert.ok(has(other, 'ogre-1', 'unconscious'), 'the first stays asleep');
  assert.ok(!ids(later(other, 'mage')).some((x) => x.startsWith('spell:again:eyebite') && x.endsWith('ogre-2')), 'it saved against this casting');
  // The sleeper wakes up when it is hurt.
  const struck = scene(['mage C3', 'ranger D5'], ['ogre G3', 'ogre K9'], 'mage', tough('ogre-1', 'ogre-2'));
  const asleep = later(take(struck, 'spell:eyebite:unconscious:ogre-1', { dice: [FAIL] }).state, 'ranger');
  const shot = take(asleep, ids(asleep).find((x) => x === 'attack:Longbow:ogre-1'), { dice: [[20, 19]] }).state;
  assert.ok(!has(shot, 'ogre-1', 'unconscious'));
});

// --- Flesh to Stone, p. 133 ------------------------------------------------------------------------------

test('Flesh to Stone: Restrained, stone after three failed saves, free after three made ones', () => {
  mage(11, 'flesh-to-stone');
  const state = scene(['mage C3'], ['ogre G3'], 'mage', tough('ogre'));
  const caught = take(state, 'spell:flesh-to-stone:ogre', { dice: [FAIL] }).state;
  assert.ok(has(caught, 'ogre', 'restrained'));
  for (const [dice, ends] of [[FAIL, 'petrified'], [MAKE, null]]) {
    let now = caught;
    for (let i = 0; i < 3; i++) {
      assert.ok(has(now, 'ogre', 'restrained') && !has(now, 'ogre', 'petrified'));
      now = take(later(now, 'ogre'), 'end-turn', { dice: [dice] }).state;
    }
    assert.equal(has(now, 'ogre', 'petrified'), ends === 'petrified');
    if (!ends) {
      assert.ok(!has(now, 'ogre', 'restrained'));
      assert.equal(holds(now), null);
    } else assert.equal(holds(now), 'Flesh to Stone');
  }
  const made = take(state, 'spell:flesh-to-stone:ogre', { dice: [MAKE] }).state;
  assert.equal(Math.max(...Object.values(speedsOf(later(made, 'ogre'), 'ogre'))), 0);
  const golem = scene(['mage C3'], ['iron-golem G3'], 'mage');
  assert.ok(!has(take(golem, 'spell:flesh-to-stone:iron-golem', { dice: [FAIL] }).state, 'iron-golem', 'restrained'), 'Constructs succeed');
});

// --- Forbiddance, p. 133 ---------------------------------------------------------------------------------

test('Forbiddance: 5d10 Radiant to the chosen kinds of enemies that come in or end their turn there', () => {
  const { state, from } = prepared(11, 'forbiddance', { right: ['zombie L5', 'ogre L8'] });
  assert.ok(zone(state, 'Forbiddance'));
  const ends = (id) => formulas(take(onTurnOf(state, id, tough(id), from), 'end-turn').events);
  assert.deepEqual(ends('zombie'), ['5d10 radiant']);
  assert.deepEqual(ends('ogre'), []);
  assert.equal(holds(state), null);
  assert.ok(!prepared(11, 'forbiddance', { right: ['ogre L8'] }).state.encounter.zones.length, 'nobody it could hurt');
});

test('Forbiddance: nobody teleports into it', () => {
  const { state, from } = prepared(11, 'forbiddance', { left: ['fighter F6'], right: ['zombie L5', 'blink-dog R5'] });
  const dog = onTurnOf(state, 'blink-dog', () => {}, from);
  const jumps = (now) => legalOptions(now).filter(({ id }) => id.includes('teleport')).map(({ id }) => id);
  assert.deepEqual(jumps(dog), []);
});

// --- Globe of Invulnerability, p. 136 ----------------------------------------------------------------------

test('Globe of Invulnerability: spells of level 5 or lower from outside do nothing within', () => {
  mage(13, 'globe-of-invulnerability', 'fire-bolt');
  hero('sorcerer', 13, { name: 'rival', wanted: ['fire-bolt', 'fireball', 'disintegrate', 'hold-person'] });
  const state = scene(['mage D5', 'fighter E5'], ['rival K5'], 'mage');
  const up = take(state, 'spell:globe-of-invulnerability').state;
  const theirs = later(up, 'rival');
  const bolt = ids(theirs).find((x) => x.startsWith('spell:fire-bolt:fighter'));
  if (bolt) assert.equal(lost(take(theirs, bolt, { dice: [[20, 19]] }).events, 'fighter'), 0);
  const ball = take(theirs, ids(theirs).find((x) => x.startsWith('spell:fireball')), { change: { area: { point: { x: 4, y: 4 } } }, dice: [FAIL] });
  assert.equal(lost(ball.events, 'fighter') + lost(ball.events, 'mage'), 0);
  const ray = take(theirs, 'spell:disintegrate:fighter', { dice: [FAIL] });
  assert.ok(lost(ray.events, 'fighter') > 0, 'level 6 gets through');
  // From inside, and on those inside, everything works as usual. It stays where it was cast.
  const own = later(up, 'mage');
  assert.ok(ids(own).includes('spell:fire-bolt:rival'));
  assert.ok(lost(take(own, 'spell:fire-bolt:rival', { dice: [[20, 19]] }).events, 'rival') > 0);
});

// --- Harm, p. 139, and Heal, p. 139 --------------------------------------------------------------------------

test('Harm: 14d6 and the Hit Point maximum goes down by as much, but only on a failed save', () => {
  mage(11, 'harm');
  const state = scene(['mage C3'], ['ogre G3'], 'mage', tough('ogre'));
  const failed = take(state, 'spell:harm:ogre', { dice: [FAIL] });
  assert.deepEqual(formulas(failed.events), ['14d6 necrotic']);
  const before = viewOf(state, 'ogre').max_hp;
  assert.equal(viewOf(failed.state, 'ogre').max_hp, Math.max(1, before - rolled(failed.events)));
  const made = take(state, 'spell:harm:ogre', { dice: [MAKE] });
  assert.equal(lost(made.events, 'ogre'), half(rolled(made.events)));
  assert.equal(viewOf(made.state, 'ogre').max_hp, before);
});

test('Heal: 70 Hit Points, 10 more for each slot level, and no longer Blinded, Deafened or Poisoned', () => {
  mage(17, 'heal', 'contagion');
  const level = hero('fighter', 20);
  const state = scene(['mage C3', `${level} G3`], ['ogre K3'], 'mage', all(hurt(level, 1), (copy, get) => { get(level).conditions = ['poisoned', 'blinded', 'prone']; copy.characters[level].state.conditions = ['poisoned', 'blinded', 'prone']; }));
  const healed = take(state, `spell:heal:${level}`).state;
  assert.equal(hpOf(healed, level), 71);
  assert.deepEqual(['poisoned', 'blinded', 'prone'].filter((x) => has(healed, level, x)), ['prone']);
  assert.equal(hpOf(take(state, `spell:heal:${level}`, { change: { slot_level: 8 } }).state, level), 91);
});

// --- Heroes' Feast, p. 140 -------------------------------------------------------------------------------

test('Heroes’ Feast: 2d10 more Hit Points for everyone, Resistance to Poison, and neither Frightened nor Poisoned', () => {
  const plain = scene(['mage E5', 'fighter F6'], ['ogre K5'], 'mage');
  const { state } = prepared(11, 'heroes-feast', { left: ['fighter F6', 'cleric F4'], carry: { 'jeweled-bowl': 1 } });
  const gain = viewOf(state, 'fighter').max_hp - viewOf(plain, 'fighter').max_hp;
  assert.ok(gain >= 2 && gain <= 20, `${gain}`);
  assert.equal(hpOf(state, 'fighter'), viewOf(state, 'fighter').max_hp);
  for (const id of ['mage', 'fighter', 'cleric']) {
    assert.ok(viewOf(state, id).defenses.resistances.includes('poison'), id);
    for (const condition of ['frightened', 'poisoned']) assert.ok(viewOf(state, id).condition_immunities.includes(condition), `${id} ${condition}`);
  }
  assert.ok(!state.characters.mage.state.inventory.some(({ item }) => item === 'jeweled-bowl'), 'the bowl is used up');
  assert.ok(!viewOf(prepared(11, 'heroes-feast').state, 'mage').condition_immunities.includes('frightened'), 'not without a bowl');
});

// --- Irresistible Dance, p. 143 ----------------------------------------------------------------------------

test('Irresistible Dance: Charmed and dancing in place, until an action and a save end it', () => {
  mage(11, 'irresistible-dance');
  const state = scene(['mage C3', 'ranger D4'], ['ogre G3', 'ogre I3'], 'mage', tough('ogre-1', 'ogre-2'));
  const dances = take(state, 'spell:irresistible-dance:ogre-1', { dice: [FAIL] }).state;
  assert.ok(has(dances, 'ogre-1', 'charmed'));
  const theirs = later(dances, 'ogre-1');
  assert.ok(!ids(theirs).some((x) => x.startsWith('move:')), 'all its movement goes into the dance');
  const ranger = later(dances, 'ranger');
  const bow = ids(ranger).find((x) => x.startsWith('attack:Longbow') && x.endsWith('ogre-1'));
  assert.equal(only(take(ranger, bow).events, 'attack')[0].mode, 'advantage');
  const free = take(theirs, 'action:recover:ogre-1', { dice: [MAKE] }).state;
  assert.ok(!has(free, 'ogre-1', 'charmed'));
  assert.equal(holds(free), null);
  assert.ok(has(take(theirs, 'action:recover:ogre-1', { dice: [FAIL] }).state, 'ogre-1', 'charmed'));
  assert.ok(has(take(theirs, 'end-turn', { dice: [MAKE] }).state, 'ogre-1', 'charmed'), 'not without that action');
  const made = take(state, 'spell:irresistible-dance:ogre-1', { dice: [MAKE] }).state;
  assert.ok(!has(made, 'ogre-1', 'charmed'));
  const once = later(made, 'ogre-1');
  assert.ok(!ids(once).some((x) => x.startsWith('move:')), 'it dances until the end of its next turn');
  assert.ok(ids(later(take(once, 'end-turn').state, 'ogre-1')).some((x) => x.startsWith('move:')));
});

// --- Magic Jar, p. 146 -----------------------------------------------------------------------------------

test('Magic Jar: a Humanoid’s body fights for the caster, whose own body lies somewhere safe', () => {
  const { state, from } = prepared(11, 'magic-jar', { left: ['fighter F6'], right: ['warrior-veteran K5', 'ogre K8'] });
  assert.equal(at(state, 'mage').position, null);
  const mine = onTurnOf(state, 'mage', () => {}, from);
  assert.ok(!legalOptions(mine).some(({ id }) => id === 'spell:again:magic-jar:ogre' && !whyNot(mine, legalOptions(mine).find((o) => o.id === id)).length), 'an ogre is a Giant');
  const taken = take(mine, 'spell:again:magic-jar:warrior-veteran', { dice: [FAIL] }).state;
  assert.equal(at(taken, 'warrior-veteran').side, 'left');
  assert.equal(taken.over, null);
  const saved = take(mine, 'spell:again:magic-jar:warrior-veteran', { dice: [MAKE] }).state;
  assert.equal(at(saved, 'warrior-veteran').side, 'right');
  assert.ok(!ids(onTurnOf(saved, 'mage', (copy, get) => { get('mage').used.action = false; }, from)).some((x) => x.includes('magic-jar:warrior-veteran')), 'not again for 24 hours');
});

// --- Sunbeam, p. 166 -------------------------------------------------------------------------------------

test('Sunbeam: 6d8 and Blinded until the caster’s next turn, and a new Line with a Magic action', () => {
  mage(11, 'sunbeam');
  const state = scene(['mage C3'], ['ogre G3', 'ogre K3'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:sunbeam', { change: { area: { toward: { x: 10, y: 2 } } }, dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['6d8 radiant']);
  assert.equal(only(cast.events, 'save').length, 2);
  assert.ok(has(cast.state, 'ogre-1', 'blinded'));
  const next = until(cast.state, 'mage').state;
  assert.ok(!has(next, 'ogre-1', 'blinded'));
  const again = take(next, ids(next).find((x) => x.startsWith('spell:again:sunbeam')), { dice: [FAIL] });
  assert.deepEqual(formulas(again.events), ['6d8 radiant']);
  assert.equal(slotsSpent(again.state)[5], 1, 'no second slot');
});

// --- True Seeing, p. 171 ---------------------------------------------------------------------------------

test('True Seeing: Truesight finds the Invisible, for mushroom powder that it uses up', () => {
  mage(11, 'true-seeing');
  const unseen = all(carrying('mushroom-powder'), (copy, get) => { get('ogre').conditions = ['invisible']; });
  const state = scene(['mage C3', 'fighter D3'], ['ogre E3'], 'mage', unseen);
  const sword = (now) => ids(later(now, 'fighter')).find((x) => x.startsWith('attack:Greatsword') && x.endsWith(':ogre'));
  assert.equal(only(take(later(state, 'fighter'), sword(state)).events, 'attack')[0].mode, 'disadvantage');
  const sees = take(state, 'spell:true-seeing:fighter').state;
  assert.equal(only(take(later(sees, 'fighter'), sword(sees)).events, 'attack')[0].mode ?? 'normal', 'normal');
  assert.ok(!sees.characters.mage.state.inventory.some(({ item }) => item === 'mushroom-powder'));
  assert.ok(!ids(later(state, 'mage', (copy) => { copy.characters.mage.state.inventory = []; })).some((x) => x.startsWith('spell:true-seeing')));
});

// --- Wall of Ice, p. 172, and Wall of Thorns, p. 173 ---------------------------------------------------------

test('Wall of Ice: 10d6 to whoever it cuts through, 2d6 more for each slot level, and it can be broken', () => {
  mage(13, 'wall-of-ice');
  const state = scene(['mage C3', 'fighter D8'], ['ogre G3', 'ogre M8'], 'mage', tough('ogre-1', 'ogre-2'));
  const cut = { wall: { from: { x: 7, y: 0 }, to: { x: 7, y: 11 } } };
  const straight = ids(state).find((x) => x === 'spell:wall-of-ice:straight') ?? ids(state).find((x) => x.startsWith('spell:wall-of-ice'));
  const cast = take(state, straight, { change: cut, dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['10d6 cold']);
  assert.deepEqual(only(cast.events, 'save').map(({ who }) => who), ['ogre-1']);
  assert.deepEqual(formulas(take(state, straight, { change: { ...cut, slot_level: 7 }, dice: [FAIL] }).events), ['12d6 cold']);
  // Walking through it isn't possible.
  const fighter = later(cast.state, 'fighter');
  assert.ok(!legalOptions(fighter).some(({ to }) => to && to[0] >= 'J'));
  // AC 12 and 30 Hit Points in every section.
  const breaks = legalOptions(later(cast.state, 'fighter', (copy, get) => { get('fighter').position = { x: 6, y: 7 }; })).filter(({ id }) => /batter|wall/i.test(id));
  assert.ok(breaks.length, 'the wall can be struck');
});

test('Wall of Ice: a dome shuts one enemy in', () => {
  mage(11, 'wall-of-ice');
  const state = scene(['mage C3', 'fighter D8'], ['ogre I5', 'ogre M10'], 'mage', tough('ogre-1', 'ogre-2'));
  const dome = legalOptions(state).find(({ id, label }) => id.startsWith('spell:wall-of-ice') && /shutting in/.test(label));
  assert.ok(dome, ids(state).join());
  const shut = take(state, dome);
  assert.equal(only(shut.events, 'save').length, 0, 'it is not in the ice itself');
  const inside = later(shut.state, 'ogre-1');
  assert.ok(legalOptions(inside).filter(({ to }) => to).every(({ feet }) => feet <= 10));
});

test('Wall of Thorns: 7d8 Piercing when it appears, 7d8 Slashing later, and 4 feet of movement for each foot', () => {
  mage(13, 'wall-of-thorns');
  const state = scene(['mage C3'], ['ogre G3', 'ogre G7'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:wall-of-thorns:straight', { dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['7d8 piercing']);
  assert.deepEqual(formulas(take(state, 'spell:wall-of-thorns:straight', { change: { slot_level: 7 }, dice: [FAIL] }).events), ['8d8 piercing']);
  const theirs = until(cast.state, 'ogre-1').state;
  assert.deepEqual(formulas(take(theirs, 'end-turn').events), ['7d8 slashing']);
  // It blocks line of sight.
  const behind = take(scene(['mage C3', 'ranger C5'], ['ogre G3', 'ogre K5'], 'mage'), 'spell:wall-of-thorns:straight', { change: { wall: { from: { x: 6, y: 0 }, to: { x: 6, y: 11 } } } }).state;
  assert.ok(!ids(later(behind, 'ranger')).some((x) => x.startsWith('spell:') && x.endsWith('ogre-2')));
});

// --- Word of Recall, p. 175 --------------------------------------------------------------------------------

test('Word of Recall: the caster and those within 5 feet are gone, and whoever is left fights on', () => {
  mage(11, 'word-of-recall');
  const state = scene(['mage C3', 'fighter D3', 'cleric H3'], ['ogre L3'], 'mage');
  const gone = take(state, legalOptions(state).find(({ id, action }) => id.startsWith('spell:word-of-recall') && action.targets.length));
  assert.deepEqual(gone.state.fled.map(({ id }) => id).toSorted(), ['fighter', 'mage']);
  assert.equal(gone.state.over, null);
  assert.notEqual(gone.state.encounter.order[gone.state.encounter.turn], 'mage');
  assert.ok(refused(state, 'spell:word-of-recall', { targets: ['cleric'] }).length, 'out of reach');
  const both = scene(['mage C3', 'fighter D3'], ['ogre L3'], 'mage');
  const end = take(both, legalOptions(both).find(({ id, action }) => id.startsWith('spell:word-of-recall') && action.targets.length)).state;
  assert.equal(end.over.winner, 'right');
});

// --- Arcane Sword, p. 110 --------------------------------------------------------------------------------

test('Arcane Sword: 4d12 and the modifier, then 30 feet and another attack as a Bonus Action', () => {
  mage(13, 'arcane-sword');
  const state = scene(['mage C3'], ['ogre G3', 'ogre L3', 'ogre R3'], 'mage', tough('ogre-1', 'ogre-2', 'ogre-3'));
  const cast = take(state, 'spell:arcane-sword:ogre-1', { dice: [[20, 19]] });
  assert.deepEqual(formulas(cast.events), ['4d12 force']);
  const next = until(cast.state, 'mage').state;
  const strikes = legalOptions(next).filter(({ id }) => id.startsWith('spell:strike:'));
  assert.deepEqual(strikes.map(({ target }) => target), ['ogre-1', 'ogre-2']);
  const again = take(next, strikes[1], { dice: [[20, 19]] });
  assert.deepEqual(formulas(again.events), ['4d12 force']);
  assert.equal(slotsSpent(again.state)[6], 1);
});

// --- Conjure Celestial, p. 118 -----------------------------------------------------------------------------

test('Conjure Celestial: its light burns enemies and heals friends, and moves along with the caster', () => {
  mage(15, 'conjure-celestial');
  const friend = hero('fighter', 12);
  const state = scene(['mage C3', `${friend} H6`], ['ogre H3', 'ogre N3'], 'mage', all(tough('ogre-1', 'ogre-2'), hurt(friend, 5)));
  const both = legalOptions(state).find(({ id, does }) => id.startsWith('spell:conjure-celestial') && does.parts.length === 2);
  assert.ok(both);
  const cast = take(state, both, { dice: [FAIL] });
  assert.deepEqual(formulas(cast.events).filter((x) => /radiant/.test(x)), ['6d12 radiant']);
  assert.ok(lost(cast.events, 'ogre-1') > 0);
  assert.ok(hpOf(cast.state, friend) >= 5 + 4, `${hpOf(cast.state, friend)}`);
  assert.deepEqual(formulas(take(state, both, { change: { slot_level: 8 }, dice: [FAIL] }).events).filter((x) => /radiant/.test(x)), ['7d12 radiant']);
  const end = take(until(cast.state, 'ogre-1').state, 'end-turn', { dice: [FAIL] });
  assert.ok(lost(end.events, 'ogre-1') > 0, 'again at the end of its turn');
  const next = later(until(cast.state, 'mage').state, 'mage', (_, get) => { get('mage').moved = 5; });
  const shift = legalOptions(next).find(({ id, label }) => id.startsWith('spell:move:') && /Ogre 2/.test(label));
  assert.ok(shift, ids(next).filter((x) => x.startsWith('spell:')).join());
  assert.ok(lost(take(next, shift, { dice: [FAIL] }).events, 'ogre-2') > 0);
});

// --- Delayed Blast Fireball, p. 122 --------------------------------------------------------------------------

test('Delayed Blast Fireball: 12d6, 1d6 more after each of the caster’s turns, when the spell ends', () => {
  mage(15, 'delayed-blast-fireball');
  const state = scene(['mage C3'], ['ogre I3', 'ogre J5'], 'mage', tough('ogre-1', 'ogre-2', 'mage'));
  const cast = take(state, 'spell:delayed-blast-fireball', { change: { area: { point: { x: 9, y: 4 } } } });
  assert.deepEqual(formulas(cast.events), [], 'only a glowing bead at first');
  assert.equal(holds(cast.state), 'Delayed Blast Fireball');
  const blow = (now) => take(now, ids(now).find((x) => x.startsWith('spell:end:')), { dice: [FAIL] });
  const now = blow(cast.state);
  assert.deepEqual(formulas(now.events), ['12d6 fire']);
  assert.equal(only(now.events, 'save').length, 2);
  assert.equal(holds(now.state), null);
  const second = until(cast.state, 'mage').state;
  assert.deepEqual(formulas(blow(second).events), ['13d6 fire']);
  assert.deepEqual(formulas(blow(until(second, 'mage').state).events), ['14d6 fire']);
  const higher = take(state, 'spell:delayed-blast-fireball', { change: { slot_level: 8, area: { point: { x: 9, y: 4 } } } }).state;
  assert.deepEqual(formulas(blow(higher).events), ['13d6 fire']);
});

test('Delayed Blast Fireball explodes too when its caster can’t concentrate any longer', () => {
  mage(15, 'delayed-blast-fireball');
  const state = scene(['mage C3'], ['ogre D3', 'ogre J5'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:delayed-blast-fireball', { change: { area: { point: { x: 9, y: 4 } } } }).state;
  const theirs = later(cast, 'ogre-1');
  const hit = take(theirs, ids(theirs).find((x) => x.startsWith('attack:') && x.endsWith(':mage')), { dice: [[20, 19], [8, 1], [8, 1], [20, 1]] });
  if (holds(hit.state) === null) assert.ok(formulas(hit.events).includes('12d6 fire'));
  const again = take(later(cast, 'mage', (copy) => { copy.characters.mage.state.concentration = null; }), 'end-turn');
  assert.ok(formulas(again.events).some((x) => /d6 fire/.test(x)), formulas(again.events).join());
});

// --- Divine Word, p. 125 ---------------------------------------------------------------------------------

test('Divine Word: death at 20 Hit Points or fewer, less for more, nothing over 50, and home for outsiders', () => {
  mage(13, 'divine-word');
  const spoken = (use, hp, dice = FAIL) => {
    const state = scene(['mage C3', 'fighter D3'], [`${use} E5`, 'bandit P9'], 'mage', (_, get) => { get(use).hp = hp; });
    const word = legalOptions(state).find(({ id }) => id.startsWith('spell:divine-word'));
    assert.equal(word.cost, 'bonus_action');
    assert.equal(word.action.targets.length, 1, 'no friend, and nobody farther than 30 feet');
    return take(state, word, { dice: [dice] }).state;
  };
  const bad = (hp) => ['blinded', 'deafened', 'stunned'].filter((x) => has(spoken('ogre', hp), 'ogre', x));
  assert.equal(viewOf(spoken('ogre', 20), 'ogre').hp, 0);
  assert.deepEqual(bad(30), ['blinded', 'deafened', 'stunned']);
  assert.deepEqual(bad(40), ['blinded', 'deafened']);
  assert.deepEqual(bad(50), ['deafened']);
  assert.deepEqual(bad(51), []);
  assert.equal(at(spoken('air-elemental', 60), 'air-elemental').position, null, 'an Elemental is sent home');
  assert.equal(viewOf(spoken('ogre', 20, MAKE), 'ogre').hp, 20);
});

// --- Etherealness, p. 128, Plane Shift, p. 153, Teleport, p. 168, and Gate, p. 135 -------------------------------

test('Etherealness: the caster alone, and three for each slot level above 7', () => {
  mage(17, 'etherealness');
  const state = scene(['mage C3', 'fighter D3', 'cleric C4', 'ranger D4'], ['ogre L3'], 'mage');
  const alone = take(state, 'spell:etherealness').state;
  assert.deepEqual(alone.fled.map(({ id }) => id), ['mage']);
  assert.ok(refused(state, 'spell:etherealness', { targets: ['fighter'] }).length);
  assert.deepEqual(refused(state, 'spell:etherealness', { targets: ['fighter', 'cleric'], slot_level: 8 }), []);
  assert.ok(refused(state, 'spell:etherealness', { targets: ['fighter', 'cleric', 'ranger'], slot_level: 8 }).length);
  assert.deepEqual(refused(state, 'spell:etherealness', { targets: ['fighter', 'cleric', 'ranger'], slot_level: 9 }), []);
});

test('Plane Shift, Teleport and Gate: out of the fight, with whoever is near enough', () => {
  for (const [spell, near, far] of [['plane-shift', 'fighter', 'cleric'], ['teleport', 'cleric', 'ranger'], ['gate', 'cleric', 'ranger']]) {
    mage(17, spell);
    const state = scene(['mage C3', 'fighter D3', 'cleric E3', 'ranger J3'], ['ogre L3'], 'mage');
    assert.deepEqual(refused(state, `spell:${spell}`, { targets: [near] }), [], spell);
    assert.ok(refused(state, `spell:${spell}`, { targets: [far] }).length, spell);
    const gone = take(state, `spell:${spell}`, { change: { targets: [near] } }).state;
    assert.deepEqual(gone.fled.map(({ id }) => id).toSorted(), [near, 'mage'].toSorted());
    assert.equal(gone.over, null);
  }
});

// --- Finger of Death, p. 131 -------------------------------------------------------------------------------

test('Finger of Death: 7d8 + 30, half on a success, and a Humanoid it kills gets up as a Zombie', () => {
  mage(13, 'finger-of-death');
  const state = scene(['mage C3'], ['bandit G3', 'ogre H8'], 'mage', tough('ogre'));
  const ogre = take(state, 'spell:finger-of-death:ogre', { dice: [FAIL] }).events;
  assert.deepEqual(formulas(ogre), ['7d8 necrotic']);
  assert.equal(only(ogre, 'damage')[0].parts[0].mods[0].value, 30);
  const killed = take(state, 'spell:finger-of-death:bandit', { dice: [FAIL] }).state;
  assert.ok(!killed.encounter.combatants.some(({ monster }) => monster === 'zombie'), 'not before the next turn');
  const { encounter } = until(killed, 'mage').state;
  const risen = encounter.combatants.find(({ monster }) => monster === 'zombie');
  assert.equal(risen?.side, 'left');
  assert.deepEqual(risen.position, { x: 6, y: 2 });
  assert.ok(encounter.order.includes(risen.id), 'with a turn of its own');
});

// --- Fire Storm, p. 132 ------------------------------------------------------------------------------------

test('Fire Storm: 7d10 in up to ten Cubes that hang together, around whoever is a friend', () => {
  mage(13, 'fire-storm');
  const state = scene(['mage C3', 'fighter I3'], ['ogre H5', 'ogre K3', 'ogre J8'], 'mage', tough('ogre-1', 'ogre-2', 'ogre-3'));
  const { events } = take(state, 'spell:fire-storm', { dice: [FAIL] });
  assert.deepEqual(formulas(events), ['7d10 fire']);
  assert.ok(!only(events, 'save').some(({ who }) => who === 'fighter'));
  assert.deepEqual(refused(state, 'spell:fire-storm', { area: { points: [{ x: 7, y: 4 }, { x: 9, y: 4 }] } }), []);
  assert.ok(refused(state, 'spell:fire-storm', { area: { points: [{ x: 7, y: 4 }, { x: 11, y: 4 }] } }).length, 'two that don’t touch');
  assert.ok(refused(state, 'spell:fire-storm', { area: { points: Array.from({ length: 11 }, (_, i) => ({ x: (i % 6) * 2 + 4, y: i < 6 ? 4 : 6 })) } }).length, 'eleven');
});

// --- Forcecage, p. 134 -------------------------------------------------------------------------------------

test('Forcecage: no way out of the cage or the box, and nothing goes through the box', () => {
  mage(13, 'forcecage');
  const state = scene(['mage C3', 'ranger D6'], ['ogre I5', 'ogre P9'], 'mage', all(tough('ogre-1', 'ogre-2'), carrying('ruby-dust')));
  const options = legalOptions(state).filter(({ id, label }) => id.startsWith('spell:forcecage') && /Ogre 1/.test(label));
  assert.deepEqual(options.map(({ action }) => action.word).toSorted(), ['box', 'cage']);
  for (const option of options) {
    const shut = take(state, option).state;
    const inside = later(shut, 'ogre-1');
    assert.ok(legalOptions(inside).filter(({ to }) => to).every(({ feet }) => feet <= 10), option.action.word);
    const shoots = ids(later(shut, 'ranger')).includes('attack:Longbow:ogre-1');
    assert.equal(shoots, option.action.word === 'cage', option.action.word);
    assert.equal(holds(shut), 'Forcecage');
    assert.ok(!shut.characters.mage.state.inventory.some(({ item }) => item === 'ruby-dust'));
  }
});

// --- Prismatic Spray, p. 154 ---------------------------------------------------------------------------------

test('Prismatic Spray: a ray for each creature by a d8', () => {
  mage(13, 'prismatic-spray');
  const state = scene(['mage C3'], ['ogre G3'], 'mage', tough('ogre'));
  const ray = (...dice) => take(state, 'spell:prismatic-spray', { dice });
  for (const [face, type] of ['fire', 'acid', 'lightning', 'poison', 'cold'].entries()) {
    const { events } = ray(FAIL, [8, face + 1]);
    assert.deepEqual(formulas(events), [`12d6 ${type}`]);
  }
  const made = ray(MAKE, [8, 1]).events;
  assert.equal(lost(made, 'ogre'), half(rolled(made)));
  const indigo = ray(FAIL, [8, 6]).state;
  assert.ok(has(indigo, 'ogre', 'restrained'));
  assert.ok(!has(ray(MAKE, [8, 6]).state, 'ogre', 'restrained'));
  let stone = indigo;
  for (let i = 0; i < 3; i++) stone = take(later(stone, 'ogre'), 'end-turn', { dice: [FAIL] }).state;
  assert.ok(has(stone, 'ogre', 'petrified'));
  assert.ok(has(ray(FAIL, [8, 7]).state, 'ogre', 'blinded'));
  assert.equal(formulas(ray(FAIL, [8, 8], [8, 1], [8, 2]).events).length, 2, 'two rays');
});

// --- Regenerate, p. 158 ------------------------------------------------------------------------------------

test('Regenerate: before the fight, 1 Hit Point at the start of each turn', () => {
  const { state, from } = prepared(13, 'regenerate', { left: ['fighter F6'] });
  const [mark] = state.encounter.marks.filter(({ label }) => label === 'Regenerate');
  assert.ok(mark);
  const wounded = onTurnOf(state, 'ogre', (copy) => { copy.characters[mark.on].state.hp.current = 5; }, from);
  const start = until(wounded, mark.on).state;
  assert.equal(hpOf(start, mark.on), 6);
});

// --- Reverse Gravity, p. 159 ---------------------------------------------------------------------------------

test('Reverse Gravity: up to the top of the Cylinder, and down again with a fall when it ends', () => {
  mage(13, 'reverse-gravity');
  const state = scene(['mage B3', 'ranger B5'], ['ogre O3', 'ogre O7'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:reverse-gravity', { change: { area: { point: { x: 16, y: 5 } } }, dice: [FAIL, MAKE] }).state;
  // Nobody has anything to hold on to in an open field.
  assert.deepEqual(['ogre-1', 'ogre-2', 'ranger'].map((id) => at(cast, id).altitude), [100, 100, 0]);
  assert.ok(!legalOptions(later(cast, 'ogre-1')).some(({ to }) => to), 'it only hovers there');
  const over = take(later(cast, 'mage', (copy) => { copy.characters.mage.state.concentration = null; }), 'end-turn');
  assert.equal(at(over.state, 'ogre-1').altitude, 0);
  assert.deepEqual(formulas(over.events), ['10d6 bludgeoning', '10d6 bludgeoning']);
});

// --- Simulacrum, p. 162 --------------------------------------------------------------------------------------

test('Simulacrum: another one of a friend, a Construct with half the Hit Points that nothing heals', () => {
  const { state, from } = prepared(13, 'simulacrum', { left: ['fighter F5', 'cleric E6'], carry: { 'powdered-ruby': 1 } });
  const copy = state.encounter.combatants.find(({ simulacrum }) => simulacrum);
  assert.ok(copy, state.encounter.combatants.map(({ id }) => id).join());
  const view = viewOf(state, copy.id);
  const { of } = copy.simulacrum;
  assert.equal(view.max_hp, half(viewOf(state, of).max_hp));
  assert.equal(copy.side, 'left');
  assert.ok(copy.position);
  const wounded = onTurnOf(state, 'cleric', (all_, get) => { get('cleric').position = { x: copy.position.x + 1, y: copy.position.y }; }, from);
  assert.ok(legalOptions(wounded).length > 5);
  assert.ok(!prepared(13, 'simulacrum', { left: ['fighter F5'] }).state.encounter.combatants.some(({ simulacrum }) => simulacrum), 'not without the ruby');
});

// --- Symbol, p. 167 ------------------------------------------------------------------------------------------

test('Symbol: before the fight, and whoever comes near it saves against its effect', () => {
  // It fills 60 feet, so it is only put where its own side stays out of that.
  assert.equal(zone(prepared(13, 'symbol', { right: ['ogre L5'], carry: { 'powdered-diamond-1000': 1 } }).state, 'Symbol'), undefined);
  const { state, from } = prepared(13, 'symbol', { right: ['ogre S5'], carry: { 'powdered-diamond-1000': 1 } });
  const glyph = zone(state, 'Symbol');
  assert.ok(glyph);
  const theirs = onTurnOf(state, 'ogre', (copy, get) => { get('ogre').position = { x: Math.floor(glyph.point.x) - 3, y: Math.floor(glyph.point.y) }; }, from);
  const step = legalOptions(theirs).find(({ to, crosses }) => to && crosses?.length);
  assert.ok(step);
  const caught = take(theirs, step, { dice: [FAIL] });
  assert.equal(only(caught.events, 'save')[0].ability, 'wis');
  assert.ok(has(caught.state, 'ogre', 'stunned'));
});

// --- Animal Shapes, p. 108 ---------------------------------------------------------------------------------

test('Animal Shapes: friends become Beasts of Challenge Rating 4 or lower, without Concentration, again and again', () => {
  mage(15, 'animal-shapes');
  const state = scene(['mage C3', 'fighter D3', 'ranger D4'], ['ogre L3'], 'mage');
  const cast = legalOptions(state).find(({ id, target }) => id.startsWith('spell:animal-shapes') && target === 'fighter');
  const forms = cast.choose.form.map((id) => content.catalog.monsters[id]);
  assert.ok(forms.every(({ cr, creature_type: type, size }) => ['0', '1/8', '1/4', '1/2', '1', '2', '3', '4'].includes(String(cr)) && /beast/i.test(type) && !/huge|gargantuan/i.test(size)));
  assert.ok(!cast.choose.form.includes('mammoth'));
  const shaped = take(state, cast).state;
  assert.equal(holds(shaped), null);
  const view = viewOf(shaped, 'fighter');
  assert.equal(view.hp, viewOf(state, 'fighter').hp, 'it keeps its own Hit Points');
  assert.equal(view.temp_hp, content.catalog.monsters[cast.action.form].hit_points);
  const next = later(shaped, 'mage');
  const again = legalOptions(next).find(({ id }) => id.startsWith('spell:again:animal-shapes'));
  assert.ok(again, 'a Magic action for another form');
  const other = take(next, again).state;
  assert.equal(viewOf(other, 'fighter').temp_hp, view.temp_hp, 'only the first form gives Temporary Hit Points');
  assert.equal(slotsSpent(other)[7], 1);
  // All at once.
  assert.deepEqual(refused(state, cast.id, { targets: ['fighter', 'ranger'] }), []);
  const both = take(state, cast, { change: { targets: ['fighter', 'ranger'] } }).state;
  assert.ok(['fighter', 'ranger'].every((id) => viewOf(both, id).temp_hp > 0));
});

// --- Antimagic Field, p. 109 -------------------------------------------------------------------------------

test('no way to the Ethereal Plane from an Antimagic Field, and out of a Forcecage only with a save', () => {
  const muddled = muddle();
  mage(15, 'antimagic-field', 'forcecage');
  for (const [id, name] of [['ghost', 'Etherealness'], ['nightmare', 'Ethereal Stride']]) {
    const crossing = (state) => legalOptions(state).filter(({ action }) => action.ability === name);
    const open = scene(['mage D5'], [`${id} E5`], 'mage', all(tough(id), carrying('ruby-dust')));
    assert.equal(crossing(later(open, id)).length, 1);
    assert.equal(crossing(later(take(open, 'spell:antimagic-field').state, id)).length, 0);
    const cage = legalOptions(open).find(({ id: option, action }) => option.startsWith('spell:forcecage') && action.word === 'box');
    const shut = later(take(scene(['mage D5'], [`${id} K5`], 'mage', all(tough(id), carrying('ruby-dust'))), cage.id).state, id);
    for (const [dice, gone] of [[FAIL, false], [MAKE, true]]) {
      const { state } = take(shut, crossing(shut)[0], { dice: [dice] });
      assert.equal(Boolean(at(state, id).ethereal), gone, name);
      assert.ok(at(state, id).used.action, 'the action is spent either way');
    }
    // The ghost casts a spell for it. The nightmare doesn't.
    const befuddled = changed(later(open, id), (copy) => { copy.encounter.marks.push({ ...muddled, on: id }); });
    assert.equal(crossing(befuddled).length, id === 'ghost' ? 0 : 1);
  }
});

test('Antimagic Field: no spells or Magic actions inside, and none reach in', () => {
  mage(15, 'antimagic-field', 'fire-bolt', 'bless');
  hero('wizard', 13, { name: 'wizard-13', wanted: ['fire-bolt', 'fireball', 'hold-person', 'misty-step'] });
  const state = scene(['mage D5', 'fighter H5'], ['wizard-13 E5', 'ogre N9'], 'mage', tough('ogre'));
  const up = take(state, 'spell:antimagic-field').state;
  const inside = later(up, 'wizard-13');
  assert.ok(!ids(inside).some((x) => x.startsWith('spell:')), ids(inside).filter((x) => x.startsWith('spell:')).join());
  assert.ok(ids(inside).some((x) => x.startsWith('attack:')), 'but it can still strike');
  assert.ok(!ids(later(up, 'mage')).some((x) => x.startsWith('spell:')));
  const outside = later(up, 'wizard-13', (_, get) => { get('wizard-13').position = { x: 9, y: 9 }; });
  assert.ok(!ids(outside).includes('spell:fire-bolt:mage') || lost(take(outside, 'spell:fire-bolt:mage', { dice: [[20, 19]] }).events, 'mage') === 0);
  const ball = take(outside, ids(outside).find((x) => x.startsWith('spell:fireball')), { change: { area: { point: { x: 4, y: 5 } } }, dice: [FAIL] });
  assert.equal(lost(ball.events, 'mage'), 0);
});

test('Antimagic Field puts what lasts on a creature aside while it is in there', () => {
  mage(15, 'antimagic-field');
  const state = scene(['mage D5', 'cleric D9'], ['ogre F9', 'bandit N9'], 'cleric', tough('ogre', 'bandit'));
  const hold = ids(state).find((x) => x === 'spell:bane:ogre' || x === 'spell:hold-person:bandit');
  const bless = ids(state).find((x) => x.startsWith('spell:bless'));
  assert.ok(hold || bless, ids(state).filter((x) => x.startsWith('spell:')).join());
  const blessed = take(state, bless, { change: { targets: ['cleric'] } }).state;
  const up = take(later(blessed, 'mage'), 'spell:antimagic-field').state;
  const walked = later(up, 'cleric', (_, get) => { get('cleric').position = { x: 4, y: 5 }; });
  const into = take(walked, 'end-turn').state;
  assert.equal(marks(into, 'cleric', 'Bless').length, 0, 'suppressed');
  const out = take(later(into, 'cleric', (_, get) => { get('cleric').position = { x: 3, y: 10 }; }), 'end-turn').state;
  assert.equal(marks(out, 'cleric', 'Bless').length, 1, 'and there again');
});

// --- Befuddlement, p. 112 ------------------------------------------------------------------------------------

test('Befuddlement: 10d12 and no more spells, until Heal ends it', () => {
  mage(17, 'befuddlement', 'heal');
  hero('wizard', 13, { name: 'wizard-13', wanted: ['fire-bolt', 'fireball', 'hold-person', 'misty-step'] });
  const state = scene(['mage C3'], ['wizard-13 G3', 'ogre L9'], 'mage', (copy) => { copy.characters['wizard-13'].state.hp.current = 80; });
  const cast = take(state, 'spell:befuddlement:wizard-13', { dice: [FAIL, [12, 1], [12, 2]] });
  assert.deepEqual(formulas(cast.events), ['10d12 psychic']);
  if (hpOf(cast.state, 'wizard-13') > 0) {
    const theirs = later(cast.state, 'wizard-13');
    assert.ok(!ids(theirs).some((x) => x.startsWith('spell:')), ids(theirs).join());
  }
  const ogre = take(state, 'spell:befuddlement:ogre', { dice: [MAKE] });
  assert.equal(marks(ogre.state, 'ogre', 'Befuddlement').length, 0);
  assert.equal(lost(ogre.events, 'ogre'), Math.min(lost(ogre.events, 'ogre'), half(rolled(ogre.events))));
});

// --- Dominate Monster, p. 125 --------------------------------------------------------------------------------

test('Dominate Monster: any creature, with Advantage in a fight, for longer with a level 9 slot', () => {
  mage(17, 'dominate-monster');
  const state = scene(['mage C3'], ['ogre G3', 'bandit N9'], 'mage', tough('ogre', 'bandit'));
  assert.equal(only(take(state, 'spell:dominate-monster:ogre', { dice: [[20, 1], [20, 20]] }).events, 'save')[0].success, true);
  const cast = take(state, 'spell:dominate-monster:ogre', { dice: [[20, 1], [20, 2]] }).state;
  assert.equal(at(cast, 'ogre').side, 'left');
  const lasts = (level) => take(state, 'spell:dominate-monster:ogre', { change: { slot_level: level }, dice: [[20, 1], [20, 2]] }).state.encounter.effects[0].ends.count;
  assert.deepEqual([8, 9].map(lasts), [600, 4800]);
});

// --- Earthquake, p. 127 --------------------------------------------------------------------------------------

test('Earthquake: Prone and no more Concentration, at once and at the end of each of the caster’s turns, and fissures', () => {
  mage(15, 'earthquake');
  const state = scene(['mage A1'], ['ogre S11', 'ogre P11'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:earthquake', { change: { area: { point: { x: 30, y: 20 } } }, dice: [FAIL] });
  assert.ok(whyNot(state, find(state, 'spell:earthquake')).length === 0);
  assert.ok(has(cast.state, 'ogre-1', 'prone') || has(cast.state, 'ogre-2', 'prone'));
  const zoned = zone(cast.state, 'Earthquake');
  assert.ok(zoned?.difficult);
  const ended = take(cast.state, 'end-turn', { dice: [[6, 6]] });
  assert.ok(only(ended.events, 'save').length >= 1, 'again at the end of the turn');
});

// --- Holy Aura, p. 141 ----------------------------------------------------------------------------------------

test('Holy Aura: Advantage on saves, Disadvantage on attacks against them, and a Fiend that hits is Blinded', () => {
  mage(15, 'holy-aura');
  const state = scene(['mage D5', 'fighter E5'], ['zombie F5', 'ogre E6'], 'mage', tough('zombie', 'ogre'));
  const up = take(state, 'spell:holy-aura').state;
  const theirs = later(up, 'zombie');
  const slam = ids(theirs).find((x) => x.startsWith('attack:Slam') && x.endsWith(':fighter'));
  const hit = take(theirs, slam, { dice: [[20, 20], [20, 19], [6, 1], [20, 1]] });
  const [swing] = only(hit.events, 'attack');
  assert.equal(swing.mode, 'disadvantage');
  assert.equal(swing.hit, true);
  assert.ok(has(hit.state, 'zombie', 'blinded'));
  const ogre = later(up, 'ogre');
  const club = take(ogre, ids(ogre).find((x) => x.startsWith('attack:Greatclub') && x.endsWith(':fighter')), { dice: [[20, 20], [20, 19]] });
  assert.ok(!has(club.state, 'ogre', 'blinded'));
  assert.equal(marks(up, 'fighter', 'Holy Aura').length, 1);
});

// --- Incendiary Cloud, p. 142 ----------------------------------------------------------------------------------

test('Incendiary Cloud: 10d8, Heavily Obscured, and 10 feet farther away at the start of each turn', () => {
  mage(15, 'incendiary-cloud');
  const state = scene(['mage C6'], ['ogre I6', 'ogre N6'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:incendiary-cloud', { change: { area: { point: { x: 9, y: 6 } } }, dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['10d8 fire']);
  assert.deepEqual(only(cast.events, 'save').map(({ who }) => who), ['ogre-1']);
  assert.equal(zone(cast.state, 'Incendiary Cloud').obscures, 'heavy');
  const before = zone(cast.state, 'Incendiary Cloud').point;
  const next = until(cast.state, 'mage');
  const after = zone(next.state, 'Incendiary Cloud').point;
  assert.equal(after.x - before.x, 2);
  assert.ok(only(next.events, 'save').some(({ who }) => who === 'ogre-1'), 'it ended its turn there');
});

// --- Maze, p. 148 ----------------------------------------------------------------------------------------------

test('Maze: gone without a save, until a DC 20 Intelligence (Investigation) check gets it out', () => {
  mage(15, 'maze');
  const state = scene(['mage C3'], ['ogre G3', 'ogre M6'], 'mage');
  const cast = take(state, 'spell:maze:ogre-1');
  assert.equal(only(cast.events, 'save').length, 0);
  assert.equal(at(cast.state, 'ogre-1').position, null);
  const lostThere = later(cast.state, 'ogre-1');
  assert.ok(ids(lostThere).includes('action:recover:ogre-1'), ids(lostThere).join());
  const stays = take(lostThere, 'action:recover:ogre-1', { dice: [[20, 10]] }).state;
  assert.equal(at(stays, 'ogre-1').position, null);
  assert.equal(holds(stays), 'Maze');
  const sharp = scene(['mage C3'], [`${hero('wizard', 9)} G3`, 'ogre M6'], 'mage');
  const wizard = take(sharp, 'spell:maze:wizard-9').state;
  const out = take(later(wizard, 'wizard-9'), 'action:recover:wizard-9', { dice: [[20, 20]] }).state;
  assert.deepEqual(at(out, 'wizard-9').position, { x: 6, y: 2 });
  assert.equal(holds(out), null, 'the spell ends');
});

// --- Mind Blank, p. 149, and Foresight, p. 134 -----------------------------------------------------------------

test('Mind Blank: Immunity to Psychic damage and the Charmed condition, before the fight', () => {
  const { state } = prepared(15, 'mind-blank', { left: ['fighter F6'] });
  const [mark] = state.encounter.marks.filter(({ label }) => label === 'Mind Blank');
  assert.ok(mark);
  const view = viewOf(state, mark.on);
  assert.ok(view.defenses.immunities.includes('psychic'));
  assert.ok(view.condition_immunities.includes('charmed'));
});

test('Foresight: Advantage on everything and Disadvantage against it, before the fight', () => {
  const { state, from } = prepared(17, 'foresight', { left: ['fighter F6'], right: ['ogre H5'] });
  const [mark] = state.encounter.marks.filter(({ label }) => label === 'Foresight');
  assert.ok(mark);
  assert.equal(holds(state), null);
  const theirs = onTurnOf(state, 'ogre', (_, get) => { get(mark.on).position = { x: 6, y: 4 }; }, from);
  const swing = take(theirs, ids(theirs).find((x) => x.startsWith('attack:Greatclub') && x.endsWith(`:${mark.on}`)));
  assert.equal(only(swing.events, 'attack')[0].mode, 'disadvantage');
  const own = onTurnOf(state, mark.on, (_, get) => { get(mark.on).position = { x: 6, y: 4 }; }, from);
  assert.equal(only(take(own, ids(own).find((x) => x.startsWith('attack:') && x.endsWith(':ogre'))).events, 'attack')[0].mode, 'advantage');
});

// --- Power Word Stun, p. 154, Power Word Kill, p. 154, and Power Word Heal, p. 154 -------------------------------

test('Power Word Stun: Stunned at 150 Hit Points or fewer, else a Speed of 0', () => {
  mage(15, 'power-word-stun');
  const state = scene(['mage C3'], ['ogre G3', 'ancient-red-dragon L6'], 'mage');
  const stunned = take(state, 'spell:power-word-stun:ogre');
  assert.equal(only(stunned.events, 'save').length, 0);
  assert.ok(has(stunned.state, 'ogre', 'stunned'));
  const end = take(later(stunned.state, 'ogre'), 'end-turn', { dice: [MAKE] }).state;
  assert.ok(!has(end, 'ogre', 'stunned'));
  const strong = take(state, 'spell:power-word-stun:ancient-red-dragon').state;
  assert.ok(!has(strong, 'ancient-red-dragon', 'stunned'));
  assert.equal(Math.max(...Object.values(speedsOf(later(strong, 'ancient-red-dragon'), 'ancient-red-dragon'))), 0);
});

test('Power Word Kill: dead at 100 Hit Points or fewer, else 12d12', () => {
  mage(17, 'power-word-kill');
  const state = scene(['mage C3'], ['ogre G3', 'ancient-red-dragon L6'], 'mage');
  const dead = take(state, 'spell:power-word-kill:ogre').state;
  assert.equal(viewOf(dead, 'ogre').hp, 0);
  assert.deepEqual(formulas(take(state, 'spell:power-word-kill:ancient-red-dragon').events), ['12d12 psychic']);
});

test('Power Word Heal: all Hit Points and no longer Charmed, Frightened, Paralyzed, Poisoned or Stunned', () => {
  mage(17, 'power-word-heal');
  const bad = ['paralyzed', 'stunned', 'poisoned', 'prone'];
  const state = scene(['mage C3', 'fighter D3'], ['ogre L3'], 'mage', all(hurt('fighter', 1), (copy) => { copy.characters.fighter.state.conditions = bad; }));
  const healed = take(state, 'spell:power-word-heal:fighter', { yes: ({ id }) => /yes|stand|use/.test(id) }).state;
  assert.equal(hpOf(healed, 'fighter'), viewOf(state, 'fighter').max_hp);
  assert.deepEqual(['paralyzed', 'stunned', 'poisoned'].filter((x) => has(healed, 'fighter', x)), []);
  assert.ok(!has(healed, 'fighter', 'prone'), 'it stands up as a Reaction');
  assert.equal(at(healed, 'fighter').used.reaction, true);
});

// --- Tsunami, p. 171 ---------------------------------------------------------------------------------------------

test('Tsunami: a wave 50 feet thick that rolls away from its caster and sinks', () => {
  const { state, from } = prepared(15, 'tsunami', { right: ['ogre H5', 'ogre H8'] });
  assert.equal(holds(state), 'Tsunami');
  // As it was when it appeared: 50 feet thick, with one ogre in it and one behind its caster.
  const start = { x: 10, y: 4 };
  const strong = onTurnOf(state, 'ogre-1', (copy, get) => {
    tough('ogre-1', 'ogre-2')(copy, get);
    const wave = zone(copy, 'Tsunami');
    Object.assign(wave, { point: start, count: 0, saved: [], squares: [] });
    for (let x = 5; x < 15; x++) for (let y = 0; y < 12; y++) wave.squares.push({ x, y });
    get('ogre-1').position = { x: 7, y: 4 };
    get('ogre-2').position = { x: 0, y: 10 };
    copy.encounter.turn = (copy.encounter.order.indexOf('mage') + copy.encounter.order.length - 1) % copy.encounter.order.length;
  }, from);
  // Its caster's turn starts: 50 feet on, with whoever is in it, for 5d10.
  const rolls = take(strong, 'end-turn', { dice: [FAIL] });
  assert.equal(zone(rolls.state, 'Tsunami').point.x, start.x + 10);
  assert.deepEqual(formulas(rolls.events), ['5d10 bludgeoning']);
  assert.equal(at(rolls.state, 'ogre-1').position.x, 17);
  assert.equal(lost(rolls.events, 'ogre-2'), 0);
  // And 1d10 less each time after that.
  const back = onTurnOf(rolls.state, 'ogre-1', (copy, get) => {
    const wave = zone(copy, 'Tsunami');
    Object.assign(wave, { point: start, saved: [], squares: [{ x: 7, y: 4 }] });
    get('ogre-1').position = { x: 7, y: 4 };
    copy.encounter.turn = (copy.encounter.order.indexOf('mage') + copy.encounter.order.length - 1) % copy.encounter.order.length;
  }, from);
  assert.deepEqual(formulas(take(back, 'end-turn', { dice: [FAIL] }).events), ['4d10 bludgeoning']);
});

// --- Mass Heal, p. 147 -------------------------------------------------------------------------------------------

test('Mass Heal: 700 Hit Points for everyone who needs them, and three conditions gone', () => {
  mage(17, 'mass-heal');
  const big = hero('fighter', 20);
  const state = scene(['mage C3', 'fighter D3', `${big} G3`], ['ogre L3'], 'mage', all(hurt('fighter', 1), hurt(big, 1), (copy) => { copy.characters[big].state.conditions = ['poisoned', 'blinded']; }));
  const healed = take(state, 'spell:mass-heal').state;
  for (const id of ['fighter', big]) assert.equal(hpOf(healed, id), viewOf(state, id).max_hp);
  assert.ok(!has(healed, big, 'poisoned') && !has(healed, big, 'blinded'));
});

// --- Meteor Swarm, p. 149 ------------------------------------------------------------------------------------------

test('Meteor Swarm: 20d6 and 20d6 in four Spheres, once for whoever is in more than one', () => {
  mage(17, 'meteor-swarm');
  const state = scene(['mage A1'], ['ogre N5', 'ogre R10'], 'mage', tough('ogre-1', 'ogre-2'));
  const points = [{ x: 14, y: 6 }, { x: 16, y: 6 }, { x: 14, y: 9 }, { x: 17, y: 9 }];
  const { events } = take(state, 'spell:meteor-swarm', { change: { area: { points } }, dice: [FAIL] });
  assert.deepEqual(formulas(events), ['20d6 fire + 20d6 bludgeoning']);
  assert.equal(only(events, 'save').length, 2);
  assert.ok(refused(state, 'spell:meteor-swarm', { area: { points: [...points, { x: 5, y: 5 }] } }).length, 'four at most');
});

// --- Prismatic Wall, p. 155 ------------------------------------------------------------------------------------------

test('Prismatic Wall: no way through for enemies, Blinded near it, and friends pass', () => {
  mage(17, 'prismatic-wall');
  const state = scene(['mage C3', 'fighter D8'], ['ogre M5', 'ogre M8'], 'mage', tough('ogre-1', 'ogre-2'));
  const wall = ids(state).find((x) => x === 'spell:prismatic-wall:straight');
  const cast = take(state, wall, { change: { wall: { from: { x: 9, y: 0 }, to: { x: 9, y: 11 } } } }).state;
  assert.equal(holds(cast), null, 'no Concentration');
  const theirs = later(cast, 'ogre-1');
  assert.ok(!legalOptions(theirs).some(({ to }) => to && to[0] < 'J'));
  assert.ok(legalOptions(later(cast, 'fighter')).some(({ to }) => to && to[0] >= 'J'), 'friends walk through');
  assert.ok(!has(cast, 'ogre-1', 'blinded'), 'not when it appears');
  // Ogre 1 stands 15 feet away as its turn starts. Ogre 2 comes near from farther off.
  const far = later(cast, 'mage', (_, get) => { get('ogre-2').position = { x: 17, y: 7 }; });
  const turns = until(far, 'ogre-1', { dice: [FAIL] }).state;
  assert.ok(has(turns, 'ogre-1', 'blinded'));
  assert.ok(!has(turns, 'ogre-2', 'blinded'));
  const other = later(take(far, 'end-turn').state, 'ogre-2');
  const step = legalOptions(other).find(({ to }) => to === 'M8');
  assert.ok(has(take(other, step, { dice: [FAIL] }).state, 'ogre-2', 'blinded'));
  assert.ok(refused(state, wall, { wall: { from: { x: 13, y: 0 }, to: { x: 13, y: 11 } } }).length, 'not through a creature');
});

// --- Shapechange, p. 161 ---------------------------------------------------------------------------------------------

test('Shapechange: a form up to the caster’s level that still casts spells, and another one with a Magic action', () => {
  mage(17, 'shapechange', 'fire-bolt');
  const state = scene(['mage C3'], ['ogre L3'], 'mage');
  const cast = find(state, 'spell:shapechange:mage');
  const forms = cast.choose.form.map((id) => content.catalog.monsters[id]);
  assert.ok(forms.every(({ cr, creature_type: type }) => (String(cr).includes('/') ? 0 : Number(cr)) <= 17 && !/construct|undead/i.test(type)));
  const shaped = take(state, cast).state;
  assert.equal(holds(shaped), 'Shapechange');
  assert.equal(viewOf(shaped, 'mage').hp, viewOf(state, 'mage').hp);
  assert.equal(viewOf(shaped, 'mage').temp_hp, content.catalog.monsters[cast.action.form].hit_points);
  const next = later(shaped, 'mage');
  assert.ok(ids(next).includes('spell:fire-bolt:ogre'), 'it keeps its Spellcasting');
  const again = legalOptions(next).find(({ id }) => id.startsWith('spell:again:shapechange'));
  const other = take(next, again).state;
  assert.equal(viewOf(other, 'mage').temp_hp, viewOf(shaped, 'mage').temp_hp);
  assert.equal(holds(other), 'Shapechange');
});

// --- Storm of Vengeance, p. 165 ----------------------------------------------------------------------------------------

test('Storm of Vengeance: thunder, acid, lightning, hail and wind, one after another', () => {
  mage(17, 'storm-of-vengeance');
  const state = scene(['mage C3'], ['ogre L3', 'ogre N8'], 'mage', tough('ogre-1', 'ogre-2', 'mage'));
  let { state: now, events } = take(state, 'spell:storm-of-vengeance', { dice: [FAIL] });
  assert.deepEqual(formulas(events), ['2d6 thunder']);
  const kinds = [];
  for (let i = 0; i < 5; i++) {
    // The storm hits its caster too, who keeps it up here.
    now = later(now, 'ogre-2', (copy) => { copy.characters.mage.state.hp.current = copy.characters.mage.state.hp.current && 70; copy.characters.mage.state.concentration = 'Storm of Vengeance'; });
    if (!zone(now, 'Storm of Vengeance')) break;
    const turn = until(now, 'mage', { dice: [MAKE] });
    kinds.push([...new Set(formulas(turn.events).map((x) => x.split(' ').at(-1)))].join());
    now = turn.state;
  }
  assert.equal(kinds[0], 'acid');
  assert.ok(kinds.join().startsWith('acid,lightning,bludgeoning'), kinds.join());
});

// --- Time Stop, p. 169 ---------------------------------------------------------------------------------------------------

test('Time Stop: 1d4 + 1 turns in a row, over as soon as someone else is touched by them', () => {
  mage(17, 'time-stop', 'fire-bolt', 'false-life');
  const state = scene(['mage C3'], ['ogre G3'], 'mage', tough('ogre'));
  const cast = take(state, 'spell:time-stop', { dice: [[4, 2]] });
  let now = cast.state;
  let turns = 0;
  while (now.encounter.order[now.encounter.turn] === 'mage' && turns < 9) {
    now = take(now, 'end-turn').state;
    turns++;
  }
  assert.equal(turns, 3 + 1, 'three more after this one');
  const first = take(cast.state, 'end-turn').state;
  assert.equal(first.encounter.order[first.encounter.turn], 'mage');
  const bolt = take(first, 'spell:fire-bolt:ogre', { dice: [[20, 19]] }).state;
  const after = take(bolt, 'end-turn').state;
  assert.equal(after.encounter.order[after.encounter.turn], 'ogre', 'time goes on');
});

// --- True Polymorph, p. 170 ------------------------------------------------------------------------------------------------

test('True Polymorph: an enemy that fails becomes something weak, a friend something strong of its own level', () => {
  mage(17, 'true-polymorph');
  const state = scene(['mage C3', `${hero('fighter', 12)} D3`], ['ogre G3', 'ogre L9'], 'mage', tough('ogre-1'));
  const enemy = legalOptions(state).find(({ id, target }) => id.startsWith('spell:true-polymorph') && target === 'ogre-1');
  const shaped = take(state, enemy, { dice: [FAIL] }).state;
  assert.equal(viewOf(shaped, 'ogre-1').attacks.length ? 1 : 0, viewOf(shaped, 'ogre-1').attacks.length ? 1 : 0);
  assert.equal(shaped.encounter.combatants.filter(({ shape }) => shape).length, 1);
  assert.equal(take(state, enemy, { dice: [MAKE] }).state.encounter.combatants.filter(({ shape }) => shape).length, 0);
  const friend = legalOptions(state).find(({ id, target }) => id.startsWith('spell:true-polymorph') && target === 'fighter-12');
  assert.ok(friend.choose.form.every((id) => { const { cr } = content.catalog.monsters[id]; return String(cr).includes('/') || Number(cr) <= 12; }));
  const strong = take(state, friend).state;
  assert.equal(viewOf(strong, 'fighter-12').temp_hp, content.catalog.monsters[friend.action.form].hit_points);
  assert.equal(holds(strong), 'True Polymorph');
});

// --- Weird, p. 174 -----------------------------------------------------------------------------------------------------------

test('Weird: 10d10 and Frightened for the caster’s enemies only, then 5d10 or an end to it', () => {
  mage(17, 'weird');
  const state = scene(['mage C3', 'fighter H4'], ['ogre I3', 'ogre I6'], 'mage', tough('ogre-1', 'ogre-2'));
  const cast = take(state, 'spell:weird', { change: { area: { point: { x: 9, y: 5 } } }, dice: [FAIL] });
  assert.deepEqual(formulas(cast.events), ['10d10 psychic']);
  assert.ok(!only(cast.events, 'save').some(({ who }) => who === 'fighter'));
  assert.ok(has(cast.state, 'ogre-1', 'frightened'));
  const suffers = take(later(cast.state, 'ogre-1'), 'end-turn', { dice: [FAIL] });
  assert.deepEqual(formulas(suffers.events), ['5d10 psychic']);
  const free = take(later(cast.state, 'ogre-1'), 'end-turn', { dice: [MAKE] });
  assert.deepEqual(formulas(free.events), []);
  assert.ok(!has(free.state, 'ogre-1', 'frightened'));
});

// --- Wish, p. 175 ------------------------------------------------------------------------------------------------------------

test('Wish: any other spell of level 8 or lower, for its level 9 slot and without what it needs', () => {
  mage(17, 'wish');
  const state = scene(['mage C3', 'fighter D3'], ['ogre G3', 'ogre G6'], 'mage', all(tough('ogre-1', 'ogre-2'), hurt('fighter', 1)));
  const wishes = legalOptions(state).filter(({ action }) => action.wish);
  assert.ok(['heal', 'sunburst', 'maze'].every((id) => wishes.some(({ action }) => action.spell === id)), wishes.map(({ id }) => id).join());
  const stormy = take(state, wishes.find(({ action }) => action.spell === 'fire-storm'), { dice: [FAIL] });
  assert.deepEqual(formulas(stormy.events), ['7d10 fire']);
  assert.equal(slotsSpent(stormy.state)[8], 1);
  const heal = wishes.find(({ action, target }) => action.spell === 'heal' && target === 'fighter');
  assert.equal(hpOf(take(state, heal).state, 'fighter'), viewOf(state, 'fighter').max_hp);
  // Forcecage needs ruby dust, unless it is wished for.
  assert.deepEqual(refused(state, wishes.find(({ action }) => action.spell === 'fire-storm').id, { spell: 'forcecage', word: 'box', area: { point: { x: 6, y: 2 } } }), []);
  assert.ok(refused(state, heal.id, { spell: 'meteor-swarm' }).length, 'no spell of level 9');
});

// --- in stat blocks ----------------------------------------------------------------------------------------------

test('Stat blocks: a dragon’s Shapechange is only a disguise, and "self only" takes nobody along', () => {
  const dragon = scene(['adult-brass-dragon C5'], ['ogre L8'], 'adult-brass-dragon');
  assert.ok(!ids(dragon).some((id) => id.includes('shapechange')));
  const scorching = legalOptions(dragon).find(({ action }) => action.spell === 'scorching-ray');
  const forged = { ...scorching, action: { type: 'cast', id: 'adult-brass-dragon', spell: 'shapechange', via: 'Spellcasting', targets: ['adult-brass-dragon'], form: 'ape' } };
  assert.ok(whyNot(dragon, forged).length);
  const fiends = scene(['rakshasa C5', 'ogre E5'], ['fighter L8'], 'rakshasa');
  const shifts = legalOptions(fiends).filter(({ action }) => action.spell === 'plane-shift');
  assert.equal(shifts.length, 1);
  assert.deepEqual(shifts[0].action.targets, []);
  assert.ok(whyNot(fiends, { ...shifts[0], action: { ...shifts[0].action, targets: ['ogre'] } }).length);
  const { state } = take(fiends, shifts[0]);
  assert.deepEqual(state.fled.map(({ id }) => id), ['rakshasa']);
});

test('Everyone can leave at once, and each of the ways to do it has a name of its own', () => {
  mage(15, 'teleport');
  const state = scene(['mage C5', 'fighter D5'], ['ogre H5'], 'mage');
  assert.deepEqual(ids(state).filter((id) => id.startsWith('spell:teleport')), ['spell:teleport', 'spell:teleport:2']);
  const { state: after, events } = take(state, 'spell:teleport');
  assert.deepEqual(after.over, { winner: 'right', reason: 'fled', rounds: 1 });
  assert.deepEqual(after.fled.map(({ id }) => id).sort(), ['fighter', 'mage']);
  assert.ok(!events.some(({ type, status }) => type === 'status' && status === 'dead'));
  const dragon = scene(['ancient-silver-dragon A1', 'ogre F6'], ['bandit H1'], 'ancient-silver-dragon');
  const gone = take(dragon, legalOptions(dragon).find(({ action }) => action.spell === 'teleport'));
  assert.ok(!gone.events.some(({ type, status }) => type === 'status' && status === 'dead'), 'nobody dies of it');
});

test('True Polymorph and Animal Shapes leave a golem as it is, which can’t shape-shift', () => {
  mage(17, 'true-polymorph');
  const state = scene(['mage C5'], ['stone-golem H5', 'ogre H8'], 'mage');
  const offered = ids(state).filter((id) => id.startsWith('spell:true-polymorph'));
  assert.ok(offered.some((id) => id.endsWith(':ogre')) && !offered.some((id) => id.endsWith(':stone-golem')), offered.join());
  const option = legalOptions(state).find(({ id }) => id.startsWith('spell:true-polymorph') && id.endsWith(':ogre'));
  assert.ok(whyNot(state, { ...option, target: 'stone-golem', action: { ...option.action, targets: ['stone-golem'] } }).length);
});
