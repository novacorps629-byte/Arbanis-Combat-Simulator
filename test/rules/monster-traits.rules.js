// Traits of the SRD's monsters that move, share spaces, and mind light, water and touch (P30).
//
// As in monsters.rules.js, a test fights with each monster whose entry on the coverage list names it
// as its proof. Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, context, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { calmly, changed, content, endTurn, fight as arenaFight, onTurnOf, withDiceIn } from './arena.js';

const FILE = 'test/rules/monster-traits.rules.js';
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

// --- people and places ------------------------------------------------------------------------------

const { tough, mage } = content.catalog.monsters;
const [club] = tough.actions.filter(({ attack }) => attack);
/** An attack that always hits, for 10 damage. */
const sure = (name, type, kind = 'melee') => ({
  ...structuredClone(club), name,
  attack: { ...club.attack, kind, bonus: 50, reach: kind === 'melee' ? 5 : null, range: kind === 'melee' ? null : '80/320', damage: [{ average: 10, dice: null, bonus: 0, type }] },
});
const ATTACKS = [sure('Spear', 'piercing'), sure('Mace', 'bludgeoning'), sure('Bite', 'piercing'), sure('Torch', 'fire'), sure('Icicle', 'cold'), sure('Longbow', 'piercing', 'ranged')];
/** Someone with 1,000 Hit Points who is easy to hit, and fails or makes every save. */
const dummy = (id, save, more = {}) => ({
  ...structuredClone(tough), id, name: id, source: 'test', armor_class: 5, hit_points: 1000, hit_dice: null, gear: null, traits: [],
  saving_throws: Object.fromEntries(ABILITIES.map((ability) => [ability, save])), actions: ATTACKS, ...more,
});
const casts = mage.actions.filter((action) => action.casts).map((action) => ({
  ...action,
  casts: { ...action.casts, save_dc: 60, attack_bonus: 50, spells: [...action.casts.spells, { spell: 'fire-bolt', level: null, per_day: null, note: '' }] },
}));
const people = [dummy('weak', -30), dummy('strong', 30), dummy('caster', 0, { actions: casts }), dummy('giant', -30, { size: 'Huge' }), dummy('worm', -30, { speed: { walk: 30, burrow: 30 } })];

const columns = 'ABCDEFGHIJKLMNOPQRST';
const rows = Array.from({ length: 12 }, (_, i) => i + 1);
const block = (letters, only = rows) => [...letters].flatMap((x) => only.map((y) => `${x}${y}`));
const map = (id, more = {}) => ({ id, name: id, size: [20, 12], light: 'bright', ...more });
const MAPS = [
  map('field'),
  map('dim', { light: 'dim' }),
  map('sunny', { sunlight: true }),
  map('window', { light: 'dim', squares: { sunlight: ['C3'] } }),
  map('river', { squares: { water: block(columns), running: block(columns) } }),
  map('lake', { squares: { water: block(columns) } }),
  map('frozen', { squares: { ice: block(columns) } }),
  map('crag', { floor: 'rock' }),
  // A wall from top to bottom in column F, and the same as natural rock.
  map('rampart', { squares: { wall: block('F') } }),
  map('cliff', { floor: 'rock', squares: { wall: block('F'), rock: block('F') } }),
  // A thin wall with a gap one square wide at row 6.
  map('gap', { walls: [{ from: [5, 0], to: [5, 5], blocks: ['move', 'sight'] }, { from: [5, 6], to: [5, 12], blocks: ['move', 'sight'] }] }),
];
const from = {
  ...content,
  catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, ...Object.fromEntries(people.map((x) => [x.id, x])) } },
  maps: new Map([...content.maps, ...MAPS.map((x) => [x.id, x])]),
};

const fight = (left, right, where = 'field', changes) => arenaFight(left, right, { from, map: where, changes });
const turnOf = (state, id, more) => onTurnOf(state, id, more, from);
const change = (state, by) => changed(state, by, from);
const dice = (state, ...faces) => withDiceIn(from, state, ...faces);
const find = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const hp = (state, id) => viewOf(state, id).hp;
const def = (id) => from.catalog.monsters[id];

/** The entries of the coverage list that name this test as their proof. */
function proven({ name }) {
  const all = Object.entries(content.coverage.monsters).filter(([, { proof }]) => proof?.includes(`${FILE}: ${name}`));
  assert.ok(all.length, 'no monster has this test as its proof');
  return all.map(([key, entry]) => ({ key, id: key.split(':')[0], ability: def(key.split(':')[0]).traits.find((x) => x.name === entry.name) }));
}

const hit = (state, who, name, target, more = {}) => calmly(state, { id: 'test', who, kind: 'attack', target, action: { type: 'attack', id: who, attack: name, target, ...more } });
const path = (...squares) => squares.map((square) => {
  const [, letter, y, altitude] = /^([A-Z])(\d+)(?:@(-?\d+))?$/.exec(square);
  return { x: columns.indexOf(letter), y: Number(y) - 1, ...(altitude ? { altitude: Number(altitude) } : {}) };
});
const going = (who, ...squares) => ({ id: 'test', who, kind: 'move', action: { type: 'move', id: who, path: path(...squares) } });
const goes = (state, who, ...squares) => calmly(state, going(who, ...squares));
const mayGo = (state, who, ...squares) => whyNot(state, going(who, ...squares)).length === 0;
const feet = (state, who, ...squares) => find(goes(state, who, ...squares).state, who).moved;
const speedOf = (state, id, kind = 'walk') => engine.moverOf(state.encounter, context(state), find(state, id)).budgets[kind];
/** What someone took, by type. */
const damageTo = (events, id) => events.filter((e) => e.type === 'hp' && e.who === id).flatMap(({ parts }) => parts ?? []);
/** The damage a trait rolled, with who took it: [who, type, how many dice]. */
const rolledBy = (events) => events.flatMap((e, i) => (e.type === 'damage' && events[i - 1]?.type !== 'attack' ? [[events.slice(i).find(({ type }) => type === 'hp')?.who, e.parts[0].type, e.parts[0].dice.length]] : []));
const d20s = (events, type, who) => events.find((e) => e.type === type && e.who === who).dice.length;
const firstAttack = (id) => def(id).actions.find(({ attack }) => attack);
/** Where a monster in A1 has someone beside it. */
const width = (id) => engine.spaceForSize(def(id).size);
const beside = (id) => `${columns[width(id)]}1`;
const grapple = (copy, by, target, more = {}) => {
  copy.encounter.combatants.find(({ id }) => id === target).conditions.push('grappled');
  copy.encounter.effects.push({ id: 'effect-99', target, condition: 'grappled', label: 'Grapple', source: by, concentration: false, ends: null, escape_dc: 10, escape_skill: null, ends_on: [], repeat_save: null, ...more });
};

// --- light ----------------------------------------------------------------------------------------------

test('sunlight gives Disadvantage on the rolls that the trait names, and shade does not (page 302)', (t) => {
  for (const { key, id, ability } of proven(t)) {
    const { rolls } = ability.light_weakness;
    const { name } = firstAttack(id);
    const swings = (where) => d20s(hit(turnOf(fight([`${id} A1`], [`weak ${beside(id)}`], where), id), id, name, 'weak').events, 'attack', id);
    assert.equal(swings('sunny'), 2, key);
    assert.equal(swings('field'), 1, `${key}, in Bright Light that isn't the sun's`);
    const modes = viewOf(fight([`${id} A1`], ['weak F1'], 'sunny'), id).roll_modes;
    assert.deepEqual(modes.map(({ mode, rolls: which }) => [mode, which]), [['disadvantage', rolls]], key);
  }
});

test('Light Sensitivity counts in any Bright Light, and only for attack rolls (page 274)', (t) => {
  for (const { key, id } of proven(t)) {
    const { name } = firstAttack(id);
    const swings = (where) => d20s(hit(turnOf(fight([`${id} A1`], [`weak ${beside(id)}`], where), id), id, name, 'weak').events, 'attack', id);
    assert.deepEqual(['field', 'sunny', 'dim'].map(swings), [2, 2, 1], key);
    assert.deepEqual(viewOf(fight([`${id} A1`], ['weak F1']), id).roll_modes.map(({ rolls }) => rolls), [['attack']], key);
  }
});

test('a patch of sunlight is Bright Light, and counts only for who is in it', () => {
  const at = (square) => viewOf(fight([`specter ${square}`], ['weak F1'], 'window'), 'specter').roll_modes?.length ?? 0;
  assert.equal(at('C3'), 1);
  assert.equal(at('D3'), 0);
  const swings = (square) => (viewOf(fight([`cloaker ${square}`], ['weak F1'], 'window'), 'cloaker').roll_modes ?? []).length;
  assert.equal(swings('B2'), 1, 'one of the squares of a Large creature is enough');
  assert.equal(swings('D4'), 0);
});

test('a vampire takes 20 Radiant damage when it starts its turn in sunlight (page 334)', (t) => {
  for (const { key, id } of proven(t)) {
    // It could take a Legendary Action first, and doesn't.
    const start = (where) => {
      const state = turnOf(fight(['weak F1'], [`${id} C3`], where), 'weak');
      return calmly(state, legalOptions(state).find((option) => option.id === 'end-turn'));
    };
    assert.deepEqual(damageTo(start('sunny').events, id).map(({ type, amount }) => [type, amount]), [['radiant', 20]], key);
    assert.equal(hp(start('field').state, id), def(id).hit_points, key);
  }
});

// --- water ----------------------------------------------------------------------------------------------

test('a vampire takes 20 Acid damage when it ends its turn in running water, not in still water (page 334)', (t) => {
  for (const { key, id } of proven(t)) {
    const end = (where) => endTurn(turnOf(fight(['weak F1'], [`${id} C3`], where), id));
    assert.deepEqual(damageTo(end('river').events, id).map(({ type, amount }) => [type, amount]), [['acid', 20]], key);
    assert.equal(hp(end('lake').state, id), def(id).hit_points, key);
  }
});

test('every 5 feet moved in water does 1d6 Cold damage to a fire elemental (page 284)', (t) => {
  for (const { key, id } of proven(t)) {
    const go = (where) => goes(turnOf(fight([`${id} A1`], ['strong T12'], where), id), id, 'B1', 'C1');
    const cold = go('lake').events.find((e) => e.type === 'damage');
    assert.deepEqual([cold.parts[0].type, cold.parts[0].dice.length], ['cold', 2], key);
    assert.equal(hp(go('field').state, id), def(id).hit_points, key);
  }
});

test('a Swim Speed crosses water at no extra cost (page 189)', () => {
  const cost = (id) => feet(turnOf(fight([`${id} A1`], ['strong T12'], 'lake'), id), id, 'B1', 'C1');
  assert.equal(cost('crocodile'), 10);
  assert.equal(cost('weak'), 20);
});

test('Cold damage slows a water elemental by 20 feet until the end of its next turn (page 337)', (t) => {
  for (const { key, id } of proven(t)) {
    const speed = (state) => speedOf(state, id);
    const at = turnOf(fight(['weak C1'], [`${id} A1`]), 'weak');
    assert.equal(speed(at), 30, key);
    const chilled = hit(at, 'weak', 'Icicle', id).state;
    assert.equal(speed(chilled), 10, key);
    assert.equal(speed(hit(at, 'weak', 'Mace', id).state), 30, key);
    const its = endTurn(chilled).state;
    assert.equal(speed(its), 10, `${key}, on its next turn`);
    assert.equal(speed(endTurn(its).state), 30, `${key}, after it`);
  }
});

// --- ice, webs, rough ground, walls ----------------------------------------------------------------------

test('ice is Difficult Terrain, except with Ice Walk (page 340)', (t) => {
  const cost = (id) => {
    const state = turnOf(fight([`${id} A1`], ['strong T12'], 'frozen'), id);
    const { step } = engine.moverOf(state.encounter, context(state), find(state, id));
    return step({ x: 0, y: 0 }, { x: 1, y: 0 }, 0).cost;
  };
  assert.equal(cost('weak'), 10);
  for (const { key, id } of proven(t)) assert.equal(cost(id), 5, key);
});

test('webs do not slow whoever has Web Walker (page 353)', (t) => {
  for (const { key, id } of proven(t)) {
    const web = {
      id: 'zone-9', label: 'Web', spell: 'web', by: 'caster', area: { shape: 'cube', size: 40, width: 5 }, point: { x: 1, y: 0 }, difficult: true,
      triggers: [], unaffected: [], damage: [], save: null, ends: null, concentration: false,
    };
    const cost = (who) => {
      const state = turnOf(fight([`${who} A1`], ['caster T12']), who);
      const zone = engine.ZoneSchema.parse(web);
      const { step } = engine.moverOf({ ...state.encounter, zones: [zone] }, context(state), find(state, who));
      return step({ x: 0, y: 0 }, { x: 1, y: 0 }, 0).cost;
    };
    assert.equal(cost('weak'), 10);
    assert.equal(cost(id), 5, key);
  }
});

test('the ground within 10 feet of a gibbering mouther is Difficult Terrain (page 288)', (t) => {
  for (const { key, id } of proven(t)) {
    const state = turnOf(fight(['weak A1'], [`${id} F1`]), 'weak');
    assert.deepEqual([feet(state, 'weak', 'B1'), feet(state, 'weak', 'B1', 'C1'), feet(state, 'weak', 'B1', 'C1', 'D1')], [5, 10, 20], key);
  }
});

test('Spider Climb stops partway up a wall, and not in the open (page 353)', (t) => {
  for (const { key, id } of proven(t)) {
    // Its last column touches the wall in column F.
    const column = columns[5 - width(id)];
    const up = (where, more) => turnOf(fight([`${id} ${column}3`], ['strong T12'], where), id, more);
    assert.equal(mayGo(up('field'), id, `${column}3@5`), false, `${key}, with nothing to climb`);
    const climbs = goes(up('rampart'), id, `${column}3@5`, `${column}4@5`);
    assert.equal(find(climbs.state, id).altitude, 5, key);
    assert.equal(find(climbs.state, id).moved, def(id).speed.climb || def(id).name === 'Swarm of Insects' ? 10 : 20, key);
    assert.equal(find(endTurn(climbs.state).state, id).altitude, 5, `${key} stays there`);
    assert.ok(legalOptions(up('rampart')).some((x) => x.id === `move:${column}3:5-up`), `${key} has it as an option`);
    // Swarms can't fall Prone, and neither can some others.
    if (def(id).condition_immunities.includes('incapacitated')) continue;
    const drops = change(climbs.state, (_, get) => get(id).conditions.push('incapacitated'));
    assert.equal(find(endTurn(drops).state, id).altitude, 0, `${key} falls when it is Incapacitated`);
  }
});

test('someone without Spider Climb cannot hang on a wall', () => {
  assert.equal(mayGo(turnOf(fight(['weak E3'], ['strong T12'], 'rampart'), 'weak'), 'weak', 'E3@5'), false);
});

// --- jumps and holds ---------------------------------------------------------------------------------------

test('the trait sets how far it jumps (pages 346 to 360)', (t) => {
  for (const { key, id, ability } of proven(t)) {
    const state = fight([`${id} A1`], ['strong T12']);
    const limit = (run, up) => engine.jumpLimit(context(state), find(state, id), { run, up });
    const { long, high, run = 0, by_dexterity: nimble } = ability.leap;
    if (nimble) {
      const { dex } = def(id).abilities;
      assert.equal(limit(10, false), dex, key);
      assert.equal(limit(10, true), 3 + Math.floor((dex - 10) / 2), key);
      continue;
    }
    assert.equal(limit(run, false), long, key);
    if (high) assert.equal(limit(0, true), high, key);
    if (run) assert.equal(limit(0, false), Math.floor(def(id).abilities.str / 2), `${key} without the run-up`);
  }
});

test('moving a creature it holds costs a bugbear nothing extra (page 271)', (t) => {
  for (const { key, id } of proven(t)) {
    const cost = (who) => {
      const state = turnOf(fight([`${who} B1`], ['strong C1']), who, (copy) => grapple(copy, who, 'strong'));
      return find(calmly(state, { id: 'test', who, kind: 'move', action: { type: 'move', id: who, path: path('B2', 'B3'), drags: ['strong'] } }).state, who).moved;
    };
    assert.equal(cost(id), 10, key);
    assert.equal(cost('weak'), 20);
  }
});

// --- getting through ----------------------------------------------------------------------------------------

test('it goes through a gap too narrow for its size, and stops only where it fits (page 265)', (t) => {
  for (const { key, id } of proven(t)) {
    const at = (who) => turnOf(fight([`${who} D5`], ['strong T12'], 'gap'), who, (_, get) => { get(who).extra_movement = 60; });
    const through = ['E5', 'F5', 'G5'];
    assert.equal(mayGo(at(id), id, ...through), true, key);
    assert.equal(mayGo(at(id), id, 'E5'), false, `${key} can't stop astride the wall`);
    assert.equal(mayGo(at('ogre'), 'ogre', ...through), false, 'an Ogre does not fit');
    assert.ok(legalOptions(at(id)).some(({ to }) => to === 'G5'), key);
  }
});

test('Incorporeal Movement goes through walls and creatures as Difficult Terrain, and ending in one hurts (page 287)', (t) => {
  for (const { key, id } of proven(t)) {
    const state = turnOf(fight([`${id} E3`], ['strong T12'], 'rampart'), id);
    assert.equal(feet(state, id, 'F3', 'G3'), 15, `${key}: 10 feet into the wall, 5 out of it`);
    const inside = goes(state, id, 'F3').state;
    const { events } = endTurn(inside);
    const [part] = events.find((e) => e.type === 'damage').parts;
    assert.deepEqual([part.type, part.dice.length], ['force', 1], key);
    assert.equal(hp(endTurn(goes(state, id, 'F3', 'G3').state).state, id), def(id).hit_points, key);
    const crowd = turnOf(fight([`${id} E3`], ['weak F3']), id);
    assert.equal(feet(crowd, id, 'F3', 'G3'), 15, `${key} passes an enemy`);
    assert.equal(mayGo(crowd, id, 'F3'), false, `${key} can't stop there`);
  }
  assert.equal(mayGo(turnOf(fight(['weak E3'], ['strong T12'], 'rampart'), 'weak'), 'weak', 'F3'), false);
});

test('it can stop in the space of others, as its trait says (pages 258 to 337)', (t) => {
  for (const { key, id, ability } of proven(t)) {
    const last = columns[width(id) + 1];
    const far = (_, get) => { get(id).extra_movement = 60; }; // fish hardly move on land
    const steps = Array.from({ length: 2 }, (_, i) => `${columns[i + 1]}3`);
    const enemy = turnOf(fight([`${id} A3`], [`weak ${last}3`]), id, far);
    assert.equal(mayGo(enemy, id, ...steps), true, `${key}, an enemy`);
    assert.ok(legalOptions(enemy).some(({ to }) => to === 'C3'), key);
    const friend = turnOf(fight([`${id} A3`, `weak ${last}3`], ['strong T12']), id, far);
    assert.equal(mayGo(friend, id, ...steps), ability.shares_space !== 'enemies', `${key}, a friend`);
    const back = turnOf(fight(['weak A3'], [`${id} B3`]), 'weak');
    assert.equal(mayGo(back, 'weak', 'B3'), ability.shares_space === 'swarm', `${key}, someone else into its space`);
    // It still attacks whoever's space it is in.
    const inside = goes(enemy, id, ...steps).state;
    assert.deepEqual(whyNot(inside, { id: 'test', who: id, kind: 'attack', target: 'weak', action: { type: 'attack', id, attack: def(id).actions.find(({ attack }) => attack)?.name, target: 'weak' } }), [], key);
  }
});

test('whoever ends a turn in the space of an elemental falls Prone, and in a swarm nobody does (page 14)', () => {
  const ends = (id) => {
    const state = goes(turnOf(fight([`${id} A3`], ['weak C3']), id), id, 'B3', 'C3').state;
    return viewOf(endTurn(turnOf(state, 'weak')).state, 'weak').conditions.includes('prone');
  };
  assert.equal(ends('air-elemental'), true);
  assert.equal(ends('swarm-of-rats'), false);
  const own = goes(turnOf(fight(['air-elemental A3'], ['weak C3']), 'air-elemental'), 'air-elemental', 'B3', 'C3').state;
  assert.equal(viewOf(endTurn(own).state, 'air-elemental').conditions.includes('prone'), false);
});

test('a fire elemental burns whoever it comes upon, once a turn (page 284)', (t) => {
  for (const { key, id } of proven(t)) {
    const state = turnOf(fight([`${id} A3`], ['weak C3']), id);
    const once = goes(state, id, 'B3');
    const burns = ({ events }) => rolledBy(events);
    assert.deepEqual(burns(once), [['weak', 'fire', 1]], key);
    const again = goes(goes(once.state, id, 'A3').state, id, 'B3');
    assert.deepEqual(burns(again), [], `${key}, the second time`);
    assert.ok(legalOptions(turnOf(fight([`${id} A3`, 'weak C3'], ['strong T12']), id)).find(({ to }) => to === 'B3').crosses.includes('burns:weak'), `${key} is warned about a friend`);
  }
});

// --- under the ground -----------------------------------------------------------------------------------------

test('a burrower goes under and comes up, paying for the depth, and is out of everyone\'s reach below (page 178)', () => {
  const state = turnOf(fight(['worm C3'], ['strong D3']), 'worm');
  const down = goes(state, 'worm', 'C3@-5').state;
  assert.equal(find(down, 'worm').altitude, -5);
  assert.equal(find(down, 'worm').moved, 5);
  assert.equal(feet(state, 'worm', 'C3@-5', 'D4@-5', 'E4@-5', 'E4'), 20);
  assert.equal(mayGo(state, 'worm', 'D4@-5'), false, 'straight down first');
  assert.equal(mayGo(state, 'worm', 'C3@-10'), false, 'as deep as it is tall');
  assert.equal(mayGo(turnOf(state, 'strong'), 'strong', 'D3@-5'), false, 'nobody without a Burrow Speed');
  const below = turnOf(down, 'strong');
  assert.notDeepEqual(whyNot(below, { who: 'strong', kind: 'attack', target: 'worm', action: { type: 'attack', id: 'strong', attack: 'Mace', target: 'worm' } }), []);
  assert.equal(engine.canSee(below.encounter, context(below), find(below, 'strong'), find(below, 'worm')), false);
  assert.notDeepEqual(whyNot(down, { who: 'worm', kind: 'attack', target: 'strong', action: { type: 'attack', id: 'worm', attack: 'Mace', target: 'strong' } }), [], 'nor does it reach anyone');
  // Fireball goes off above it.
  const cast = applyOption(turnOf(change(fight(['worm C3'], ['caster H3']), (_, get) => { get('worm').altitude = -5; }), 'caster'),
    { id: 'test', who: 'caster', kind: 'spell', action: { type: 'cast', id: 'caster', spell: 'fireball', targets: [], area: { point: { x: 2.5, y: 2.5 } } } });
  assert.equal(hp(cast.state, 'worm'), 1000);
});

test('going under leaves an enemy\'s reach, so it provokes an Opportunity Attack', () => {
  const state = turnOf(fight(['worm C3'], ['strong D3']), 'worm');
  const option = legalOptions(state).find(({ id }) => id === 'move:C3:under');
  assert.deepEqual(option.provokes, ['strong']);
  assert.match(option.label, /^Burrow to C3, 5 feet under the ground/);
  const asked = applyOption(state, option).state;
  assert.equal(legalOptions(asked)[0].kind, 'reaction');
});

test('walls built on the ground do not reach below it, wall squares and water do, and the setting can change it', () => {
  const across = (where, changes) => mayGo(turnOf(fight(['worm E3'], ['strong T12'], where, changes), 'worm'), 'worm', 'E3@-5', 'F3@-5', 'G3@-5', 'G3');
  assert.equal(across('gap'), true);
  assert.equal(across('gap', { 'burrow.under': 'nothing' }), false);
  assert.equal(across('rampart'), false);
  assert.equal(across('lake'), false);
});

test('only Tunneler and Earth Glide go through solid rock, Tunneler at half its Speed (pages 259 and 282)', (t) => {
  assert.equal(mayGo(turnOf(fight(['worm C3'], ['strong T12'], 'crag'), 'worm'), 'worm', 'C3@-5'), false);
  for (const { key, id, ability } of proven(t)) {
    const deep = -5 * width(id);
    const twice = ability.burrows_rock === 'half' ? 2 : 1;
    const cost = (where) => {
      const state = turnOf(fight([`${id} A1`], ['strong T12'], where), id);
      const { step } = engine.moverOf(state.encounter, context(state), find(state, id));
      return [step({ x: 0, y: 0 }, { x: 0, y: 0, altitude: deep }, 0).cost, step({ x: 0, y: 0, altitude: deep }, { x: 1, y: 0, altitude: deep }, 0).cost];
    };
    assert.deepEqual(cost('field'), [-deep, 5], key);
    assert.deepEqual(cost('crag'), [-deep * twice, 5 * twice], key);
    // Under a wall of natural rock, but not under a built one.
    const under = (where) => {
      const state = turnOf(fight([`${id} A1`], ['strong T12'], where), id);
      const next = columns.indexOf('F') - width(id) + 1;
      return engine.moverOf(state.encounter, context(state), find(state, id)).step({ x: next - 1, y: 0, altitude: deep }, { x: next, y: 0, altitude: deep }, 0).why;
    };
    assert.equal(under('cliff'), undefined, key);
    assert.match(under('rampart'), /wall/, key);
  }
});

// --- touch ------------------------------------------------------------------------------------------------------

test('a nonmagical weapon that hurts it corrodes, and is destroyed at -5 (page 265)', (t) => {
  for (const { key, id, ability } of proven(t)) {
    let state = fight([`weak ${beside(id)}`], [`${id} A1`]);
    const bonus = () => viewOf(state, 'weak').attacks.find(({ name }) => name === 'Mace')?.attack_bonus;
    const strike = (name) => {
      const done = hit(dice(turnOf(change(state, (_, get) => {
        get(id).hp = def(id).hit_points;
        Object.assign(get('weak'), { used: { action: false, bonus_action: false, reaction: false }, attacks_left: 0 });
      }), 'weak'), [20, 15]), 'weak', name, id);
      state = done.state;
      return done.events;
    };
    const acid = rolledBy(strike('Mace'));
    assert.deepEqual(acid, ability.corrodes.damage ? [['weak', 'acid', 1]] : [], key);
    assert.equal(bonus(), 49, key);
    strike('Bite');
    strike('Longbow');
    assert.deepEqual(find(state, 'weak').corroded.weapons, { Mace: 1 }, `${key}: teeth and bows are no such weapons`);
    for (let i = 0; i < 4; i++) strike('Mace');
    assert.equal(bonus(), undefined, `${key}: the Mace is gone`);
  }
});

test('a magic weapon does not corrode, and neither does one that does no damage', () => {
  const blessed = change(fight(['weak C1'], ['black-pudding A1']), (copy) => {
    copy.encounter.marks.push(engine.SpellMarkSchema.parse({
      kind: 'modifier', label: 'Magic Weapon', by: 'weak', on: 'weak', ends: null, damage: null,
      modifier: { weapon: { attack: 'Mace', bonus: 1 } },
    }));
  });
  assert.equal(find(hit(turnOf(blessed, 'weak'), 'weak', 'Mace', 'black-pudding').state, 'weak').corroded, undefined);
  // A Black Pudding is immune to Slashing damage, so a nonmagical Scimitar deals none and does not corrode.
  const slashing = dice(turnOf(fight(['bandit C1'], ['black-pudding A1']), 'bandit'), [20, 15]);
  assert.equal(find(hit(slashing, 'bandit', 'Scimitar', 'black-pudding').state, 'bandit').corroded, undefined);
});

test('nobody walks or is pushed into a Gelatinous Cube (page 286)', (t) => {
  for (const { key, id } of proven(t)) {
    const state = fight(['weak B2'], [`${id} C2`]);
    assert.equal(mayGo(turnOf(state, 'weak'), 'weak', 'C2'), false, `${key}: cannot walk in`);
    const shove = (where) => calmly(turnOf(where, 'strong'), {
      id: 'test', who: 'strong', kind: 'attack', target: 'weak',
      action: { type: 'unarmed', id: 'strong', target: 'weak', option: 'shove', shove: 'push' },
    });
    assert.deepEqual(find(shove(fight(['strong A2'], ['weak B2'])).state, 'weak').position, { x: 2, y: 1 }, 'sanity: open square takes the push');
    assert.deepEqual(find(shove(fight(['strong A2'], ['weak B2', `${id} C2`])).state, 'weak').position, { x: 1, y: 1 }, `${key}: not pushed in`);
  }
});

test('whoever touches a mimic sticks to it, and escapes with Disadvantage (page 308)', (t) => {
  for (const { key, id } of proven(t)) {
    const state = turnOf(fight(['weak B1'], [`${id} A1`]), 'weak');
    const stuck = hit(state, 'weak', 'Bite', id).state;
    const hold = stuck.encounter.effects.find(({ target }) => target === 'weak');
    assert.deepEqual([hold.condition, hold.source, hold.escape_dc], ['grappled', id, 13], key);
    const tries = applyOption(turnOf(stuck, 'weak', (_, get) => { get('weak').used.action = false; }), { id: 'test', who: 'weak', kind: 'action', action: { type: 'escape', id: 'weak' } });
    assert.equal(d20s(tries.events, 'check', 'weak'), 2, key);
    assert.equal(hit(state, 'weak', 'Mace', id).state.encounter.effects.length, 0, `${key}: not with a weapon`);
    const shown = turnOf(fight(['weak B1'], [`${id} A1`], 'field', { 'mimic.form': 'own_form' }), 'weak');
    assert.equal(hit(shown, 'weak', 'Bite', id).state.encounter.effects.length, 0, `${key}: not in its own form`);
  }
});

test('a barbed devil hurts whoever it holds and whoever holds it (page 262)', (t) => {
  for (const { key, id } of proven(t)) {
    for (const [by, held] of [[id, 'weak'], ['weak', id]]) {
      const state = turnOf(fight(['weak B1', 'strong F1'], [`${id} A1`]), 'strong', (copy) => grapple(copy, by, held));
      const { encounter: { order } } = state;
      const before = order[(order.indexOf(id) + order.length - 1) % order.length];
      const { events } = endTurn(turnOf(state, before));
      assert.deepEqual(rolledBy(events), [['weak', 'piercing', 1]], `${key}, held by ${by}`);
    }
  }
});

test('a stake through the heart destroys a vampire spawn that is Incapacitated (page 334)', (t) => {
  for (const { key, id } of proven(t)) {
    const at = (condition, changes) => turnOf(fight(['weak B1'], [`${id} A1`], 'field', changes), 'weak', (_, get) => { if (condition) get(id).conditions.push(condition); });
    const gone = (state, attack) => find(hit(state, 'weak', attack, id).state, id).defeated;
    assert.equal(gone(at('incapacitated'), 'Spear'), true, key);
    assert.equal(gone(at(null), 'Spear'), false, key);
    assert.equal(gone(at('incapacitated'), 'Mace'), false, key);
    assert.equal(gone(at('incapacitated'), 'Bite'), false, key);
    assert.equal(gone(at('incapacitated', { 'vampire.stake': 'never' }), 'Spear'), false, key);
  }
});

// --- what comes over it -------------------------------------------------------------------------------------------

test('it regains 10 Hit Points at the start of its turn, and nothing at 0 (page 312)', (t) => {
  for (const { key, id } of proven(t)) {
    const start = (now, defeated = false) => hp(endTurn(turnOf(fight(['weak F1'], [`${id} A1`, 'strong A8']), 'strong', (copy, get) => {
      Object.assign(get(id), { hp: now, defeated });
      copy.encounter.order = ['strong', id, 'weak'];
      copy.encounter.turn = 0;
    })).state, id);
    assert.equal(start(20), 30, key);
    assert.equal(start(def(id).hit_points - 3), def(id).hit_points, key);
    assert.equal(start(0, true), 0, key);
    // At 0 Hit Points it dies, unlike a Troll.
    const last = turnOf(fight(['weak F1'], [`${id} ${columns[5 - width(id)]}1`]), 'weak', (_, get) => { get(id).hp = 5; });
    assert.equal(find(hit(last, 'weak', 'Mace', id).state, id).defeated, true, key);
  }
});

test('a Bloodied golem goes berserk on a 6, attacks whoever is nearest, and stops when it is healed (page 274)', (t) => {
  for (const { key, id } of proven(t)) {
    const half = Math.floor(def(id).hit_points / 2);
    const scene = (now, face) => {
      const state = turnOf(fight([`${id} A1`, `weak ${beside(id)}`], ['strong H1']), 'strong', (copy, get) => {
        get(id).hp = now;
        copy.encounter.order = ['strong', id, 'weak'];
        copy.encounter.turn = 0;
      });
      return endTurn(dice(state, [6, face])).state;
    };
    assert.equal(find(scene(half, 5), id).berserk, undefined, key);
    assert.equal(find(scene(half + 1, 6), id).berserk, undefined, `${key}, not Bloodied`);
    const wild = scene(half, 6);
    assert.equal(find(wild, id).berserk, true, key);
    const { name } = firstAttack(id);
    const at = (state, target) => whyNot(state, { who: id, kind: 'attack', target, action: { type: 'attack', id, attack: name, target } });
    assert.deepEqual(at(wild, 'weak'), [], `${key} attacks its friend`);
    assert.ok(legalOptions(wild).some(({ kind, target }) => kind === 'attack' && target === 'weak'), key);
    assert.notDeepEqual(at(scene(half, 5), 'weak'), [], `${key} doesn't otherwise`);
    const healed = endTurn(change(wild, (copy, get) => {
      get(id).hp = half + 1;
      copy.encounter.turn = 0;
    })).state;
    assert.equal(find(healed, id).berserk, undefined, `${key}, healed`);
  }
});

test('Fire damage gives a flesh golem Disadvantage until the end of its next turn (page 285)', (t) => {
  for (const { key, id } of proven(t)) {
    const { name } = firstAttack(id);
    const burnt = hit(turnOf(fight([`weak ${beside(id)}`], [`${id} A1`]), 'weak'), 'weak', 'Torch', id).state;
    const its = endTurn(burnt).state;
    assert.equal(d20s(hit(its, id, name, 'weak').events, 'attack', id), 2, key);
    const later = turnOf(endTurn(its).state, id);
    assert.equal(d20s(hit(later, id, name, 'weak').events, 'attack', id), 1, key);
  }
});

test('attack rolls against a steam mephit have Disadvantage unless it is Incapacitated (page 308)', (t) => {
  for (const { key, id } of proven(t)) {
    const swings = (conditions) => hit(turnOf(fight(['weak B1'], [`${id} A1`]), 'weak', (_, get) => get(id).conditions.push(...conditions)), 'weak', 'Mace', id).events;
    assert.equal(d20s(swings([]), 'attack', 'weak'), 2, key);
    assert.equal(d20s(swings(['incapacitated']), 'attack', 'weak'), 1, key);
  }
});

test('the invisible stalker is Invisible from the start (page 301)', (t) => {
  for (const { key, id } of proven(t)) {
    const state = turnOf(fight(['weak C1'], [`${id} A1`]), 'weak');
    assert.ok(viewOf(state, id).conditions.includes('invisible'), key);
    assert.equal(engine.canSee(state.encounter, context(state), find(state, 'weak'), find(state, id)), false, key);
  }
});

test('a marilith has its Reaction back on every turn (page 306)', (t) => {
  for (const { key, id } of proven(t)) {
    const spent = turnOf(fight([`${id} A1`, 'strong A8'], ['weak F1']), 'weak', (_, get) => {
      get(id).used.reaction = true;
      get('strong').used.reaction = true;
    });
    const next = endTurn(change(spent, (copy) => {
      copy.encounter.order = ['weak', 'caster', id, 'strong'].filter((x) => copy.encounter.combatants.some((c) => c.id === x));
      copy.encounter.turn = copy.encounter.order.indexOf('weak');
    })).state;
    assert.equal(find(next, id).used.reaction, false, key);
    assert.equal(find(next, 'strong').used.reaction, true, 'nobody else has');
  }
});

test('spells miss a rakshasa and it makes its saves against them, but Bless opens it to Piercing weapons (page 317)', (t) => {
  for (const { key, id } of proven(t)) {
    const state = turnOf(fight(['caster H1'], [`${id} A1`]), 'caster');
    const fireball = applyOption(dice(state, [6, 6]), { id: 'test', who: 'caster', kind: 'spell', action: { type: 'cast', id: 'caster', spell: 'fireball', targets: [], area: { point: { x: 0.5, y: 0.5 } } } });
    const save = fireball.events.find((e) => e.type === 'save');
    assert.equal(save.success, true, `${key}, against DC 60`);
    const lost = def(id).hit_points - hp(fireball.state, id);
    const { total } = fireball.events.find((e) => e.type === 'damage');
    assert.equal(lost, Math.floor(total / 2), `${key} still takes half`);
    const bless = engine.SpellMarkSchema.parse({ kind: 'modifier', label: 'Bless', by: 'weak', on: 'weak', ends: null, damage: null, modifier: { dice: '1d4', rolls: ['attack', 'save'] } });
    const lose = (attack, blessed) => def(id).hit_points - hp(hit(turnOf(fight(['weak B1'], [`${id} A1`]), 'weak', (copy) => { if (blessed) copy.encounter.marks.push(bless); }), 'weak', attack, id).state, id);
    assert.deepEqual([lose('Spear', true), lose('Spear', false), lose('Bite', true), lose('Mace', true)], [20, 10, 10, 10], key);
  }
});

test('a spell\'s attack roll misses a rakshasa even on a 20', () => {
  const cast = (target) => applyOption(dice(turnOf(fight(['caster H1'], [`${target} A1`]), 'caster'), [20, 20]), { id: 'test', who: 'caster', kind: 'spell', target, action: { type: 'cast', id: 'caster', spell: 'fire-bolt', targets: [target] } });
  assert.equal(cast('rakshasa').events.find((e) => e.type === 'attack').hit, false);
  assert.equal(cast('weak').events.find((e) => e.type === 'attack').hit, true);
});

test('a shield guardian takes half of what the first ally on its side takes within 60 feet, rounded up (page 323)', (t) => {
  for (const { key, id } of proven(t)) {
    const lost = (where, changes) => {
      const state = turnOf(fight(['strong B1'], [`weak A1`, `caster A2`, `${id} ${where}`], 'field', changes), 'strong', (copy) => {
        copy.encounter.combatants.find((c) => c.id === 'weak').hp = 1000;
      });
      const done = hit(state, 'strong', 'Mace', 'weak').state;
      return [1000 - hp(done, 'weak'), def(id).hit_points - hp(done, id)];
    };
    assert.deepEqual(lost('E1'), [5, 5], key);
    assert.deepEqual(lost('P1'), [10, 0], `${key}, too far away`);
    assert.deepEqual(lost('E1', { 'guardian.amulet': 'nobody' }), [10, 0], key);
  }
});

test('a half-dragon resists the damage of its Draconic Origin, fire unless the setting says otherwise (page 297)', (t) => {
  for (const { key, id } of proven(t)) {
    const lost = (attack, changes) => def(id).hit_points - hp(hit(turnOf(fight(['weak B1'], [`${id} A1`], 'field', changes), 'weak'), 'weak', attack, id).state, id);
    assert.deepEqual([lost('Torch'), lost('Icicle')], [5, 10], key);
    assert.deepEqual([lost('Torch', { 'halfDragon.origin': 'cold' }), lost('Icicle', { 'halfDragon.origin': 'cold' })], [10, 5], key);
  }
});

test('a swarm of insects climbs at 20 feet, or flies if the setting says so (page 361)', () => {
  const speeds = (changes) => {
    const state = fight(['swarm-of-insects A1'], ['strong T12'], 'field', changes);
    return ['climb', 'fly'].map((kind) => speedOf(state, 'swarm-of-insects', kind));
  };
  assert.deepEqual(speeds(), [20, 0]);
  assert.deepEqual(speeds({ 'insects.speed': 'fly' }), [0, 20]);
});

// --- Exhaustion -----------------------------------------------------------------------------------------------------

test('each level of Exhaustion takes 2 from a monster\'s D20 Tests and 5 feet from its Speed (page 181)', () => {
  const tired = (level) => turnOf(fight(['weak B1'], ['strong A1']), 'weak', (_, get) => { if (level) get('weak').exhaustion = level; });
  const speed = (state) => speedOf(state, 'weak');
  assert.deepEqual([0, 1, 3].map((level) => speed(tired(level))), [30, 25, 15]);
  const total = (level) => {
    const { dice: [d20], total: sum } = hit(tired(level), 'weak', 'Mace', 'strong').events.find((e) => e.type === 'attack');
    return sum - (d20.value ?? d20);
  };
  assert.deepEqual([total(0), total(3)], [50, 44]);
  const save = (level) => applyOption(turnOf(fight(['caster H1'], ['strong A1']), 'caster', (_, get) => { if (level) get('strong').exhaustion = level; }),
    { id: 'test', who: 'caster', kind: 'spell', action: { type: 'cast', id: 'caster', spell: 'fireball', targets: [], area: { point: { x: 0.5, y: 0.5 } } } }).events.find((e) => e.type === 'save');
  const bonus = ({ dice: [d20], total: sum }) => sum - (d20.value ?? d20);
  assert.equal(bonus(save(0)) - bonus(save(2)), 4);
});
