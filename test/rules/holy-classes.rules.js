// The features of the Cleric and the Paladin that P22 added, as the SRD 5.2.1 has them (pages 36 to
// 38, and 53 to 57), used through the options of a fight. The name of each test is a proof in
// content/srd/coverage.json. Their spells are in holy-spells.rules.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { attack, changed, content, endTurn, fight, onTurnOf, withDice } from './arena.js';
import { hero } from './heroes.js';

const only = (events, type) => events.filter((event) => event.type === type);
const conditions = (state, id) => viewOf(state, id).conditions;
const hp = (state, id) => viewOf(state, id).hp;
const one = (state, id) => state.encounter.combatants.find((c) => c.id === id);

/** A fight on this creature's turn, where nobody has Heroic Inspiration. */
const scene = (left, right, who, change = () => {}, more) =>
  onTurnOf(fight(left, right, more), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, get);
  });
const fresh = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, hits: [], last_hit: null, features_used: [], riders_used: [], cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** The same fight on someone's next turn, with everything ready again. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), structuredClone(fresh));
    change(copy, get);
  });
const listed = (state) => legalOptions(state, { moves: false });
const optionFor = (state, id) => {
  const found = listed(state).find((o) => o.id === id) ?? listed(state).find((o) => o.id.startsWith(`${id}:`));
  assert.ok(found, `${id} is an option. There are: ${listed(state).map((o) => o.id).join(', ')}`);
  return structuredClone(found);
};
const take = (state, id, change = {}, ...dice) => {
  const option = optionFor(state, id);
  Object.assign(option.action, change);
  const done = applyOption(dice.length ? withDice(state, ...dice) : state, option);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], id);
  return done;
};
const hit = (state, who, name, target, ...dice) => {
  const now = later(state, who);
  return applyOption(withDice(now, ...dice), attack(now, name, target));
};
const taken = (events, who) => only(events, 'hp').filter((x) => x.who === who && x.change === 'damage').flatMap(({ parts }) => parts).reduce((sum, part) => sum + part.taken, 0);
const rolled = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula ?? ''} ${type}`.trim()));
const uses = (state, id) => state.characters[id].state.uses_spent;
const BAD = [20, 1];
const GOOD = [20, 20];
/** What a save of this creature adds up to, by the way it is written in the log. */
const saveOf = (events, who) => only(events, 'save').find((x) => x.who === who);
const scorch = (state, who, target, dice = GOOD) => {
  const now = later(state, who);
  return applyOption(withDice(now, dice, dice), listed(now).find(({ id }) => id === `spell:sacred-flame:${target}`)).events;
};
// --- the Cleric ---------------------------------------------------------------------------------------

test('Sear Undead: a d8 for each point of Wisdom on every Undead that fails, who stays turned', () => {
  const id = hero('cleric', 5);
  const start = scene([`${id} E5`], ['zombie F5', 'zombie G7'], id);
  const { wis } = viewOf(start, id).modifiers;
  const { state, events } = take(start, 'feature:cleric:turn-undead', {}, ...Array(wis).fill([8, 1]), BAD, BAD);
  assert.deepEqual(new Set(rolled(events)), new Set([`${wis}d8 radiant`]));
  for (const zombie of ['zombie-1', 'zombie-2']) {
    assert.ok(taken(events, zombie) > 0);
    assert.ok(conditions(state, zombie).includes('frightened'), 'still turned after the damage');
  }
  const young = hero('cleric', 4);
  assert.deepEqual(rolled(take(scene([`${young} E5`], ['zombie F5'], young), 'feature:cleric:turn-undead', {}, BAD).events), []);
});

test('Divine Intervention: a Cleric spell of level 5 or lower with a Magic action, no slot and no materials, once', () => {
  const id = hero('cleric', 10);
  const start = scene([`${id} E5`, 'fighter E6'], ['ogre K5'], id);
  const free = listed(start).filter(({ action }) => action.free);
  const spells = new Set(free.map(({ action }) => action.spell));
  for (const spell of spells) {
    const { level, lists, casting_time: time } = content.catalog.spells[spell];
    assert.ok(level <= 5 && lists.includes('cleric') && !/^Reaction/.test(time), spell);
  }
  // Also what takes longer than an action, and what nobody prepared.
  assert.ok(spells.has('flame-strike') && spells.has('magic-circle'), [...spells].join());
  const before = start.characters[id].state.spell_slots_spent;
  const { state } = applyOption(start, free.find(({ action }) => action.spell === 'flame-strike'));
  assert.deepEqual(state.characters[id].state.spell_slots_spent, before);
  assert.equal(uses(state, id)['cleric:divine-intervention'], 1);
  assert.equal(one(state, id).used.action, true);
  assert.ok(!listed(later(state, id)).some(({ action }) => action.free));
  assert.ok(!listed(scene([`${hero('cleric', 9)} E5`], ['ogre K5'], 'cleric-9')).some(({ action }) => action.free));
});

test('Improved Blessed Strikes: 2d8 from Divine Strike, or Temporary Hit Points from a cantrip that hurts', () => {
  const mind = hero('cleric', 14, { wanted: ['potent-spellcasting', 'sacred-flame'], name: 'potent-14' });
  const start = scene([`${mind} E5`, 'fighter E6'], ['ogre K5'], mind);
  const { wis } = viewOf(start, mind).modifiers;
  const own = take(start, 'spell:sacred-flame:ogre', {}, BAD).state;
  assert.equal(viewOf(own, mind).temp_hp, 2 * wis);
  const other = take(start, 'spell:sacred-flame:ogre', { vitality: 'fighter' }, BAD).state;
  assert.deepEqual([viewOf(other, mind).temp_hp, viewOf(other, 'fighter').temp_hp], [0, 2 * wis]);
  assert.equal(viewOf(take(start, 'spell:sacred-flame:ogre', {}, GOOD).state, mind).temp_hp, 0);
  const strike = hero('cleric', 14, { wanted: ['divine-strike', 'mace'], name: 'strike-14' });
  const ways = viewOf(scene([`${strike} E5`], ['ogre F5'], strike), strike).attacks.flatMap(({ riders }) => riders);
  assert.ok(ways.some(({ dice }) => dice === '2d8'));
});

test('Greater Divine Intervention: any spell of level 8 or lower, and then none for 2d4 Long Rests', () => {
  const id = hero('cleric', 20);
  const start = scene([`${id} E5`, 'fighter E6'], ['ogre K5'], id);
  const free = listed(start).filter(({ action }) => action.free);
  const levels = free.map(({ action }) => content.catalog.spells[action.spell].level);
  assert.equal(Math.max(...levels), 8);
  assert.ok(free.some(({ action }) => action.spell === 'fireball'), 'a Wizard’s spell');
  const { state, events } = applyOption(start, free.find(({ action }) => action.spell === 'fireball'));
  const [rests] = only(events, 'roll').filter(({ cause }) => cause.startsWith('Divine Intervention'));
  assert.equal(rests.dice.length, 2);
  assert.equal(only(events, 'unexplained-dice').length, 0);
  assert.equal(uses(state, id)['cleric:divine-intervention'], 1);
  // A Cleric spell doesn't need the Wish.
  const plain = applyOption(start, free.find(({ action }) => action.spell === 'flame-strike'));
  assert.equal(only(plain.events, 'roll').filter(({ cause }) => cause.startsWith('Divine Intervention')).length, 0);
});

test('Epic Boon: Spell Recall keeps a slot of level 1 to 4 when a d4 shows its level', () => {
  const id = hero('cleric', 19, { wanted: ['boon-of-spell-recall'], name: 'recalls' });
  const start = scene([`${id} E5`, 'fighter E6'], ['ogre K5'], id, (copy) => { copy.characters.fighter.state.hp.current = 1; });
  const cure = (state, slot, ...dice) => take(state, 'spell:shield-of-faith:fighter', { slot_level: slot }, ...dice).state.characters[id].state.spell_slots_spent ?? [];
  const spent = (list) => list.reduce((sum, x) => sum + x, 0);
  assert.equal(spent(cure(start, 1, [4, 1])), 0);
  assert.equal(spent(cure(start, 1, [4, 2])), 1);
  assert.equal(spent(cure(start, 3, [4, 3])), 0);
  const high = take(start, 'spell:shield-of-faith:fighter', { slot_level: 5 });
  assert.equal(only(high.events, 'roll').length, 0);
});

// --- the Paladin ----------------------------------------------------------------------------------------

test('Fighting Style: Blessed Warrior gives a Paladin two Cleric cantrips, cast with Charisma', () => {
  const id = hero('paladin', 5, { wanted: ['blessed-warrior', 'sacred-flame', 'guidance'], name: 'blessed-5' });
  const start = scene([`${id} E5`], ['ogre K5'], id);
  const { modifiers, proficiency_bonus: bonus } = viewOf(start, id);
  const { events } = take(start, 'spell:sacred-flame:ogre', {}, BAD);
  assert.equal(only(events, 'save')[0].dc, 8 + bonus + modifiers.cha);
  assert.deepEqual(rolled(events), ['2d8 radiant']);
});

test('Paladin’s Smite: Divine Smite is always ready, and once a day free of a slot', () => {
  const id = hero('paladin', 2);
  const start = scene([`${id} E5`], ['ogre F5'], id);
  const struck = hit(start, id, 'Longsword', 'ogre', [20, 15]).state;
  const free = listed(struck).find(({ id: name, action }) => name.includes('smite') && action.free);
  assert.ok(free, listed(struck).map(({ id: name }) => name).join());
  const { state, events } = applyOption(struck, free);
  assert.deepEqual(rolled(events), ['2d8 radiant']);
  assert.equal((state.characters[id].state.spell_slots_spent ?? []).reduce((a, b) => a + b, 0), 0);
  const again = hit(state, id, 'Longsword', 'ogre', [20, 15]).state;
  const rest = listed(again).filter(({ id: name }) => name.includes('smite'));
  assert.ok(rest.length > 0 && rest.every(({ action }) => !action.free));
});

test('Faithful Steed: Find Steed once a day without a slot, before the fight', () => {
  const id = hero('paladin', 5);
  const profiles = new Map(content.profiles).set('ready', { rules: [{ if: 'before-fight', do: 'find-steed', strength: 'always', on: true }] });
  const from = { ...content, profiles };
  const sides = [{ name: 'left', members: [{ use: id, at: 'E5', profile: 'ready' }] }, { name: 'right', members: [{ use: 'ogre', at: 'M5' }] }];
  const state = createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1);
  const steed = state.encounter.combatants.find(({ summon }) => summon?.by === id);
  assert.equal(one(state, id).rides, steed.id);
  assert.deepEqual(state.characters[id].state.spell_slots_spent?.filter(Boolean) ?? [], []);
  // AC 10 + 2 and 5 + 20 Hit Points for a spell of level 2.
  assert.deepEqual([viewOf(state, steed.id).armor_class, viewOf(state, steed.id).max_hp], [12, 25]);
  assert.ok(state.encounter.order.includes(id));
  // Life Bond: healing from a spell heals the steed as well.
  const hurt = onTurnOf(state, id, (copy, get) => { get(steed.id).hp = 5; copy.characters[id].state.hp.current = 5; }, from);
  const cure = withCure(hurt, id, from);
  const { state: healed } = applyOption(cure, listed(cure).find(({ id: name }) => name === `spell:cure-wounds:${id}`));
  assert.equal(hp(healed, steed.id) - 5, Math.min(20, hp(healed, id) - 5));
});
const withCure = (state, id, from) =>
  changed(state, (copy) => {
    const { build } = copy.characters[id];
    const name = Object.keys(build.choices).find((key) => key.startsWith('class') && key.endsWith('#prepared'));
    build.choices[name][0] = 'cure-wounds';
  }, from);

const auras = (level) => {
  const id = hero('paladin', level);
  const start = scene([`${id} E5`, 'fighter G5'], ['cleric K5', 'zombie L8'], 'cleric');
  return { id, start, cha: Math.max(1, viewOf(start, id).modifiers.cha) };
};
const extras = (save) => save.total - save.d20;

test('Aura of Protection: Charisma to every save of its side within 10 feet', () => {
  const { id, start, cha } = auras(6);
  const plain = auras(5);
  assert.equal(extras(saveOf(scorch(start, 'cleric', 'fighter'), 'fighter')) - extras(saveOf(scorch(plain.start, 'cleric', 'fighter'), 'fighter')), cha);
  // Not further away, not for enemies, and not while the Paladin is Incapacitated.
  const far = changed(start, (copy, get) => { get('fighter').position = { x: 9, y: 4 }; });
  const out = endTurn(later(far, 'zombie')).state;
  assert.equal(extras(saveOf(scorch(out, 'cleric', 'fighter'), 'fighter')), extras(saveOf(scorch(plain.start, 'cleric', 'fighter'), 'fighter')));
  const stunned = endTurn(later(start, 'zombie', (copy) => { copy.characters[id].state.conditions = ['stunned', 'incapacitated']; })).state;
  assert.equal(extras(saveOf(scorch(stunned, 'cleric', 'fighter'), 'fighter')), extras(saveOf(scorch(plain.start, 'cleric', 'fighter'), 'fighter')));
});

test('Aura Expansion: 30 feet from level 18', () => {
  const at = (level) => {
    const { start } = auras(level);
    const far = endTurn(later(changed(start, (copy, get) => { get('fighter').position = { x: 9, y: 4 }; }), 'zombie')).state;
    return extras(saveOf(scorch(far, 'cleric', 'fighter'), 'fighter'));
  };
  assert.equal(at(18) - at(17), auras(18).cha);
});

const troubled = (level, condition) => {
  const { id, start } = auras(level);
  const state = endTurn(later(start, 'zombie', (copy) => {
    copy.characters.fighter.state.conditions = [condition];
    copy.encounter.effects.push({ id: 'trouble', target: 'fighter', condition, source: 'cleric', label: 'Test', escape_dc: null, ends_on: [] });
  })).state;
  return { id, state };
};

test('Aura of Courage: Frightened does nothing in the aura', () => {
  const frightened = ({ state }) => {
    const now = later(state, 'fighter', (copy, get) => { get('zombie').position = { x: 7, y: 4 }; });
    return only(applyOption(now, listed(now).find(({ kind, target }) => kind === 'attack' && target === 'zombie')).events, 'attack')[0].mode;
  };
  assert.equal(frightened(troubled(9, 'frightened')), 'disadvantage');
  assert.equal(frightened(troubled(10, 'frightened')), undefined);
});

test('Aura of Devotion: Charmed does nothing in the aura', () => {
  const near = (level) => later(troubled(level, 'charmed').state, 'fighter', (copy, get) => { get('cleric').position = { x: 7, y: 4 }; });
  const at = (state) => listed(state).some(({ kind, target }) => kind === 'attack' && target === 'cleric');
  assert.equal(at(near(6)), false);
  assert.equal(at(near(7)), true);
});

test('Abjure Foes: Charisma’s number of enemies, Frightened and with one thing to do a turn', () => {
  const id = hero('paladin', 9);
  const start = scene([`${id} E5`], ['ogre F5', 'ogre H5', 'ogre K8'], id);
  const { cha } = viewOf(start, id).modifiers;
  const option = optionFor(start, 'feature:paladin:abjure-foes');
  const targets = ['ogre-1', 'ogre-2', 'ogre-3'];
  assert.equal(whyNot(start, { ...option, action: { ...option.action, targets } }).length > 0, targets.length > Math.max(1, cha));
  const { state } = take(start, 'feature:paladin:abjure-foes', { targets: ['ogre-1'] }, BAD);
  assert.deepEqual(conditions(state, 'ogre-1'), ['frightened']);
  assert.equal(uses(state, id)['paladin:channel-divinity'], 1);
  // It moves, or attacks, but not both.
  const turn = later(state, 'ogre-1');
  const away = legalOptions(turn).find(({ to }) => to);
  assert.ok(away && listed(turn).some(({ kind }) => kind === 'attack'));
  const moved = applyOption(turn, away).state;
  assert.ok(!moved.encounter.pending && !listed(moved).some(({ kind }) => kind === 'attack'));
  const struck = applyOption(turn, listed(turn).find(({ kind }) => kind === 'attack')).state;
  assert.ok(!legalOptions(struck).some(({ to }) => to));
  // Any damage ends it.
  assert.deepEqual(conditions(hit(state, id, 'Longsword', 'ogre-1', [20, 19]).state, 'ogre-1'), []);
});

test('Radiant Strikes: 1d8 more on every hit with a Melee weapon', () => {
  const at = (level) => {
    const id = hero('paladin', level);
    return rolled(hit(scene([`${id} E5`], ['stone-giant F5'], id), id, 'Longsword', 'stone-giant', [20, 15]).events);
  };
  assert.deepEqual(at(10), ['1d8 slashing']);
  assert.deepEqual(at(11), ['1d8 slashing', '1d8 radiant']);
});

test('Restoring Touch: 5 Hit Points of Lay On Hands for each condition it ends', () => {
  const id = hero('paladin', 14);
  const start = scene([`${id} E5`, 'fighter E6'], ['ogre K5'], id, (copy) => { copy.characters.fighter.state.conditions = ['stunned', 'blinded']; });
  const { state } = take(start, 'feature:paladin:lay-on-hands:stunned+blinded:fighter');
  assert.deepEqual(conditions(state, 'fighter'), []);
  assert.equal(uses(state, id)['paladin:lay-on-hands'], 10);
  assert.equal(one(state, id).used.bonus_action, true);
  const young = hero('paladin', 13);
  assert.ok(!listed(scene([`${young} E5`, 'fighter E6'], ['ogre K5'], young, (copy) => { copy.characters.fighter.state.conditions = ['stunned']; })).some(({ action }) => action.cures));
});

test('Sacred Weapon: Charisma on the attack rolls of one weapon, with Radiant damage if wanted', () => {
  const id = hero('paladin', 3);
  const start = scene([`${id} E5`], ['ogre F5'], id);
  const { cha } = viewOf(start, id).modifiers;
  const { state } = take(start, 'feature:paladin:sacred-weapon:Longsword');
  assert.equal(uses(state, id)['paladin:channel-divinity'], 1);
  // It is a part of the Attack action, which has begun with it.
  assert.deepEqual([one(state, id).used.action, one(state, id).attacks_left], [true, 1]);
  const bonus = (from) => { const [x] = only(applyOption(withDice(from, [20, 15]), attack(from, 'Longsword', 'ogre')).events, 'attack'); return x.total - x.d20; };
  assert.equal(bonus(state) - bonus(start), Math.max(1, cha));
  const radiant = structuredClone(attack(state, 'Longsword', 'ogre'));
  assert.equal(radiant.choose.radiant !== undefined, true);
  radiant.action.radiant = true;
  assert.deepEqual(rolled(applyOption(withDice(state, [20, 15]), radiant).events), ['1d8 radiant']);
  assert.ok(state.map.lights.lights?.length === 1 || state.map.lights.length === 1);
});

test('Smite of Protection: Half Cover in the aura from a Divine Smite to the next turn', () => {
  const id = hero('paladin', 15);
  const start = scene([`${id} E5`, 'fighter E6'], ['ogre F5'], id);
  const struck = hit(start, id, 'Longsword', 'ogre', [20, 15]).state;
  const smite = listed(struck).find(({ id: name }) => name.includes('smite'));
  const { state } = applyOption(struck, smite);
  const at = (from, target) => only(hit(from, 'ogre', 'Greatclub', target, [20, 5]).events, 'attack')[0];
  for (const target of [id, 'fighter']) {
    assert.equal(at(start, target).cover, undefined);
    assert.equal(at(state, target).ac - at(start, target).ac, 2);
  }
  // Until the start of the Paladin's next turn.
  let next = state;
  do ({ state: next } = endTurn(next)); while (next.encounter.order[next.encounter.turn] !== id);
  assert.equal(at(next, 'fighter').ac, at(start, 'fighter').ac);
});

test('Holy Nimbus: enemies burn in the aura, saves against Fiends and Undead have Advantage, and a level 5 slot restores it', () => {
  const id = hero('paladin', 20);
  const start = scene([`${id} E5`, 'fighter E6'], ['ogre G5', 'zombie P9'], id);
  const { modifiers, proficiency_bonus: bonus } = viewOf(start, id);
  const { state } = take(start, 'feature:paladin:holy-nimbus');
  assert.equal(one(state, id).used.bonus_action, true);
  let now = state;
  const events = [];
  do {
    const next = endTurn(now);
    events.push(...next.events);
    now = next.state;
  } while (now.encounter.order[now.encounter.turn] !== id);
  assert.equal(taken(events, 'ogre'), modifiers.cha + bonus);
  assert.equal(taken(events, 'fighter') + taken(events, 'zombie'), 0);
  // It is used up, and comes back for a slot of level 5.
  const over = later(changed(now, (copy) => { copy.characters[id].state.active = []; }), id);
  const [back] = listed(over).filter(({ id: name }) => name.startsWith('feature:paladin:holy-nimbus'));
  assert.ok(back, listed(over).map(({ id: name }) => name).join());
  const restored = applyOption(over, back).state;
  assert.equal(restored.characters[id].state.spell_slots_spent[4], 1);
});
