// P11: the comparison Cleric, Druid and Wizard, and the rules that were missing for them.
//
// Page numbers are the SRD 5.2.1's. The numbers of their sheets are worked out by hand from
// Ailsa's scores in witch_build_kit_rules.md.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, createFight, legalOptions, viewOf } from '../../src/rules/fight.js';
import { effectOf } from '../../src/rules/effects.js';
import { decide } from '../../src/ai/decide.js';
import { readableLog } from '../../src/log/readable.js';
import { changed, content, fight, onTurnOf, strike, withDice, withDiceIn } from './arena.js';

const only = (events, type) => events.filter((event) => event.type === type);
const hp = (state, id) => viewOf(state, id).hp;
const ac = (state, id) => viewOf(state, id).armor_class;
const ids = (state) => legalOptions(state).map(({ id }) => id);
const CLERIC = 'comparison-cleric';
const DRUID = 'comparison-druid';
const WIZARD = 'comparison-wizard';

/** A fight on this creature's turn, where nobody has Heroic Inspiration. */
const scene = (left, right, who, change = () => {}, setup) =>
  onTurnOf(fight(left, right, setup), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, get);
  });
const ready = (state, who) =>
  onTurnOf(state, who, (_, get) => {
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } });
  });
function option(state, id) {
  const found = legalOptions(state).find((o) => o.id === id);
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
const answer = (state, use) => applyOption(state, option(state, use ? 'use' : 'decline'));
const setHp = (id, current) => (copy) => {
  copy.characters[id].state.hp.current = current;
  if (current === 0) copy.characters[id].state.conditions = ['unconscious', 'prone'];
};
const spent = (state, id) => state.characters[id].state.spell_slots_spent;
const uses = (state, id, key) => state.characters[id].state.uses_spent[key] ?? 0;

// --- the sheets ---------------------------------------------------------------------------------

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const SHEETS = {
  [CLERIC]: {
    scores: [9, 12, 14, 11, 17, 11], saves: [-1, 1, 2, 0, 5, 2], ac: 16, hp: 30, cast: 'wis',
    spells: ['aid', 'bane', 'bless', 'cure-wounds', 'detect-magic', 'guidance', 'guiding-bolt', 'healing-word', 'hold-person', 'lesser-restoration', 'light', 'mage-hand', 'sacred-flame', 'shield-of-faith', 'spare-the-dying', 'spiritual-weapon', 'thaumaturgy'],
    uses: { 'Channel Divinity': 2, 'Magic Initiate (free level 1 spell)': 1 },
  },
  [DRUID]: {
    scores: [9, 12, 14, 11, 17, 11], saves: [-1, 1, 2, 2, 5, 0], ac: 14, hp: 30, cast: 'wis',
    spells: ['cure-wounds', 'detect-magic', 'entangle', 'faerie-fire', 'fog-cloud', 'goodberry', 'guidance', 'healing-word', 'hold-person', 'light', 'mage-hand', 'moonbeam', 'ray-of-frost', 'speak-with-animals', 'starry-wisp', 'thorn-whip'],
    uses: { 'Wild Shape': 2, 'Magic Initiate (free level 1 spell)': 1 },
  },
  [WIZARD]: {
    scores: [9, 12, 14, 17, 11, 11], saves: [-1, 1, 2, 5, 2, 0], ac: 11, hp: 26, cast: 'int',
    spells: ['detect-magic', 'fire-bolt', 'hold-person', 'light', 'mage-armor', 'mage-hand', 'magic-missile', 'ray-of-frost', 'shatter', 'shield', 'shocking-grasp', 'sleep'],
    uses: { 'Arcane Recovery': 1, 'Magic Initiate (free level 1 spell)': 1 },
  },
};

for (const [id, wanted] of Object.entries(SHEETS)) {
  test(`${id} is finished, and has the numbers of its sheet`, () => {
    const build = content.characters.get(id);
    assert.deepEqual(engine.validateBuild(build, content.catalog).issues.map(({ message }) => message), ['Choose an alignment']);
    const state = engine.createState(build, content.catalog);
    const sheet = engine.computePlaySheet(build, state, content.catalog);
    assert.deepEqual(ABILITIES.map((a) => build.base_scores[a] + (build.background_bonus[a] ?? 0)), wanted.scores);
    assert.deepEqual(ABILITIES.map((a) => sheet.saving_throws[a].modifier), wanted.saves);
    assert.deepEqual([sheet.level, sheet.armor_class.total, sheet.max_hp.total, sheet.initiative.total], [3, wanted.ac, wanted.hp, 1]);
    const [casting] = sheet.spellcasting;
    assert.deepEqual([casting.ability, casting.save_dc, casting.attack_bonus, sheet.spell_slots], [wanted.cast, 13, 5, [4, 2]]);
    assert.deepEqual([...new Set(sheet.spells.map((s) => s.id))].sort(), wanted.spells);
    assert.deepEqual(Object.fromEntries(sheet.play.uses.map(({ name, max }) => [name, max])), wanted.uses);
    assert.equal(state.inventory.find(({ item }) => item === 'potion-of-healing').qty, 1);
    assert.deepEqual(sheet.warnings, []);
  });
}

test('every spell they can cast has its rules in the engine, or is marked as doing nothing in a fight', () => {
  for (const id of Object.keys(SHEETS)) {
    for (const spell of SHEETS[id].spells) assert.ok(content.catalog.spells[spell].mechanics, `${id}: ${spell}`);
  }
});

// --- spells that last for hours -----------------------------------------------------------------

/** Someone beside bandits far away, with a profile. */
const early = (profile, members, change = () => {}) => {
  const profiles = new Map(content.profiles);
  const mine = structuredClone(content.profiles.get(profile));
  change(mine);
  profiles.set('mine', mine);
  const from = { ...content, profiles };
  const sides = [
    { name: 'left', members: members.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1], ...(text.startsWith('comparison') ? { profile: 'mine' } : {}) })) },
    { name: 'right', members: [{ use: 'bandit', at: 'S3' }] },
  ];
  return createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1);
};

test('Mage Armor is cast before Initiative, for a slot, and gives 13 + Dexterity (page 145)', () => {
  const state = early('careful-comparison-wizard', ['comparison-wizard C3']);
  assert.equal(ac(state, WIZARD), 14);
  assert.deepEqual(spent(state, WIZARD), [1]);
  const types = state.opening.map(({ type }) => type);
  assert.ok(types.indexOf('action') < types.indexOf('initiative'));
  assert.equal(state.opening[0].creatures[0].ac, 14);
  assert.match(readableLog(state.opening), /Before the fight: Comparison Wizard: Mage Armor \(level 1\)\./);
});

test('Mage Armor can be switched off, and nothing is cast without a slot', () => {
  const off = early('careful-comparison-wizard', ['comparison-wizard C3'], (profile) => { profile.rules[0].on = false; });
  assert.equal(ac(off, WIZARD), 11);
  assert.deepEqual(spent(off, WIZARD), []);
});

test('Mage Armor stays through a Short Rest, ends with a Long Rest, and ends when armor is put on', () => {
  const build = content.characters.get(WIZARD);
  const { catalog } = content;
  const act = (state, action) => engine.applyAction(build, state, catalog, action).state;
  const armor = (state) => engine.computePlaySheet(build, state, catalog).armor_class.total;
  const on = act(engine.createState(build, catalog), { type: 'add_lasting', spell: 'mage-armor', slot_level: 1 });
  assert.equal(armor(on), 14);
  assert.equal(armor(act(on, { type: 'short_rest' })), 14);
  assert.equal(armor(act(on, { type: 'long_rest' })), 11);
  const carrying = act(on, { type: 'add_item', item: 'leather-armor' });
  const { id } = carrying.inventory.find(({ item }) => item === 'leather-armor');
  const worn = act(carrying, { type: 'equip', id, equipped: true });
  assert.deepEqual(worn.lasting, []);
  assert.equal(armor(act(worn, { type: 'equip', id, equipped: false })), 11);
});

test('Mage Armor refuses someone in armor', () => {
  const state = scene([`${WIZARD} C3`, 'halvard C4'], ['bandit S3'], WIZARD);
  assert.ok(ids(state).includes(`spell:mage-armor:${WIZARD}`));
  assert.ok(!ids(state).includes('spell:mage-armor:halvard'));
});

test('Aid adds 5 to the maximum and to the Hit Points of three, and wakes someone at 0 (page 107)', () => {
  const state = scene([`${CLERIC} C3`, 'halvard C4', 'thalion C5', 'karzith C6'], ['bandit S3'], CLERIC, (copy) => {
    setHp('halvard', 0)(copy);
    setHp('thalion', 10)(copy);
  });
  const { state: after } = take(state, `spell:aid:${CLERIC}`, { targets: ['halvard', 'thalion', 'karzith'] });
  assert.deepEqual(['halvard', 'thalion', 'karzith'].map((id) => [hp(after, id), viewOf(after, id).max_hp]), [[5, 38], [15, 31], [27, 27]]);
  assert.ok(!viewOf(after, 'halvard').conditions.includes('unconscious'));
  assert.deepEqual(spent(after, CLERIC), [0, 1]);
  // A second Aid doesn't add up.
  const { state: again } = take(ready(after, CLERIC), `spell:aid:${CLERIC}`, { targets: ['halvard'] });
  assert.deepEqual([hp(again, 'halvard'), viewOf(again, 'halvard').max_hp], [5, 38]);
});

test('Aid before a fight goes to the three with the fewest Hit Points, when it is switched on', () => {
  const party = [`${CLERIC} C3`, 'halvard C4', 'thalion C5', 'karzith C6'];
  assert.equal(viewOf(early('careful-comparison-cleric', party), 'karzith').max_hp, 22);
  const on = early('careful-comparison-cleric', party, (profile) => { profile.rules[0].on = true; });
  assert.deepEqual([CLERIC, 'halvard', 'thalion', 'karzith'].map((id) => viewOf(on, id).max_hp), [35, 33, 31, 27]);
});

// --- Shield ---------------------------------------------------------------------------------------

/** A Bandit beside the Wizard, about to roll this d20. */
const threatened = (d20, change) => withDice(scene(['bandit C4'], [`${WIZARD} C3`], 'bandit', change), [20, d20]);

test('Shield turns a hit into a miss, lasts until its next turn, and takes a slot and the Reaction', () => {
  // 10 + 3 is 13 against AC 11.
  const hit = strike(threatened(10), 'Scimitar', WIZARD).state;
  assert.equal(hit.encounter.pending.kind, 'parry');
  const { state, events } = answer(hit, true);
  const [attack] = only(events, 'attack');
  assert.deepEqual([attack.hit, attack.ac, attack.parry], [false, 16, { cause: 'Shield', ac: 5 }]);
  assert.equal(ac(state, WIZARD), 16);
  assert.deepEqual(spent(state, WIZARD), [1]);
  const next = applyOption(state, option(state, 'end-turn'));
  assert.equal(ac(next.state, WIZARD), 11);
  assert.deepEqual(only(next.events, 'effect').map(({ effect, gained }) => [effect, gained]), [['Shield', false]]);
});

test('Shield can fail to stop a hit, and saying no costs nothing', () => {
  const hard = answer(strike(threatened(19), 'Scimitar', WIZARD).state, true);
  assert.equal(only(hard.events, 'attack')[0].hit, true);
  assert.deepEqual(spent(hard.state, WIZARD), [1]);
  const none = answer(strike(threatened(10), 'Scimitar', WIZARD).state, false);
  assert.deepEqual([only(none.events, 'attack')[0].hit, ac(none.state, WIZARD), spent(none.state, WIZARD)], [true, 11, []]);
});

test("Shield isn't offered on a miss, on a natural 20, without a slot or without a Reaction", () => {
  assert.equal(strike(threatened(2), 'Scimitar', WIZARD).state.encounter.pending, null);
  assert.equal(strike(threatened(20), 'Scimitar', WIZARD).state.encounter.pending, null);
  const empty = threatened(10, (copy) => { copy.characters[WIZARD].state.spell_slots_spent = [4, 2]; });
  assert.equal(strike(empty, 'Scimitar', WIZARD).state.encounter.pending, null);
  const used = threatened(10, (_, get) => { get(WIZARD).used.reaction = true; });
  assert.equal(strike(used, 'Scimitar', WIZARD).state.encounter.pending, null);
});

test('Shield stops arrows and bolts too', () => {
  const state = withDice(scene(['bandit H3'], [`${WIZARD} C3`], 'bandit'), [20, 10]);
  const { state: after, events } = answer(strike(state, 'Light Crossbow', WIZARD).state, true);
  assert.equal(only(events, 'attack')[0].hit, false);
  assert.equal(ac(after, WIZARD), 16);
});

// --- Preserve Life and Disciple of Life ----------------------------------------------------------

test('Preserve Life shares 15 Hit Points among the Bloodied, none above half (page 40)', () => {
  const state = scene([`${CLERIC} C3`, 'halvard C4', 'thalion C5'], ['bandit S3'], CLERIC, (copy) => {
    setHp('halvard', 0)(copy);
    setHp('thalion', 8)(copy);
  });
  // Half of 33 is 16, half of 26 is 13. Halvard is at 0, so he comes first.
  const id = 'feature:cleric:preserve-life';
  assert.deepEqual(option(state, id).action.shares, { halvard: 15 });
  const { state: after } = take(state, id, { shares: { halvard: 10, thalion: 5 } });
  assert.deepEqual([hp(after, 'halvard'), hp(after, 'thalion')], [10, 13]);
  assert.equal(uses(after, CLERIC, 'cleric:channel-divinity'), 1);
  assert.throws(() => take(state, id, { shares: { halvard: 10, thalion: 6 } }), /15 Hit Points in all/);
  assert.throws(() => take(state, id, { shares: { thalion: 6 } }), /past half/);
});

test('Preserve Life needs someone Bloodied within 30 feet', () => {
  const id = 'feature:cleric:preserve-life';
  assert.ok(!ids(scene([`${CLERIC} C3`, 'halvard C4'], ['bandit S3'], CLERIC)).includes(id));
  assert.ok(!ids(scene([`${CLERIC} C3`, 'halvard K3'], ['bandit S3'], CLERIC, setHp('halvard', 5))).includes(id));
  assert.ok(ids(scene([`${CLERIC} C3`], ['bandit S3'], CLERIC, setHp(CLERIC, 5))).includes(id));
});

test('Disciple of Life adds 2 plus the slot level to healing spells', () => {
  const state = scene([`${CLERIC} C3`, 'halvard C4'], ['bandit S3'], CLERIC, setHp('halvard', 1));
  const { state: after } = take(withDice(state, [4, 2], [4, 3]), 'spell:healing-word:halvard');
  assert.equal(hp(after, 'halvard'), 1 + 5 + 3 + 3);
  assert.equal(effectOf(state, option(state, 'spell:healing-word:halvard').action).heal, 5 + 3 + 3);
});

// --- Land's Aid and Moonbeam ----------------------------------------------------------------------

test("Land's Aid hurts chosen creatures in a Sphere and heals one, for a use of Wild Shape (page 46)", () => {
  const state = scene([`${DRUID} C3`, 'halvard H3'], ['bandit I3', 'bandit I4', 'bandit S9'], DRUID, setHp('halvard', 10));
  const found = option(state, 'feature:druid:lands-aid:halvard');
  assert.match(found.label, /Bandit 1, Bandit 2, healing Halvard/);
  const { state: after, events } = take(state, found.id);
  const saves = only(events, 'save');
  assert.deepEqual(saves.map(({ who, ability, dc }) => [who, ability, dc]), [['bandit-1', 'con', 13], ['bandit-2', 'con', 13]]);
  const [healed] = only(events, 'hp').filter(({ change }) => change === 'healing');
  assert.equal(healed.who, 'halvard');
  assert.ok(healed.to - healed.from >= 2 && healed.to - healed.from <= 12);
  const [damage] = only(events, 'damage').filter(({ parts }) => parts[0].type === 'necrotic');
  for (const { who, success } of saves) {
    assert.equal(hp(after, who), Math.max(0, 11 - (success ? Math.floor(damage.total / 2) : damage.total)));
  }
  assert.equal(uses(after, DRUID, 'druid:wild-shape'), 1);
});

test("Land's Aid reaches 60 feet, and can't heal someone outside the Sphere", () => {
  const far = scene([`${DRUID} A1`], ['bandit T12'], DRUID);
  assert.ok(!ids(far).some((id) => id.includes('lands-aid')));
  const state = scene([`${DRUID} C3`, 'halvard H3', 'thalion C9'], ['bandit I3'], DRUID, setHp('thalion', 3));
  assert.throws(() => take(state, 'feature:druid:lands-aid', { target: 'thalion' }), /isn't in the area/);
});

test('Moonbeam can be moved 60 feet with an action, and whoever it reaches saves', () => {
  const state = scene([`${DRUID} C3`], ['bandit H3', 'tough O3'], DRUID);
  const cast = take(state, 'spell:moonbeam', { area: { point: { x: 7.5, y: 2.5 } } }).state;
  const next = ready(take(cast, 'end-turn').state, DRUID); // on a later turn
  const { state: after, events } = take(next, 'spell:move_zone:zone-1:tough');
  assert.deepEqual(only(events, 'save').map(({ who, ability }) => [who, ability]), [['tough', 'con']]);
  assert.equal(after.encounter.combatants.find(({ id }) => id === DRUID).used.action, true);
  const zone = { ...option(next, 'spell:move_zone:zone-1:tough').action, point: { x: 19.5, y: 2.5 } };
  assert.equal(applyOption(next, { action: zone }).state.encounter.zones[0].point.x, 19.5); // 60 feet
  const short = changed(next, (copy) => { copy.encounter.zones[0].point = { x: 1.5, y: 2.5 }; });
  assert.throws(() => applyOption(short, { action: zone }), /60 feet/);
});

// --- the Wizard's own ------------------------------------------------------------------------------

test('Potent Cantrip: a cantrip that misses, or is saved against, does half its damage (page 82)', () => {
  const state = scene([`${WIZARD} C3`], ['tough H3'], WIZARD);
  const { state: after, events } = take(withDice(state, [20, 2], [10, 7]), 'spell:fire-bolt:tough');
  assert.equal(only(events, 'attack')[0].hit, false);
  assert.equal(hp(after, 'tough'), 32 - 3);
  assert.equal(effectOf(state, option(state, 'spell:fire-bolt:tough').action).onMiss, 2.75);
});

test('Shatter: a Construct has Disadvantage on the save (page 161)', () => {
  const state = scene([`${WIZARD} C3`], ['animated-armor H3', 'bandit I3'], WIZARD);
  const { events } = take(state, 'spell:shatter', { area: { point: { x: 8, y: 3 } } });
  const mode = Object.fromEntries(only(events, 'save').map((e) => [e.who, e.mode]));
  assert.deepEqual(mode, { 'animated-armor': 'disadvantage', bandit: undefined });
});

test('Magic Missile: darts after the one that drops its target are lost, and nothing breaks', () => {
  const state = scene([`${WIZARD} C3`], ['bandit H3', 'bandit H9'], WIZARD, (_, get) => { get('bandit-1').hp = 2; });
  const { state: after } = take(state, 'spell:magic-missile:bandit-1');
  assert.equal(hp(after, 'bandit-1'), 0);
});

test('Arcane Recovery gives back two levels of slots on a Short Rest, once a day (page 78)', () => {
  const build = content.characters.get(WIZARD);
  const rest = (state, levels) => engine.applyAction(build, state, content.catalog, { type: 'short_rest', recover_slots: levels }).state;
  const tired = { ...engine.createState(build, content.catalog), spell_slots_spent: [3, 1] };
  assert.deepEqual(rest(tired, [1, 1]).spell_slots_spent, [1, 1]);
  assert.deepEqual(rest(tired, [2]).spell_slots_spent, [3]);
  assert.throws(() => rest(tired, [2, 1]), /2 levels in all/);
  assert.throws(() => rest(rest(tired, [1]), [1]));
});

// --- how they are played ---------------------------------------------------------------------------

/** What the careful profile of one of the three does first. */
function choice(left, right, who, change) {
  const profiles = new Map(content.profiles);
  const from = { ...content, profiles };
  const member = (text) => {
    const [use, at] = text.split(' ');
    return { use, at, ...(use.startsWith('comparison') ? { profile: `careful-${use}` } : {}) };
  };
  const sides = [{ name: 'left', members: left.map(member) }, { name: 'right', members: right.map(member) }];
  const state = onTurnOf(createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1), who, change, from);
  return decide(state, profiles);
}

test('the Cleric and the Druid get up a fallen friend with Healing Word first', () => {
  for (const who of [CLERIC, DRUID]) {
    const { id } = choice([`${who} C3`, 'halvard E3'], ['tough K3'], who, setHp('halvard', 0));
    assert.equal(id, 'spell:healing-word:halvard', who);
  }
});

test('the Wizard shields when it is nearly down, and keeps its slot for a scratch', () => {
  const asked = (current) => {
    const profiles = new Map(content.profiles);
    const from = { ...content, profiles };
    const sides = [
      { name: 'left', members: [{ use: 'bandit', at: 'C4' }] },
      { name: 'right', members: [{ use: WIZARD, at: 'C3', profile: 'careful-comparison-wizard' }, { use: 'halvard', at: 'D3' }, { use: 'thalion', at: 'D2' }] },
    ];
    const start = onTurnOf(createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1), 'bandit', (copy) => {
      copy.characters[WIZARD].state.hp.current = current;
    }, from);
    // 12 + 3 is 15 against Armor Class 14 with Mage Armor, so Shield would stop it.
    const { state } = strike(withDiceIn(from, start, [20, 12]), 'Scimitar', WIZARD);
    assert.equal(state.encounter.pending.kind, 'parry');
    return decide(state, profiles).id;
  };
  assert.equal(asked(5), 'use');
  assert.equal(asked(26), 'decline');
});
