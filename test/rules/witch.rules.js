// P08: the build kit witch (witch_build_kit_rules.md V4), Ailsa's numbers, and Crann.
//
// "Done when" in the Build Plan gives the chances. Every one is counted here over the 20 faces of
// the d20, not sampled.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, createFight, legalOptions, observe, viewOf } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { squareName } from '../../src/core/grid.js';
import { decide } from '../../src/ai/decide.js';
import { calmly, changed, content, endTurn, fight, onTurnOf, optionCalled, play, withDice } from './arena.js';

const only = (events, type) => events.filter((event) => event.type === type);
const faces = Array.from({ length: 20 }, (_, i) => i + 1);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const conditions = (state, id) => viewOf(state, id).conditions;
const hp = (state, id) => viewOf(state, id).hp;
const ids = (state) => legalOptions(state).map(({ id }) => id);
const witch = 'ailsa-kit';
const EYE = 'feature:witch:evil-eye';
const LIMBS = 'feature:witch:heavy-limbs';
const FATE = 'feature:witch:marked-fate';

const sheetOf = (state) => engine.computePlaySheet(content.characters.get(witch), state.characters[witch].state, content.catalog);
const left = (state, name) => {
  const { max, spent } = sheetOf(state).play.uses.find(({ key }) => key === `witch:${name}`);
  return max - spent;
};
const scene = (one, two, who, change = () => {}, setup) =>
  onTurnOf(fight(one, two, setup), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, get);
  });
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } });
    delete get(who).attacked;
    change(copy, get);
  });
function option(state, id) {
  const found = optionCalled(state, id);
  if (!found) throw new Error(`${id} isn't an option. There are: ${ids(state).filter((x) => !x.startsWith('move')).join(', ')}`);
  return found;
}
const take = (state, id, change = {}) => {
  const found = structuredClone(option(state, id));
  Object.assign(found.action, change);
  const done = applyOption(state, found);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], id);
  return done;
};
const chance = (test) => faces.filter(test).length / 20;
/** Moves along squares, up to the first Reaction. */
const walk = (state, id, ...path) => applyOption(state, { action: { type: 'move', id, path } });
const carrying = (...items) => (copy) => {
  for (const item of items) copy.characters[witch].state.inventory.push({ ...copy.characters[witch].state.inventory[0], id: `test-${item}`, item, qty: 1, equipped: false });
};

test("Ailsa has the numbers of characters_stage1.md", () => {
  const sheet = sheetOf(fight([`${witch} C3`], ['tough H3']));
  assert.deepEqual(['str', 'dex', 'con', 'int', 'wis', 'cha'].map((a) => sheet.saving_throws[a].modifier), [-1, 1, 2, 0, 5, 2]);
  assert.deepEqual([sheet.armor_class.total, sheet.max_hp.total, sheet.initiative.total, sheet.speed.total, sheet.passive_perception], [12, 30, 1, 30, 13]);
  assert.deepEqual([sheet.spellcasting[0].save_dc, sheet.spellcasting[0].attack_bonus, sheet.spell_slots], [13, 5, [3, 2]]);
  assert.deepEqual(sheet.play.uses.filter(({ key }) => key.startsWith('witch:')).map(({ name, max, recharge }) => [name, max, recharge]), [
    ['Curse Points', 2, 'short'], ['Charm Charges', 3, 'long'], ['Marked Fate (skipped Reactions)', 2, 'long'],
  ]);
  assert.deepEqual(sheet.attacks.filter(({ weapon }) => weapon).map((a) => [a.name, a.attack_bonus, a.damage_parts[0].dice, a.damage_parts[0].bonus]), [['Quarterstaff', 1, '1d6', -1], ['Sickle', 1, '1d4', -1]]);
  for (const spell of ['vicious-mockery', 'thorn-whip', 'light', 'mage-hand', 'bane', 'command', 'entangle', 'hideous-laughter', 'hold-person', 'sleep', 'detect-magic']) {
    assert.ok(sheet.spells.some(({ id }) => id === spell), spell);
  }
});

// --- Crann --------------------------------------------------------------------------------------

test('Crann is a creature on the map, beside her, and acts right after her', () => {
  const state = fight([`${witch} C3`], ['tough H3', 'bandit H5']);
  const view = viewOf(state, 'crann');
  assert.deepEqual([view.hp, view.max_hp, view.armor_class], [11, 11, 13]);
  assert.deepEqual(['str', 'dex', 'con', 'int', 'wis', 'cha'].map((a) => view.saving_throws[a]?.modifier ?? view.saving_throws[a]), [-2, 4, 2, -1, 3, 0]);
  assert.equal(at(state, 'crann').side, 'left');
  const { x, y } = at(state, 'crann').position;
  assert.equal(Math.max(Math.abs(x - 2), Math.abs(y - 2)), 1);
  const { order } = state.encounter;
  assert.equal(order.indexOf('crann'), order.indexOf(witch) + 1);
  assert.ok(!ids(onTurnOf(state, witch)).some((id) => id.includes('familiar-bond')), 'he is there already');
});

test('a setup can say where Crann starts, and a setting gives him his own Initiative', () => {
  const members = [{ use: witch, at: 'C3', familiar: { at: 'F9' } }];
  const setup = { id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members }, { name: 'right', members: [{ use: 'tough', at: 'J3' }] }] };
  assert.deepEqual(at(createFight(setup, content, 1), 'crann').position, { x: 5, y: 8 });
  const apart = Array.from({ length: 10 }, (_, seed) => createFight(setup, content, seed, { 'familiar.initiative': 'own' }))
    .filter(({ encounter: { order } }) => order.indexOf('crann') !== order.indexOf(witch) + 1);
  assert.ok(apart.length > 0);
});

/** Crann's turn after she commanded him: below level 5 he attacks and casts only then. The command holds until that turn ends. */
const commanded = (state, change) => later(take(later(state, witch), 'feature:witch:command-familiar:crann').state, 'crann', change);
test('Ill-Wishing: +5 for 1d6, and against the cursed Advantage and 1d4 more', () => {
  const state = commanded(scene([`${witch} C3`], ['tough H3'], 'crann', (_, get) => { get('crann').position = { x: 6, y: 2 }; }));
  const [plain] = only(take(withDice(state, [20, 10], [6, 4]), 'attack:Ill-Wishing:tough').events, 'damage');
  assert.equal(plain.total, 4);
  const cursed = take(withDice(later(state, witch), [20, 1]), `${EYE}:tough`).state;
  const { events } = take(withDice(later(cursed, 'crann'), [20, 3], [20, 12], [6, 4], [4, 2]), 'attack:Ill-Wishing:tough');
  assert.equal(only(events, 'attack')[0].mode, 'advantage');
  assert.equal(only(events, 'damage')[0].total, 6);
});

test("Crann's spells: two Inflict Wounds, and Spare the Dying from 30 feet", () => {
  let state = scene([`${witch} C3`, 'bandit C9'], ['tough H3'], 'crann', (_, get) => { get('crann').position = { x: 6, y: 2 }; });
  state = commanded(state);
  for (let i = 0; i < 2; i++) {
    state = later(take(state, 'spell:inflict-wounds:Conduit Spells:tough').state, 'crann', (_, get) => { get('tough').hp = 32; });
  }
  assert.ok(!ids(state).some((id) => id.startsWith('spell:inflict-wounds')));
  const down = later(state, 'crann', (copy, get) => {
    Object.assign(copy.characters[witch].state.hp, { current: 0 });
    copy.characters[witch].state.conditions = ['unconscious', 'prone'];
    get('crann').position = { x: 8, y: 2 };
  });
  const saved = take(down, `spell:spare-the-dying-familiar:Conduit Spells:${witch}`).state;
  assert.equal(saved.characters[witch].state.stable ?? saved.characters[witch].state.death_saves?.stable, true);
});

test('Crann is out of the fight at 0 Hit Points, and the fight goes on without her or him', () => {
  const state = scene([`${witch} C3`], ['tough H3'], 'tough', (_, get) => { get('crann').hp = 1; get(witch).used.reaction = true; get('crann').position = { x: 6, y: 2 }; });
  const { state: after } = calmly(withDice(state, [20, 15], [6, 3]), option(state, 'attack:Mace:crann'));
  assert.equal(at(after, 'crann').defeated, true);
  assert.equal(after.over, null);
});

// --- curses -------------------------------------------------------------------------------------

test('a curse lands on a Tough 60 percent of the time, and on Animated Armor 85', () => {
  for (const [enemy, wanted] of [['tough', 0.6], ['animated-armor', 0.85]]) {
    const state = scene([`${witch} C3`], [`${enemy} H3`], witch);
    const landed = (face) => conditions(take(withDice(state, [20, face]), `${EYE}:${enemy}`).state, enemy).includes('evil-eye');
    assert.equal(chance(landed), wanted, enemy);
  }
});

test('Hideous Laughter works on Animated Armor 80 percent of the time', () => {
  const state = scene([`${witch} C3`], ['animated-armor E3'], witch);
  const works = (face) => conditions(take(withDice(state, [20, face]), 'spell:hideous-laughter:animated-armor').state, 'animated-armor').includes('incapacitated');
  assert.equal(chance(works), 0.8);
});

test('a resisted curse gives the point back, and can\'t be tried on that creature again', () => {
  const state = scene([`${witch} C3`], ['tough H3', 'bandit H5'], witch);
  const resisted = take(withDice(state, [20, 20]), `${EYE}:tough`).state;
  assert.equal(left(resisted, 'curse-points'), 2);
  const again = later(resisted, witch);
  assert.ok(!ids(again).includes(`${EYE}:tough`));
  assert.ok(ids(again).includes(`${LIMBS}:tough`), 'another curse can still be tried');
  assert.ok(ids(again).includes(`${EYE}:bandit`), 'and so can this one on someone else');
  assert.equal(left(take(withDice(state, [20, 1]), `${EYE}:tough`).state, 'curse-points'), 1);
});

test('one curse on a creature at a time, two points, and she has to see who it is', () => {
  const state = scene([`${witch} C3`], ['tough H3', 'bandit H5', 'bandit H7'], witch);
  const one = later(take(withDice(state, [20, 1]), `${EYE}:tough`).state, witch);
  assert.ok(!ids(one).includes(`${LIMBS}:tough`));
  const two = later(take(withDice(one, [20, 1]), `${LIMBS}:bandit-1`).state, witch);
  assert.ok(conditions(two, 'tough').includes('evil-eye'), 'the first goes on');
  assert.ok(!ids(two).some((id) => id.startsWith(EYE)));
  const blind = later(state, witch, (copy) => { copy.characters[witch].state.conditions = ['blinded']; });
  assert.ok(!ids(blind).some((id) => id.startsWith(EYE)));
});

test("a save at the end of the first cursed turn can't end a curse, and later ones can", () => {
  const state = scene([`${witch} C3`], ['tough H3'], witch);
  const cursed = take(withDice(state, [20, 1]), `${EYE}:tough`).state;
  const first = endTurn(later(cursed, 'tough'));
  assert.deepEqual(only(first.events, 'save'), []);
  assert.ok(conditions(first.state, 'tough').includes('evil-eye'));
  const second = endTurn(withDice(later(first.state, 'tough'), [20, 18]));
  assert.equal(only(second.events, 'save')[0].ability, 'cha');
  assert.ok(!conditions(second.state, 'tough').includes('evil-eye'));
});

test('Evil Eye: only the first attack of each turn has Disadvantage', () => {
  const state = scene([`${witch} C3`], ['tough H3'], witch);
  const cursed = take(withDice(state, [20, 1]), `${EYE}:tough`).state;
  const near = later(cursed, 'tough', (_, get) => { get('tough').position = { x: 3, y: 2 }; });
  const first = calmly(withDice(near, [20, 2], [20, 3]), option(near, `attack:Mace:${witch}`));
  assert.equal(only(first.events, 'attack')[0].mode, 'disadvantage');
  const again = changed(first.state, (_, get) => { get('tough').used.action = false; get('tough').attacks_left = 0; });
  assert.equal(only(calmly(withDice(again, [20, 2]), option(again, `attack:Mace:${witch}`)).events, 'attack')[0].mode, undefined);
  const next = later(first.state, 'tough');
  assert.equal(only(calmly(withDice(next, [20, 2], [20, 3]), option(next, `attack:Mace:${witch}`)).events, 'attack')[0].mode, 'disadvantage');
});

test('Heavy Limbs halves Speed and stops Reactions', () => {
  const state = scene([`${witch} G3`], ['tough H3'], witch);
  const speed = (s) => observe(s, 'right').creatures.find(({ id }) => id === 'tough').speed;
  const cursed = take(withDice(state, [20, 1]), `${LIMBS}:tough`).state;
  assert.deepEqual([speed(state), speed(cursed)], [30, 15]);
  assert.equal(walk(state, witch, { x: 5, y: 2 }).state.asking.length, 1, 'an Opportunity Attack is asked about');
  assert.equal(walk(cursed, witch, { x: 5, y: 2 }).state.asking.length, 0);
});

// --- charms and Marked Fate ----------------------------------------------------------------------

test('Knotted Cord stops a goblin 65 percent of the time, coming in or going out', () => {
  const state = scene([`${witch} C3`], ['goblin-warrior F3'], 'goblin-warrior', (_, get) => { get('crann').position = { x: 0, y: 11 }; });
  const coming = walk(state, 'goblin-warrior', { x: 4, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 }).state;
  assert.deepEqual(at(coming, 'goblin-warrior').position, { x: 3, y: 2 }, 'asked in the square it has come to');
  const cord = 'knotted-cord-in:reaction';
  const stopped = (face) => {
    const { state: after } = take(withDice(coming, [20, face]), cord);
    const { x, y } = at(after, 'goblin-warrior').position;
    assert.deepEqual([left(after, 'charm-charges'), at(after, witch).used.reaction], [2, true]);
    return x === 3 && y === 2;
  };
  assert.equal(chance(stopped), 0.65);

  const beside = scene([`${witch} C3`], ['goblin-warrior D3'], 'goblin-warrior', (_, get) => { get('crann').position = { x: 0, y: 11 }; });
  const going = walk(beside, 'goblin-warrior', { x: 4, y: 2 }, { x: 5, y: 2 }).state;
  const held = take(withDice(going, [20, 1]), 'knotted-cord-out:reaction').state;
  assert.deepEqual(at(held, 'goblin-warrior').position, { x: 3, y: 2 }, 'it never left');
  assert.ok(!ids(held).some((id) => id.startsWith('move:') && id !== 'move:leave'));
  // Until the start of its next turn.
  let on = endTurn(held).state;
  assert.ok(conditions(on, 'goblin-warrior').includes('knotted'));
  while (on.encounter.order[on.encounter.turn] !== 'goblin-warrior') on = endTurn(on).state;
  assert.ok(!conditions(on, 'goblin-warrior').includes('knotted'));
});

test('Marked Fate lets a charm skip her Reaction, twice a day, for a charge each time', () => {
  const start = scene([`${witch} C3`], ['goblin-warrior D3'], witch, (_, get) => { get('crann').position = { x: 0, y: 11 }; });
  const marked = take(start, `${FATE}:goblin-warrior`).state;
  assert.ok(!ids(marked).some((id) => id.startsWith(FATE)), 'once a round');
  const spent = later(marked, 'goblin-warrior', (_, get) => { get(witch).used.reaction = true; });
  const going = walk(spent, 'goblin-warrior', { x: 4, y: 2 }).state;
  assert.deepEqual(ids(going), ['knotted-cord-out:fate', 'decline']);
  const { state: after, events } = take(withDice(going, [20, 20]), 'knotted-cord-out:fate');
  assert.deepEqual([left(after, 'charm-charges'), left(after, 'marked-fate')], [2, 1]);
  assert.equal(after.asking.length, 0, 'one step is one chance');
  assert.ok(only(events, 'save')[0].success);

  const unmarked = walk(later(start, 'goblin-warrior', (_, get) => { get(witch).used.reaction = true; }), 'goblin-warrior', { x: 4, y: 2 }).state;
  assert.equal(unmarked.asking.length, 0);
  const none = changed(spent, (copy) => { copy.characters[witch].state.uses_spent['witch:marked-fate'] = 2; });
  assert.equal(walk(none, 'goblin-warrior', { x: 4, y: 2 }).state.asking.length, 0, 'both uses are gone');
});

test('Hagstone can skip the Reaction too, and the mark lasts to the end of the enemy\'s next turn', () => {
  const start = scene([`${witch} C3`], ['tough D3'], witch, (_, get) => { get('crann').position = { x: 0, y: 11 }; });
  const marked = later(take(start, `${FATE}:tough`).state, 'tough', (_, get) => { get(witch).used.reaction = true; });
  const asked = applyOption(withDice(marked, [20, 15], [20, 2]), option(marked, `attack:Mace:${witch}`)).state;
  assert.match(legalOptions(asked)[0].label, /Hagstone \(no Reaction\)/);
  const { state: after, events } = applyOption(asked, legalOptions(asked)[0]);
  assert.equal(only(events, 'attack')[0].hit, false);
  assert.deepEqual([left(after, 'charm-charges'), left(after, 'marked-fate')], [2, 1]);
  assert.ok(marked.encounter.marks.some(({ kind }) => kind === 'fated'));
  assert.ok(!endTurn(after).state.encounter.marks.some(({ kind }) => kind === 'fated'));
});

// --- brews --------------------------------------------------------------------------------------

test('Healing Draught heals 2d4 + 1 and Vigor Broth gives 7 Temporary Hit Points, as Bonus Actions', () => {
  const state = scene([`${witch} C3`, 'bandit C4'], ['tough H3'], witch, (copy) => {
    carrying('healing-draught', 'vigor-broth')(copy);
    copy.characters[witch].state.hp.current = 10;
  });
  const healed = take(withDice(state, [4, 3], [4, 2]), `feature:healing-draught:${witch}`).state;
  assert.equal(hp(healed, witch), 16);
  assert.deepEqual([at(healed, witch).used.bonus_action, at(healed, witch).used.action], [true, false]);
  assert.ok(ids(state).includes('feature:healing-draught:bandit'), 'or given to someone beside her');
  assert.equal(viewOf(take(state, `feature:vigor-broth:${witch}`).state, witch).temp_hp, 7);
});

test('Sleep Dust: a DC 13 Wisdom save or Unconscious, until hurt or two rounds later', () => {
  const state = scene([`${witch} C3`], ['tough H3', 'bandit H4'], witch, carrying('sleep-dust'));
  const { state: asleep, events } = take(withDice(state, [20, 12], [20, 13]), 'feature:sleep-dust');
  assert.deepEqual(only(events, 'save').map(({ dc, ability, success }) => [dc, ability, success]), [[13, 'wis', false], [13, 'wis', true]]);
  assert.ok(conditions(asleep, 'tough').includes('unconscious'));
  assert.ok(!ids(asleep).includes('feature:sleep-dust'), 'the bottle and the action are gone');
  assert.ok(ids(later(asleep, 'bandit')).some((id) => id.startsWith('feature:wake')));
  let on = asleep;
  const start = on.encounter.round;
  while (conditions(on, 'tough').includes('unconscious')) on = endTurn(on).state;
  assert.equal(on.encounter.round - start, 2);
  const far = scene([`${witch} C3`], ['tough M3'], witch, carrying('sleep-dust'));
  assert.throws(() => take(far, 'feature:sleep-dust', { area: { point: { x: 12.5, y: 2.5 } } }), /feet|range/i);
});

test('Smoke Pot fills 20 feet around with smoke, without Concentration', () => {
  const state = scene([`${witch} C3`], ['tough H3'], witch, carrying('smoke-pot'));
  const { state: smoky } = take(state, 'feature:smoke-pot');
  assert.equal(smoky.map.clouds.length, 1);
  assert.equal(smoky.map.clouds[0].level, 'heavy');
  assert.equal(smoky.characters[witch].state.concentration, null);
});

// --- whole fights -------------------------------------------------------------------------------

test('the tactics play Ailsa and Crann to the end, with every die explained', () => {
  const setup = {
    id: 'test', map: 'open-field-20x12',
    sides: [
      { name: 'party', members: [{ use: witch, at: 'C5', profile: 'careful-ailsa', carry: { 'healing-draught': 2, 'smoke-pot': 1 } }, { use: 'halvard', at: 'E5', profile: 'careful-halvard' }] },
      { name: 'raiders', profile: 'eager-raiders', members: [{ use: 'tough', at: 'M5' }, { use: 'goblin-warrior', at: 'L6' }, { use: 'goblin-warrior', at: 'L4' }] },
    ],
  };
  const used = new Set();
  for (let seed = 1; seed <= 8; seed++) {
    const { state, events } = play(createFight(setup, content, seed), (_, now) => decide(now, content.profiles));
    assert.ok(state.over);
    assert.deepEqual(only(events, 'unexplained-dice'), []);
    for (const { with: name, cause } of events) for (const word of [name, cause]) if (word) used.add(word);
    assert.doesNotMatch(readableLog(events), /undefined|\[object/);
  }
  assert.ok(used.has('Evil Eye'));
  assert.ok(used.has('Ill-Wishing') || used.has('Inflict Wounds'));
});

test('Crann starts on her side of a wall or a shut door, however near the other side is', () => {
  // She stands in the corner between a room with a locked door and the edge of the map.
  const map = {
    ...content.maps.get('open-field-20x12'), id: 'beside-a-room',
    walls: [{ from: [2, 2], to: [2, 6], blocks: ['move', 'sight'] }, { from: [2, 6], to: [6, 6], blocks: ['move', 'sight'] }, { from: [6, 2], to: [6, 6], blocks: ['move', 'sight'] }, { from: [2, 2], to: [5, 2], blocks: ['move', 'sight'] }],
    doors: [{ from: [5, 2], to: [6, 2], state: 'locked' }],
  };
  const crannAt = (at, map) => {
    const setup = { id: 'x', map: map.id, sides: [{ name: 'party', members: [{ use: 'ailsa-kit', at }] }, { name: 'enemies', members: [{ use: 'bandit', at: 'T12' }] }] };
    const state = createFight(setup, { ...content, maps: new Map(content.maps).set(map.id, map) }, 1);
    const { position } = state.encounter.combatants.find(({ summon }) => summon);
    return squareName(position);
  };
  const inRoom = (name) => /^[C-F][3-6]$/.test(name);
  // Right below the room, the first free square beside her would be in it.
  assert.ok(!inRoom(crannAt('D7', map)), crannAt('D7', map));
  assert.ok(!inRoom(crannAt('G4', map)), crannAt('G4', map));
  assert.ok(inRoom(crannAt('D4', map)), 'and inside it with her');
  assert.equal(crannAt('D7', content.maps.get('open-field-20x12')), 'C6', 'in the open it is as before');
});
