// P36: the Cauldron Witch, against her part of the build kit (witch_build_kit_rules.md V4). Each test
// quotes the line it checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { hero } from './heroes.js';
import { at, FAIL, find, ids, later, lost, only, scene, take, tough, until } from './spell-scenes.js';

const { catalog } = content;
/** An open field with a wall from top to bottom, between columns E and F. */
const FIELD = content.maps.get('open-field-20x12');
content.maps.set('halved-field', { ...FIELD, id: 'halved-field', walls: [{ from: [5, 0], to: [5, 12], blocks: ['move', 'sight'] }] });
const cauldron = (level, ...wanted) => hero('witch', level, { wanted: ['cauldron-witch', ...wanted], name: ['cauldron', level, ...wanted].join('-') });
const sheetOf = (who) => {
  const build = content.characters.get(who);
  return engine.computePlaySheet(build, engine.createState(build, catalog), catalog);
};
/** Puts these brews in her pack: "tonic:variant" for one brewed against something. */
const holding = (who, items) => (copy) => {
  const { inventory } = copy.characters[who].state;
  items.forEach((written, n) => {
    const [item, variant = null] = written.split(':');
    inventory.push({ ...inventory[0], id: `brew-${n}`, item, variant, base: null, qty: 1, equipped: false });
  });
};
/** A witch at C3 with these brews, a fighter beside her and a tough 25 feet away. */
const brewing = (who, brews, change = () => {}, enemies = ['tough H3']) => scene([`${who} C3`, 'fighter D3'], enemies, who, (copy, get) => {
  get('crann').position = { x: 0, y: 11 };
  tough(...enemies.map((x) => x.split(' ')[0]))(copy, get);
  holding(who, brews)(copy);
  change(copy, get);
});
const brewsLeft = (state, who) => state.characters[who].state.inventory.filter(({ id }) => id.startsWith('brew-')).map(({ item }) => item);
const BOIL = 'feature:witch:boil-over';
const mephits = (state) => state.encounter.combatants.filter(({ summon, defeated }) => summon?.source === 'witch:boil-over' && !defeated);
const forms = (state) => [...new Set(legalOptions(state).filter(({ action }) => action.feature === 'witch:boil-over').map(({ action }) => action.summon.forms[0].replace('-mephit', '')))].sort();
const boil = (state, who, form, item) => {
  const from = later(state, who);
  const option = legalOptions(from).find(({ action }) => action.feature === 'witch:boil-over' && action.summon.forms[0] === `${form}-mephit`
    && (!item || from.characters[who].state.inventory.find(({ id }) => id === action.item).item === item));
  assert.ok(option, `no ${form} to boil over`);
  return take(from, option);
};

// --- Boil Over ----------------------------------------------------------------------------------

test('Boil Over: "learns two extra Common recipes"', () => {
  for (const level of [2, 5, 9, 20]) {
    const mine = sheetOf(cauldron(level)).recipes;
    assert.equal(new Set(mine).size, mine.length);
    assert.equal(mine.length, sheetOf(hero('witch', level)).recipes.length + 2, `level ${level}`);
  }
  const build = content.characters.get(cauldron(2));
  const [, extra] = Object.entries(build.choices).find(([key]) => key.endsWith('#cauldron_recipes'));
  assert.equal(extra.length, 2);
  for (const id of extra) assert.equal(catalog.magic_items[id].rarity, 'Common', id);
});

test('Boil Over: "one extra brew charge per long rest" is on her sheet', () => {
  const texts = JSON.stringify(catalog.subclasses['cauldron-witch'].features[2]);
  assert.match(texts, /brew/i);
  assert.match(texts, /one (extra|more)|extra brew/i);
});

test('Boil Over: a Bonus Action turns one finished brew, of any recipe, into an ice mephit', () => {
  const who = cauldron(2);
  for (const item of ['witchfire-flask', 'healing-draught', 'smoke-pot']) {
    const start = brewing(who, [item]);
    assert.deepEqual(forms(start), ['ice']);
    const option = legalOptions(start).find(({ action }) => action.feature === 'witch:boil-over');
    assert.equal(option.cost, 'bonus_action');
    const { state } = take(start, option);
    assert.deepEqual(brewsLeft(state, who), []);
    const [mephit, ...others] = mephits(state);
    assert.equal(others.length, 0);
    assert.equal(mephit.side, at(state, who).side);
    assert.equal(at(state, who).used.bonus_action, true);
    assert.ok(!ids(later(state, who)).some((id) => id.startsWith(BOIL)), 'no brew left to boil');
  }
});

test('Boil Over: the mephits have the stat blocks of the SRD', () => {
  const who = cauldron(10);
  for (const form of ['ice', 'steam', 'magma']) {
    const { state } = boil(brewing(who, ['smoke-pot']), who, form);
    const mine = engine.monsterDef({ catalog, characters: {} }, mephits(state)[0]);
    const printed = catalog.monsters[`${form}-mephit`];
    for (const key of ['armor_class', 'hit_points', 'speed', 'abilities', 'saving_throws', 'vulnerabilities', 'immunities', 'condition_immunities', 'creature_type', 'size']) {
      assert.deepEqual(mine[key], printed[key], `${form}: ${key}`);
    }
    const plain = ({ name, attack, save, recharge }) => ({ name, recharge, bonus: attack?.bonus, dc: save?.dc, area: save?.area, damage: (attack ?? save)?.damage?.map(({ dice, bonus, type }) => [dice, bonus ?? 0, type]) });
    assert.deepEqual(mine.actions.map(plain), printed.actions.map(plain), form);
    assert.deepEqual(mine.traits.map(plain), printed.traits.map(plain), form);
  }
});

test('Boil Over: "Mephits act right after her turn", and they fight', () => {
  const who = cauldron(2);
  const { state } = boil(brewing(who, ['smoke-pot']), who, 'ice');
  const { order } = state.encounter;
  const [mephit] = mephits(state);
  // Her familiar, which also acts right after her, is the only one between them.
  assert.deepEqual(order.slice(order.indexOf(who), order.indexOf(who) + 3), [who, 'crann', mephit.id]);
  const next = until(state, mephit.id).state;
  assert.equal(next.encounter.order[next.encounter.turn], mephit.id);
  assert.ok(legalOptions(next).some(({ kind, action }) => kind === 'attack' && action.attack === 'Claw'));
});

test('Boil Over: a mephit lasts "for 1 minute"', () => {
  const who = cauldron(2);
  let { state } = boil(brewing(who, ['smoke-pot']), who, 'ice');
  for (let round = 1; round <= 9; round++) ({ state } = until(state, who));
  assert.equal(mephits(state).length, 1, 'still there after nine rounds');
  ({ state } = until(state, who));
  state = take(state, 'end-turn').state;
  assert.equal(mephits(state).length, 0);
});

test('one mephit at a time at level 2, "two mephits at a time" at 6 and three at 10', () => {
  for (const [level, most, kinds] of [[2, 1, ['ice']], [5, 1, ['ice']], [6, 2, ['ice', 'steam']], [9, 2, ['ice', 'steam']], [10, 3, ['ice', 'magma', 'steam']], [20, 3, ['ice', 'magma', 'steam']]]) {
    const who = cauldron(level);
    let state = brewing(who, ['smoke-pot', 'smoke-pot', 'smoke-pot', 'smoke-pot']);
    assert.deepEqual(forms(state), kinds, `level ${level}`);
    for (let i = 0; i < 4; i++) {
      // Each is marked by its Hit Points, so that the one that goes can be told.
      state = later(state, who, (copy) => { for (const x of mephits(copy)) if (x.hp >= 21) x.hp = i; });
      ({ state } = boil(state, who, 'ice'));
      const there = Array.from({ length: Math.min(i + 1, most) }, (_, n) => (n ? i + 1 - n : level < 14 ? 21 : 21 + level));
      assert.deepEqual(mephits(state).map(({ hp }) => hp).sort((x, y) => y - x), there.sort((x, y) => y - x), `level ${level}: the oldest goes first`);
    }
  }
});

test("a mephit's own death burst and breath work, and hurt whoever they reach", () => {
  const who = cauldron(2);
  let { state } = boil(brewing(who, ['smoke-pot']), who, 'ice');
  const [mephit] = mephits(state);
  state = later(state, mephit.id, (_, get) => { get(mephit.id).position = { x: 6, y: 2 }; });
  const breath = legalOptions(state).find(({ id }) => id.includes('Frost Breath'));
  assert.ok(breath);
  assert.ok(lost(take(state, breath, { dice: [FAIL] }).events, 'tough') > 0);
  state = later(state, 'tough', (_, get) => { get(mephit.id).hp = 1; });
  const mace = legalOptions(state).find(({ kind, target }) => kind === 'attack' && target === mephit.id);
  const dead = take(state, mace, { dice: [[20, 19], [20, 19], FAIL] });
  assert.ok(at(dead.state, mephit.id)?.defeated ?? true);
  assert.ok(only(dead.events, 'save').some((e) => e.who === 'tough' && e.ability === 'con'));
});

// Allen, 26 December 2026: "Boil Over needs sight".
test('Boil Over: only in a space she can see', () => {
  const who = cauldron(2);
  const offers = (state) => legalOptions(state).filter(({ action }) => action.feature === 'witch:boil-over');
  const start = brewing(who, ['smoke-pot']);
  const [option] = offers(start);
  assert.ok(option.choose.to.squares.length > 20);
  const blind = brewing(who, ['smoke-pot'], (copy) => { copy.characters[who].state.conditions.push('blinded'); });
  assert.deepEqual(offers(blind), []);
  assert.match(whyNot(blind, option).join(), /can't see .* Boil Over needs that/);
  const shut = scene([`${who} C3`, 'fighter D3'], ['tough H3'], who, (copy, get) => {
    get('crann').position = { x: 0, y: 11 };
    holding(who, ['smoke-pot'])(copy);
  }, { map: 'halved-field' });
  const [behind] = offers(shut);
  assert.ok(behind.choose.to.squares.length > 0);
  assert.ok(behind.choose.to.squares.every((name) => name.charCodeAt(0) < 'F'.charCodeAt(0)), behind.choose.to.squares.join());
  assert.match(whyNot(shut, { ...behind, action: { ...behind.action, to: { x: 6, y: 2 } } }).join(), /can't see/);
});

// --- Potent Brewing -----------------------------------------------------------------------------

test('Potent Brewing: "her brews come out as their strong versions from level 6 instead of 9"', () => {
  const dice = (who) => {
    const start = brewing(who, ['witchfire-flask']);
    const option = legalOptions(start).find(({ action }) => action.item === 'witchfire-flask');
    return only(take(start, option, { dice: [FAIL] }).events, 'damage')[0]?.parts[0].formula;
  };
  assert.deepEqual([5, 6, 8, 9].map((level) => dice(cauldron(level))), ['2d6', '4d6', '4d6', '4d6']);
  assert.deepEqual([6, 8, 9].map((level) => dice(hero('witch', level))), ['2d6', '2d6', '4d6']);
});

test('Potent Brewing: her own brews are strong beside a witch of a higher level, and an ally gets the best', () => {
  const [mine, seer] = [cauldron(6), hero('witch', 8)];
  const dice = (user) => {
    const state = scene([`${mine} C3`, `${seer} C5`, 'fighter D3'], ['tough H3'], user, (copy, get) => {
      tough('tough')(copy, get);
      for (const id of [mine, seer, 'fighter']) holding(id, ['witchfire-flask'])(copy);
    });
    const flask = legalOptions(state).find(({ action }) => action.item === 'witchfire-flask');
    return only(take(state, flask, { dice: [FAIL] }).events, 'damage')[0].parts[0].formula;
  };
  assert.equal(dice(mine), '4d6');
  assert.equal(dice(seer), '2d6', 'her own, and not the strong ones of the other');
  assert.equal(dice('fighter'), '4d6');
});

// --- Master of the Cauldron ---------------------------------------------------------------------

const MASTER = 'feature:witch:master-of-the-cauldron';

test('Master of the Cauldron: a Bonus Action turns one finished brew into another recipe she knows', () => {
  const who = cauldron(10, 'healing-draught', 'witchfire-flask');
  const start = brewing(who, ['smoke-pot']);
  const { recipes } = sheetOf(who);
  const into = legalOptions(start).filter(({ action }) => action.feature === 'witch:master-of-the-cauldron');
  assert.deepEqual([...new Set(into.map(({ action }) => action.becomes))].sort(), recipes.filter((x) => x !== 'smoke-pot').sort());
  const option = find(start, `${MASTER}:smoke-pot:witchfire-flask`);
  assert.equal(option.cost, 'bonus_action');
  const { state } = take(start, option);
  assert.ok(!state.characters[who].state.inventory.some(({ item }) => item === 'smoke-pot'));
  assert.equal(state.characters[who].state.inventory.filter(({ item }) => item === 'witchfire-flask').length, 1);
});

test('Master of the Cauldron: "using its strong version", once per Short or Long Rest, and not before level 10', () => {
  const who = cauldron(10, 'witchfire-flask');
  const { state } = take(brewing(who, ['smoke-pot', 'smoke-pot']), `${MASTER}:smoke-pot:witchfire-flask`);
  const next = later(state, who);
  assert.ok(!ids(next).some((id) => id.startsWith(MASTER)));
  const flask = legalOptions(next).find(({ action }) => action.item === 'witchfire-flask');
  assert.equal(only(take(next, flask, { dice: [FAIL] }).events, 'damage')[0].parts[0].formula, '4d6');
  assert.equal(sheetOf(who).play.uses.find(({ key }) => key === 'witch:master-of-the-cauldron').recharge, 'short');
  const low = cauldron(9, 'witchfire-flask');
  assert.ok(!ids(brewing(low, ['smoke-pot'])).some((id) => id.startsWith(MASTER)));
});

// --- The Great Cauldron -------------------------------------------------------------------------

const GREAT = 'feature:witch:the-great-cauldron';

test('The Great Cauldron: "she and each ally she chooses within 30 ft gain its effect"', () => {
  const who = cauldron(14, 'healing-draught');
  const near = hero('rogue', 5);
  const start = scene([`${who} C3`, `${near} H3`, 'fighter T3'], ['tough T10'], who, (copy, get) => {
    tough('tough')(copy, get);
    holding(who, ['healing-draught'])(copy);
    for (const id of [who, near, 'fighter']) copy.characters[id].state.hp.current = 5;
  });
  const option = find(start, `${GREAT}:healing-draught`);
  assert.equal(option.cost, 'action');
  const { state } = take(start, option);
  const now = (id) => viewOf(state, id).hp;
  assert.ok(now(who) > 5 && now(near) > 5);
  assert.equal(now('fighter'), 5, 'farther than 30 feet');
  assert.deepEqual(brewsLeft(state, who), []);
  // Only those she chooses.
  const alone = take(start, option, { change: { targets: [] } }).state;
  assert.equal(viewOf(alone, near).hp, 5);
});

test('The Great Cauldron: "once per long rest", only a support brew, and not before level 14', () => {
  const who = cauldron(14, 'healing-draught');
  const start = brewing(who, ['healing-draught', 'vigor-broth', 'smoke-pot']);
  assert.ok(!ids(start).some((id) => id.startsWith(`${GREAT}:smoke-pot`)));
  const { state } = take(start, `${GREAT}:healing-draught`);
  assert.ok(!ids(later(state, who)).some((id) => id.startsWith(GREAT)));
  assert.equal(sheetOf(who).play.uses.find(({ key }) => key === 'witch:the-great-cauldron').recharge, 'long');
  assert.ok(!ids(brewing(cauldron(13), ['healing-draught'])).some((id) => id.startsWith(GREAT)));
});

test("The Great Cauldron: each mephit adds her witch level to its Hit Points, uses her attack bonus and save DC, and adds her Proficiency Bonus to its damage", () => {
  for (const level of [14, 17, 20]) {
    const who = cauldron(level);
    const sheet = sheetOf(who);
    const { save_dc: dc, attack_bonus: hits } = sheet.spellcasting.find(({ list }) => list === 'witch');
    const pb = sheet.proficiency_bonus;
    for (const form of ['ice', 'steam', 'magma']) {
      const { state } = boil(brewing(who, ['smoke-pot']), who, form);
      const mine = engine.monsterDef({ catalog, characters: {} }, mephits(state)[0]);
      const printed = catalog.monsters[`${form}-mephit`];
      assert.equal(mine.hit_points, printed.hit_points + level);
      assert.equal(mephits(state)[0].hp, printed.hit_points + level);
      const all = [...mine.actions, ...mine.traits];
      for (const was of [...printed.actions, ...printed.traits]) {
        const now = all.find(({ name }) => name === was.name);
        if (was.attack) assert.deepEqual([now.attack.bonus, now.attack.damage[0].bonus], [hits, was.attack.damage[0].bonus + pb], `${form} ${was.name}`);
        if (was.save) assert.equal(now.save.dc, dc, `${form} ${was.name}`);
        if (was.save?.damage?.length) assert.equal(now.save.damage[0].bonus ?? 0, (was.save.damage[0].bonus ?? 0) + pb, `${form} ${was.name}`);
      }
    }
  }
});

// --- Invisibility -------------------------------------------------------------------------------

test("a flask that deals damage ends its thrower's Invisibility (SRD p. 143); one that deals none, or a healing brew, does not", () => {
  const who = cauldron(3, 'witchfire-flask');
  const unseenAfter = (brew, enemy = 'tough') => {
    const start = brewing(who, [brew], (copy) => {
      copy.encounter.effects.push({ id: 'unseen', target: who, condition: 'invisible', label: 'Invisibility', source: 'fighter', ends_on: ['acting'] });
      copy.characters[who].state.conditions.push('invisible');
    }, [`${enemy} H3`]);
    const { state } = take(start, legalOptions(start).find(({ action }) => action.item === brew), { dice: [FAIL] });
    return state.encounter.effects.some(({ id }) => id === 'unseen');
  };
  assert.equal(unseenAfter('witchfire-flask'), false);
  assert.equal(unseenAfter('witchfire-flask', 'fire-elemental'), true, 'immune to Fire');
  assert.equal(unseenAfter('healing-draught'), true);
});
