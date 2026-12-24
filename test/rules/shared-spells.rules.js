// The effects that many spells share do what the SRD 5.2.1 PDF says: extra actions and changed
// Speed, teleports, Invisibility, stopping and ending spells, lifting and moving creatures, rings,
// domes and breakable walls, death and revival, and created items that expire (Build Plan, P20).
// Page numbers are the PDF's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, resourcesOf, viewOf, whyNot } from '../../src/rules/fight.js';
import { applyAction } from '../../engine/dist/index.js';
import { calmly, changed, content, fight, onTurnOf, strike, withDice } from './arena.js';
import './casters.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const has = (state, id, condition) => viewOf(state, id).conditions.includes(condition);
const find = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  assert.ok(found, `${id} isn't an option. These are: ${legalOptions(state).map((o) => o.id).join(', ')}`);
  return found;
};
const ids = (state) => legalOptions(state).map(({ id }) => id);
/** Nobody uses anything else, such as Heroic Inspiration. */
const declining = (done) => {
  while (done.state.encounter.pending) {
    const { state, events } = applyOption(done.state, find(done.state, 'decline'));
    done = { state, events: [...done.events, ...events] };
  }
  return done;
};
/** Takes the option with this id, with changes to its action. */
const take = (state, id, change = {}) => {
  const option = find(state, id);
  return declining(calmly(state, { ...option, action: { ...option.action, ...change } }));
};
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, extra_used: undefined, first_action: undefined, cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** Nobody but this creature has a Reaction left, so that nobody counters its spells. */
const quietly = (who) => (copy) => {
  for (const c of copy.encounter.combatants) if (c.id !== who) c.used.reaction = true;
};
/** The same fight on this creature's turn, with nothing used yet. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), structuredClone(FRESH));
    change(copy, get);
  });
const start = (left, right, who, setup) => onTurnOf(fight(left, right, setup), who);
const slots = (state, id, level) => resourcesOf(state, id)[`spell_slot:${level}`].left;
const concentrates = (state, id) => (at(state, id).character ? state.characters[id].state.concentration : at(state, id).concentration);
/** Ends turns until it is this creature's. */
const until = (state, who) => {
  const events = [];
  for (let i = 0; i < 12; i++) {
    const done = calmly(state, find(state, 'end-turn'));
    state = done.state;
    events.push(...done.events);
    if (state.encounter.order[state.encounter.turn] === who) return { state, events };
  }
  throw new Error(`${who} never gets a turn.`);
};
/** Lets go of what someone concentrates on. */
const letGo = (state, id) => changed(state, (copy) => { copy.characters[id].state.concentration = null; });

// --- Haste, p. 139 ----------------------------------------------------------------------------------
// "the target's Speed is doubled, it gains a +2 bonus to Armor Class, it has Advantage on Dexterity
// saving throws, and it gains an additional action on each of its turns. That action can be used to take
// only the Attack (one attack only), Dash, Disengage, Hide, or Utilize action. When the spell ends, the
// target is Incapacitated and has a Speed of 0 until the end of its next turn, as a wave of lethargy
// washes over it."

const hasted = (enemies = ['zombie E3'], who = 'fighter') => {
  const before = changed(start(['mage9 C3', 'fighter D3'], enemies, 'mage9'), quietly('mage9'));
  return { before, state: take(before, `spell:haste:${who}`).state };
};

test('Haste doubles Speed, adds 2 to AC and gives Advantage on Dexterity saves', () => {
  const { before, state } = hasted(['mage9b K9']);
  const reaches = (s) => Math.max(...legalOptions(later(s, 'fighter')).filter(({ kind, to }) => kind === 'move' && to).map(({ feet }) => feet));
  assert.equal(reaches(before), 30);
  assert.equal(reaches(changed(state, () => {})), 60);
  assert.equal(viewOf(state, 'fighter').armor_class, viewOf(before, 'fighter').armor_class + 2);
  const burnt = take(later(state, 'mage9b', quietly('mage9b')), 'spell:wall-of-fire:around-D3', { wall: { center: { x: 5, y: 2 }, radius: 10, side: 'in' } });
  const save = only(burnt.events, 'save').find(({ who }) => who === 'fighter');
  assert.equal(save.mode, 'advantage');
});

test('Haste gives one more attack on a turn, and not one more spell', () => {
  const { state } = hasted();
  const tough = (copy, get) => { get('zombie').hp = 200; };
  let now = later(state, 'fighter', tough);
  now = strike(now, 'Greatsword', 'zombie').state;
  now = strike(changed(now, tough), 'Greatsword', 'zombie').state;
  assert.ok(!legalOptions(now).some(({ kind, cost }) => kind === 'attack' && cost === 'attack'));
  assert.ok(!ids(now).includes('action:dodge'));
  // On oneself: a spell and then an attack, and no second action for a spell.
  const own = hasted(['zombie D4'], 'mage9').state;
  const cast = take(later(own, 'mage9', tough), 'spell:fire-bolt:zombie').state;
  assert.ok(!ids(cast).includes('spell:fire-bolt:zombie'));
  assert.ok(legalOptions(cast).some(({ action }) => action.type === 'attack'));
});

test('Haste lets its target attack first and still cast a spell with its own action', () => {
  const own = hasted(['zombie D4'], 'mage9').state;
  const now = later(own, 'mage9', (copy, get) => { get('zombie').hp = 200; });
  const attack = legalOptions(now).find(({ action }) => action.type === 'attack');
  const struck = applyOption(now, attack).state;
  assert.ok(ids(struck).includes('spell:fire-bolt:zombie'));
  const both = take(struck, 'spell:fire-bolt:zombie').state;
  assert.ok(!legalOptions(both).some(({ action }) => action.type === 'attack'));
});

test("Haste's action can be a Dash, but not a Dodge", () => {
  const { state } = hasted();
  const dodged = take(later(state, 'fighter'), 'action:dodge').state;
  assert.ok(ids(dodged).includes('action:dash'));
  assert.ok(ids(dodged).includes('action:disengage'));
  const dashed = take(dodged, 'action:dash').state;
  assert.ok(!ids(dashed).includes('action:disengage'));
  assert.equal(at(dashed, 'fighter').extra_movement, 60);
});

test('when Haste ends its target is Incapacitated and can not move until the end of its next turn', () => {
  const { state } = hasted();
  const ended = calmly(letGo(state, 'mage9'), find(letGo(state, 'mage9'), 'end-turn')).state;
  assert.ok(has(ended, 'fighter', 'incapacitated'));
  assert.equal(viewOf(ended, 'fighter').armor_class, viewOf(hasted().before, 'fighter').armor_class);
  const { state: turn } = ended.encounter.order[ended.encounter.turn] === 'fighter' ? { state: ended } : until(ended, 'fighter');
  assert.ok(!legalOptions(turn).some(({ kind }) => ['attack', 'action'].includes(kind)));
  assert.ok(!legalOptions(turn).some(({ kind, to }) => kind === 'move' && to));
  const over = calmly(turn, find(turn, 'end-turn')).state;
  assert.ok(!has(over, 'fighter', 'incapacitated'));
  const { state: next } = until(over, 'fighter');
  assert.ok(legalOptions(next).some(({ kind, to }) => kind === 'move' && to));
});

// --- Slow, p. 163 -----------------------------------------------------------------------------------
// "An affected target's Speed is halved, it takes a −2 penalty to AC and Dexterity saving throws, and it
// can't take Reactions. On its turns, it can take either an action or a Bonus Action, not both, and it can
// make only one attack if it takes the Attack action. If it casts a spell with a Somatic component, there is
// a 25 percent chance the spell fails ... An affected target repeats the save at the end of each of its
// turns, ending the spell on itself on a success."

const slowed = (enemies = ['warrior-veteran H3'], dice = [[20, 1]]) => {
  const before = later(start(['mage9 C3', 'fighter D3'], enemies, 'mage9'), 'mage9', enemies[0].startsWith('mage9b') ? quietly('mage9') : undefined);
  const { state, events } = take(withDice(before, ...dice), 'spell:slow');
  return { before, state, events };
};

test('Slow halves Speed, takes 2 off AC and stops Reactions', () => {
  const { before, state } = slowed();
  const id = 'warrior-veteran';
  assert.equal(viewOf(state, id).armor_class, viewOf(before, id).armor_class - 2);
  const most = (s) => Math.max(...legalOptions(later(s, id)).filter(({ kind, to }) => kind === 'move' && to).map(({ feet }) => feet));
  assert.equal(most(before), 30);
  assert.equal(most(state), 15);
  // The Fighter walks out of its reach, and it can't strike.
  const beside = (s) => later(s, 'fighter', (copy, get) => { get('fighter').position = { x: 6, y: 2 }; });
  const provoked = (s) => {
    const away = legalOptions(beside(s)).find(({ to }) => to === 'D3');
    return only(applyOption(beside(s), away).events, 'stopped').length + applyOption(beside(s), away).state.asking.length;
  };
  assert.ok(provoked(before) > 0);
  assert.equal(provoked(state), 0);
});

test('Slow leaves one attack of a Multiattack, and an action or a Bonus Action', () => {
  const { before, state } = slowed();
  const id = 'warrior-veteran';
  const beside = (s) => later(s, id, (copy, get) => {
    get('fighter').position = { x: 6, y: 2 };
    copy.characters.fighter.state.hp.current = 28;
  });
  const [name] = legalOptions(beside(before)).filter(({ action }) => action.type === 'attack').map(({ action }) => action.attack);
  const left = (s) => at(calmly(beside(s), legalOptions(beside(s)).find(({ action }) => action.attack === name && action.type === 'attack')).state, id).attacks_left;
  assert.ok(left(before) > 0);
  assert.equal(left(state), 0);
  // The Mage under Slow casts Misty Step with its Bonus Action, and then has no action.
  const rival = slowed(['mage9b H3']).state;
  assert.ok(has(rival, 'mage9b', 'incapacitated') === false);
  const stepped = take(later(rival, 'mage9b', quietly('mage9b')), 'spell:misty-step').state;
  assert.ok(!ids(stepped).some((x) => x.startsWith('spell:') || x === 'action:dodge'));
});

test('Slow makes a spell with a Somatic component fail on 25 or less, and the slot is spent', () => {
  const rival = slowed(['mage9b H3']).state;
  const now = later(rival, 'mage9b', quietly('mage9b'));
  const cast = (face) => take(withDice(now, [100, face]), 'spell:magic-missile:fighter');
  const failed = cast(25);
  assert.equal(only(failed.events, 'spell-stopped').length, 1);
  assert.equal(only(failed.events, 'damage').length, 0);
  assert.equal(slots(failed.state, 'mage9b', 1), slots(now, 'mage9b', 1) - 1);
  assert.equal(at(failed.state, 'mage9b').used.action, true);
  const worked = cast(26);
  assert.equal(only(worked.events, 'spell-stopped').length, 0);
  assert.ok(only(worked.events, 'damage').length > 0);
  // Misty Step has only a Verbal component.
  assert.equal(only(take(now, 'spell:misty-step').events, 'roll').length, 0);
});

test('Slow spares the friends its caster chooses, and ends on whoever saves at the end of its turn', () => {
  const { state, events } = slowed(['zombie H3', 'zombie I3'], [[20, 1], [20, 1]]);
  assert.deepEqual(only(events, 'save').map(({ who }) => who), ['zombie-1', 'zombie-2']);
  const ends = (face) => calmly(withDice(later(state, 'zombie-1'), [20, face]), find(later(state, 'zombie-1'), 'end-turn'));
  const speedOf = (s, id) => Math.max(...legalOptions(later(s, id)).filter(({ kind, to }) => kind === 'move' && to).map(({ feet }) => feet));
  assert.equal(speedOf(ends(1).state, 'zombie-1'), 10);
  const free = ends(20).state;
  assert.equal(speedOf(free, 'zombie-1'), 20);
  assert.equal(speedOf(free, 'zombie-2'), 10);
  assert.equal(concentrates(free, 'mage9'), 'Slow');
});

// --- Misty Step, p. 150 -----------------------------------------------------------------------------
// "Briefly surrounded by silvery mist, you teleport up to 30 feet to an unoccupied space you can see."

test('Misty Step goes 30 feet without provoking, to a free space in sight', () => {
  const state = start(['mage9 C3', 'fighter D3'], ['warrior-veteran C4'], 'mage9');
  const { state: gone, events } = take(state, 'spell:misty-step', { to: { x: 8, y: 2 } });
  assert.deepEqual(at(gone, 'mage9').position, { x: 8, y: 2 });
  assert.equal(only(events, 'reaction').length, 0);
  assert.equal(at(gone, 'mage9').moved, 0);
  assert.equal(at(gone, 'mage9').used.bonus_action, true);
  assert.equal(at(gone, 'mage9').used.action, false);
  const option = find(state, 'spell:misty-step');
  const refused = (to) => whyNot(state, { ...option, action: { ...option.action, to } }).join(' ');
  assert.match(refused({ x: 9, y: 2 }), /35 feet/);
  assert.match(refused({ x: 3, y: 2 }), /Fighter/);
  assert.match(refused({ x: 40, y: 2 }), /./);
});

test('Misty Step does not go where its caster can not see', () => {
  const state = start(['mage9 C3', 'mage9b C4'], ['zombie K9'], 'mage9');
  const blind = later(state, 'mage9', (copy) => { copy.characters.mage9.state.conditions = ['blinded']; });
  assert.ok(!ids(blind).includes('spell:misty-step'));
});

test('Misty Step gets out of a Grapple', () => {
  const held = changed(start(['mage9 C3'], ['warrior-veteran C4'], 'mage9'), (copy) => {
    copy.characters.mage9.state.conditions.push('grappled');
    copy.encounter.effects.push({
      id: 'effect-99', target: 'mage9', condition: 'grappled', source: 'warrior-veteran', label: 'Grapple', concentration: false, ends: null,
      escape_dc: 13, escape_skill: null, ends_on: [], repeat_save: null,
    });
  });
  const gone = take(held, 'spell:misty-step', { to: { x: 7, y: 2 } }).state;
  assert.ok(!has(gone, 'mage9', 'grappled'));
});

// --- Invisibility, p. 143 ---------------------------------------------------------------------------
// "A creature you touch has the Invisible condition until the spell ends. The spell ends early immediately
// after the target makes an attack roll, deals damage, or casts a spell."

const unseen = (who = 'fighter') => take(start(['mage9 C3', 'fighter D3'], ['zombie E3'], 'mage9'), `spell:invisibility:${who}`).state;

test('Invisibility lasts until its target attacks, and that attack still has Advantage', () => {
  const state = unseen();
  assert.ok(has(state, 'fighter', 'invisible'));
  const against = only(strike(later(state, 'zombie'), 'Slam', 'fighter').events, 'attack')[0];
  assert.equal(against.mode, 'disadvantage');
  const { state: after, events } = strike(later(state, 'fighter'), 'Greatsword', 'zombie');
  assert.equal(only(events, 'attack')[0].mode, 'advantage');
  assert.ok(!has(after, 'fighter', 'invisible'));
  assert.equal(concentrates(after, 'mage9'), null);
});

test('Invisibility ends when its target casts a spell, but not when it moves or Dodges', () => {
  const own = unseen('mage9');
  assert.ok(has(own, 'mage9', 'invisible'));
  const now = later(own, 'mage9');
  assert.ok(has(take(now, 'action:dodge').state, 'mage9', 'invisible'));
  assert.ok(!has(take(now, 'spell:misty-step').state, 'mage9', 'invisible'));
});

test('Invisibility with a higher slot is for one creature more a level', () => {
  const state = start(['mage9 C3', 'fighter D3'], ['zombie H3'], 'mage9');
  const both = take(state, 'spell:invisibility:fighter', { targets: ['fighter', 'mage9'], slot_level: 3 }).state;
  assert.ok(has(both, 'fighter', 'invisible') && has(both, 'mage9', 'invisible'));
  const option = find(state, 'spell:invisibility:fighter');
  assert.ok(whyNot(state, { ...option, action: { ...option.action, targets: ['fighter', 'mage9'] } }).length);
  // One of them attacks: the other stays Invisible.
  const { state: after } = strike(later(both, 'fighter', (copy, get) => { get('zombie').position = { x: 4, y: 2 }; }), 'Greatsword', 'zombie');
  assert.deepEqual([has(after, 'fighter', 'invisible'), has(after, 'mage9', 'invisible')], [false, true]);
});

// --- Counterspell, p. 120 ---------------------------------------------------------------------------
// "You attempt to interrupt a creature in the process of casting a spell. The creature makes a Constitution
// saving throw. On a failed save, the spell dissipates with no effect, and the action, Bonus Action, or
// Reaction used to cast it is wasted. If that spell was cast with a spell slot, the slot isn't expended."

const duel = (change) => later(start(['mage9 C3', 'fighter D3'], ['mage9b H3'], 'mage9'), 'mage9', change);
/** The Mage casts, and its Rival answers. */
const countering = (state, id, use, change = {}) => {
  const option = find(state, id);
  const asked = applyOption(state, { ...option, action: { ...option.action, ...change } });
  assert.equal(asked.state.encounter.pending?.kind, 'counterspell');
  return declining(applyOption(asked.state, find(asked.state, use ? 'use' : 'decline')));
};

test("Counterspell wastes the caster's action and leaves the slot unspent", () => {
  const state = duel();
  const { state: after, events } = countering(withDice(state, [20, 1]), 'spell:magic-missile:mage9b', true);
  const [save] = only(events, 'save');
  assert.deepEqual([save.who, save.ability, save.success], ['mage9', 'con', false]);
  assert.equal(only(events, 'spell-stopped').length, 1);
  assert.equal(only(events, 'damage').length, 0);
  assert.equal(at(after, 'mage9').used.action, true);
  assert.equal(slots(after, 'mage9', 1), slots(state, 'mage9', 1));
  assert.equal(slots(after, 'mage9b', 3), slots(state, 'mage9b', 3) - 1);
  assert.equal(at(after, 'mage9b').used.reaction, true);
});

test('a spell goes on when its caster saves against Counterspell, or nobody uses it', () => {
  const state = duel();
  const saved = countering(withDice(state, [20, 20]), 'spell:magic-missile:mage9b', true);
  assert.ok(only(saved.events, 'damage').length > 0);
  const left = countering(state, 'spell:magic-missile:mage9b', false);
  assert.equal(slots(left.state, 'mage9b', 3), slots(state, 'mage9b', 3));
});

test('Counterspell stops a Bonus Action spell, and that Bonus Action is gone', () => {
  const { state: after } = countering(withDice(duel(), [20, 1]), 'spell:misty-step', true);
  assert.deepEqual(at(after, 'mage9').position, { x: 2, y: 2 });
  assert.equal(at(after, 'mage9').used.bonus_action, true);
  assert.equal(at(after, 'mage9').used.action, false);
  assert.equal(slots(after, 'mage9', 2), slots(duel(), 'mage9', 2));
});

test('nobody is asked to counter from beyond 60 feet, without a Reaction, or without seeing the caster', () => {
  const asks = (change) => {
    const state = duel(change);
    return applyOption(state, find(state, 'spell:misty-step')).state.encounter.pending !== null;
  };
  assert.equal(asks(), true);
  assert.equal(asks((_, get) => { get('mage9b').position = { x: 14, y: 2 }; }), true);
  assert.equal(asks((_, get) => { get('mage9b').position = { x: 15, y: 2 }; }), false);
  assert.equal(asks((_, get) => { get('mage9b').used.reaction = true; }), false);
  assert.equal(asks((copy) => { copy.characters.mage9b.state.conditions = ['blinded']; }), false);
});

test('Counterspell can be countered itself', () => {
  const state = later(start(['mage9 C3', 'fighter D3'], ['mage9b H3'], 'mage9'), 'mage9b');
  // The Rival casts, the Mage counters, and the Rival has cast with a slot this turn already.
  const asked = applyOption(state, find(state, 'spell:magic-missile:fighter'));
  assert.equal(asked.state.encounter.pending.combatant, 'mage9');
  const done = applyOption(asked.state, find(asked.state, 'use'));
  assert.equal(done.state.encounter.pending, null);
  // With a friend of the Rival who has Counterspell too, the Mage's own can be stopped.
  const three = later(start(['mage9 C3', 'fighter D3'], ['mage9b H3', 'mage9b H4'], 'mage9'), 'mage9b-1');
  const first = applyOption(withDice(three, [20, 1]), find(three, 'spell:magic-missile:fighter'));
  const second = applyOption(first.state, find(first.state, 'use'));
  assert.equal(second.state.encounter.pending.combatant, 'mage9b-2');
  const last = declining(applyOption(second.state, find(second.state, 'use')));
  assert.ok(only(last.events, 'damage').length > 0);
});

test('the one who counters is told the spell only with the setting counterspell.knows', () => {
  const about = (changes) => {
    const state = later(start(['mage9 C3', 'fighter D3'], ['mage9b H3'], 'mage9', { changes }), 'mage9');
    return applyOption(state, find(state, 'spell:misty-step')).state.encounter.pending;
  };
  assert.equal(about().about.spell, undefined);
  assert.doesNotMatch(about().question, /Misty Step/);
  assert.equal(about({ 'counterspell.knows': 'known' }).about.spell, 'misty-step');
  assert.throws(() => about({ 'counterspell.knows': 'maybe' }), /can't be/);
});

// --- Dispel Magic, p. 124 ---------------------------------------------------------------------------
// "Any ongoing spell of level 3 or lower on the target ends. For each ongoing spell of level 4 or higher on
// the target, make an ability check using your spellcasting ability (DC 10 plus that spell's level). On a
// successful check, the spell ends. ... You automatically end a spell on the target if the spell's level is
// equal to or less than the level of the spell slot you use."

test('Dispel Magic ends Haste, and the target loses its turn as after any end of Haste', () => {
  const { state } = hasted(['druid9 H3']);
  const now = later(state, 'druid9', quietly('druid9'));
  const { state: after } = take(now, 'spell:dispel-magic:fighter');
  assert.ok(has(after, 'fighter', 'incapacitated'));
  assert.equal(concentrates(after, 'mage9'), null);
  assert.ok(!ids(now).includes('spell:dispel-magic:mage9'));
});

test('Dispel Magic needs a check against a spell above its slot, and none with a slot as high', () => {
  const fire = take(start(['mage9 C3', 'fighter D3'], ['druid9 J3'], 'mage9'), 'spell:wall-of-fire:around-J3').state;
  const [zone] = fire.encounter.zones;
  const now = later(fire, 'druid9', quietly('druid9'));
  const id = `spell:dispel-magic:${zone.id}`;
  const failed = take(withDice(now, [20, 1]), id);
  assert.equal(only(failed.events, 'check')[0].dc, 14);
  assert.equal(failed.state.encounter.zones.length, 1);
  const passed = take(withDice(now, [20, 20]), id).state;
  assert.equal(passed.encounter.zones.length, 0);
  assert.equal(concentrates(passed, 'mage9'), null);
  const sure = take(now, id, { slot_level: 4 });
  assert.equal(only(sure.events, 'check').length, 0);
  assert.equal(sure.state.encounter.zones.length, 0);
});

test('Dispel Magic ends a spell on its target alone, or everywhere with the setting dispel.ends', () => {
  const left = (changes) => {
    const before = start(['mage9 C3', 'fighter D3'], ['zombie E3', 'druid9 H3'], 'mage9', { changes });
    const both = take(before, 'spell:invisibility:fighter', { targets: ['fighter', 'mage9'], slot_level: 3 }).state;
    const seeing = later(both, 'druid9', quietly('druid9'));
    // An Invisible creature can't be seen, but Dispel Magic asks for a target in range, not for sight.
    const { state } = take(seeing, 'spell:dispel-magic:fighter');
    return ['fighter', 'mage9'].map((id) => has(state, id, 'invisible'));
  };
  assert.deepEqual(left(), [false, true]);
  assert.deepEqual(left({ 'dispel.ends': 'everywhere' }), [false, false]);
});

// --- Levitate, p. 144 -------------------------------------------------------------------------------
// "One creature ... rises vertically up to 20 feet and remains suspended there for the duration. ... An
// unwilling creature that succeeds on a Constitution saving throw is unaffected. The target can move only by
// pushing or pulling against a fixed object or surface within reach ... When the spell ends, the target
// floats gently to the ground if it is still aloft."

const lifted = (face = 1) => take(withDice(start(['mage9 C3', 'fighter D3'], ['zombie E3'], 'mage9'), [20, face]), 'spell:levitate:zombie');

test('Levitate holds whoever fails its save 20 feet up, out of reach and unable to move', () => {
  const { state } = lifted();
  assert.equal(at(state, 'zombie').altitude, 20);
  const own = later(state, 'zombie');
  assert.ok(!legalOptions(own).some(({ kind, to }) => kind === 'move' && to));
  assert.ok(!legalOptions(own).some(({ action }) => action.type === 'attack'));
  assert.equal(at(lifted(20).state, 'zombie').altitude, 0);
});

test('Levitate moves its target up or down with a Magic action, and lets it float down at the end', () => {
  const { state } = lifted();
  const now = later(state, 'mage9');
  const higher = take(now, 'spell:lift:levitate:up:zombie').state;
  assert.equal(at(higher, 'zombie').altitude, 40);
  assert.equal(at(higher, 'mage9').used.action, true);
  const down = take(now, 'spell:lift:levitate:down:zombie').state;
  assert.equal(at(down, 'zombie').altitude, 0);
  const option = find(now, 'spell:lift:levitate:up:zombie');
  assert.match(whyNot(now, { ...option, action: { ...option.action, to: { x: 4, y: 2, altitude: 45 } } }).join(), /20 feet/);
  const over = calmly(letGo(state, 'mage9'), find(letGo(state, 'mage9'), 'end-turn'));
  assert.equal(at(over.state, 'zombie').altitude, 0);
  assert.equal(only(over.events, 'damage').length, 0);
  assert.ok(!has(over.state, 'zombie', 'prone'));
});

test('Levitate on oneself needs no save, and going up or down takes no action', () => {
  const { state, events } = take(start(['mage9 C3'], ['zombie H3'], 'mage9'), 'spell:levitate:mage9');
  assert.equal(only(events, 'save').length, 0);
  assert.equal(at(state, 'mage9').altitude, 20);
  const now = later(state, 'mage9');
  const down = take(now, 'spell:lift:levitate:down:mage9').state;
  assert.equal(at(down, 'mage9').used.action, false);
  assert.ok(ids(down).includes('spell:fire-bolt:zombie'));
  assert.ok(!ids(down).includes('spell:lift:levitate:up:mage9'));
});

// --- Telekinesis, p. 167 ----------------------------------------------------------------------------
// "The target must succeed on a Strength saving throw, or you move it up to 30 feet in any direction within
// the spell's range. Until the end of your next turn, the creature has the Restrained condition, and if you
// lift it into the air, it is suspended there. It falls at the end of your next turn unless you use this
// option on it again and it fails the save."

const grabbed = (face = 1, change = {}) => take(withDice(start(['mage9 C3', 'fighter D3'], ['zombie H3'], 'mage9'), [20, face]), 'spell:telekinesis:zombie', change);

test('Telekinesis lifts a creature 30 feet and holds it there Restrained, or does nothing on a save', () => {
  const { state } = grabbed();
  assert.equal(at(state, 'zombie').altitude, 30);
  assert.ok(has(state, 'zombie', 'restrained'));
  const saved = grabbed(20).state;
  assert.deepEqual([at(saved, 'zombie').altitude, has(saved, 'zombie', 'restrained')], [0, false]);
});

test("Telekinesis drops its target at the end of the caster's next turn", () => {
  const { state: next } = until(grabbed().state, 'mage9');
  assert.equal(at(next, 'zombie').altitude, 30);
  const { state, events } = calmly(next, find(next, 'end-turn'));
  assert.equal(at(state, 'zombie').altitude, 0);
  assert.ok(!has(state, 'zombie', 'restrained'));
  const [fall] = only(events, 'damage');
  assert.equal(fall.cause, 'Falling');
  assert.equal(fall.parts[0].dice.length, 3);
});

test('Telekinesis moves its target again with a Magic action, without another slot', () => {
  const { state: next } = until(grabbed().state, 'mage9');
  const again = take(withDice(next, [20, 1]), 'spell:lift:telekinesis:zombie', { to: { x: 11, y: 2, altitude: 10 } }).state;
  assert.deepEqual([at(again, 'zombie').position.x, at(again, 'zombie').altitude], [11, 10]);
  assert.equal(slots(again, 'mage9', 5), slots(next, 'mage9', 5));
  assert.equal(at(again, 'mage9').used.action, true);
  // Held for another turn.
  assert.equal(at(calmly(again, find(again, 'end-turn')).state, 'zombie').altitude, 10);
  // On a save, the first hold still runs out.
  const saved = take(withDice(next, [20, 20]), 'spell:lift:telekinesis:zombie').state;
  assert.equal(at(calmly(saved, find(saved, 'end-turn')).state, 'zombie').altitude, 0);
});

test('Telekinesis reaches 30 feet any way, and no further', () => {
  const pushed = grabbed(1, { to: { x: 13, y: 2 } }).state;
  assert.deepEqual(at(pushed, 'zombie').position, { x: 13, y: 2 });
  const state = start(['mage9 C3', 'fighter D3'], ['zombie H3'], 'mage9');
  const option = find(state, 'spell:telekinesis:zombie');
  const why = (to) => whyNot(state, { ...option, action: { ...option.action, to } }).join();
  assert.match(why({ x: 14, y: 2 }), /30 feet/);
  assert.match(why({ x: 3, y: 2 }), /Fighter/);
});

// --- Death Ward, p. 122 -----------------------------------------------------------------------------
// "The first time the target would drop to 0 Hit Points before the spell ends, the target instead drops to 1
// Hit Point, and the spell ends."

test('Death Ward leaves its target at 1 HP once', () => {
  const warded = take(start(['priest9 C3', 'fighter D3'], ['zombie E3'], 'priest9'), 'spell:death-ward:fighter').state;
  assert.equal(concentrates(warded, 'priest9'), null);
  const weak = (s) => withDice(later(s, 'zombie', (copy) => { copy.characters.fighter.state.hp.current = 1; }), [20, 20], [8, 8], [8, 8]);
  const first = strike(weak(warded), 'Slam', 'fighter').state;
  assert.equal(viewOf(first, 'fighter').hp, 1);
  assert.ok(!has(first, 'fighter', 'unconscious'));
  const second = strike(weak(first), 'Slam', 'fighter').state;
  assert.equal(viewOf(second, 'fighter').hp, 0);
});

// --- Revivify, p. 159 -------------------------------------------------------------------------------
// "V, S, M (a diamond worth 300+ GP, which the spell consumes) ... You touch a creature that has died
// within the last minute. That creature revives with 1 Hit Point."

const fallen = (carry = { diamond: 2 }, died = 1) => {
  const sides = [
    { name: 'left', members: [{ use: 'priest9', at: 'C3', carry }, { use: 'fighter', at: 'D3' }] },
    { name: 'right', members: [{ use: 'zombie', at: 'J3' }] },
  ];
  return later(fight([], [], { sides }), 'priest9', (copy, get) => {
    copy.encounter.round = 12;
    copy.characters.fighter.state.hp.current = 0;
    copy.characters.fighter.state.dead = true;
    get('fighter').died = died;
  });
};

test('Revivify brings back whoever died in the last minute with 1 HP, and uses up a diamond', () => {
  const state = fallen({ diamond: 2 }, 2);
  const { state: after } = take(state, 'spell:revivify:fighter');
  assert.equal(viewOf(after, 'fighter').hp, 1);
  assert.equal(after.characters.fighter.state.dead, false);
  const diamonds = (s) => s.characters.priest9.state.inventory.find(({ item }) => item === 'diamond')?.qty ?? 0;
  assert.deepEqual([diamonds(state), diamonds(after)], [2, 1]);
  assert.ok(legalOptions(later(after, 'fighter')).some(({ kind }) => kind === 'action'));
});

test('Revivify needs a diamond, and comes too late after a minute', () => {
  assert.ok(!ids(fallen({}, 12)).includes('spell:revivify:fighter'));
  assert.ok(ids(fallen({ diamond: 1 }, 2)).includes('spell:revivify:fighter'));
  assert.ok(!ids(fallen({ diamond: 1 }, 1)).includes('spell:revivify:fighter'));
});

// --- Goodberry, p. 137 ------------------------------------------------------------------------------
// "Ten berries appear in your hand ... Uneaten berries disappear when the spell ends." (24 hours)

/** A character after a rest. */
const restUp = (state, id, length) => applyAction(state.characters[id].build, state.characters[id].state, content.catalog, { type: `${length}_rest` }).state;
const berries = (state, id) => state.characters[id].state.inventory.filter(({ item }) => item === 'goodberry').reduce((sum, { qty }) => sum + qty, 0);

test('Goodberry makes ten berries, each heals 1 HP for a Bonus Action, and the rest are gone after a Long Rest', () => {
  const made = take(start(['druid9 C3'], ['zombie J3'], 'druid9'), 'spell:goodberry').state;
  assert.equal(berries(made, 'druid9'), 10);
  const hurt = later(made, 'druid9', (copy) => { copy.characters.druid9.state.hp.current = 5; });
  const eaten = take(hurt, 'feature:goodberry:druid9').state;
  assert.deepEqual([viewOf(eaten, 'druid9').hp, berries(eaten, 'druid9'), at(eaten, 'druid9').used.bonus_action], [6, 9, true]);
  assert.equal(restUp(eaten, 'druid9', 'short').inventory.find(({ item }) => item === 'goodberry').qty, 9);
  assert.ok(!restUp(eaten, 'druid9', 'long').inventory.some(({ item }) => item === 'goodberry'));
});

// --- Wall of Fire, p. 172 ---------------------------------------------------------------------------
// "a ringed wall up to 20 feet in diameter ... The wall is opaque ... each creature in its area makes a
// Dexterity saving throw, taking 5d8 Fire damage on a failed save ... One side of the wall ... deals 5d8 Fire
// damage to each creature that ends its turn within 10 feet of that side or inside the wall."

test('Wall of Fire closes into a ring that burns whoever ends a turn inside, and hides them', () => {
  const { state } = take(start(['mage9 C3', 'fighter D3'], ['warrior-veteran L6'], 'mage9'), 'spell:wall-of-fire:around-L6');
  assert.equal(state.encounter.zones[0].label, 'Wall of Fire');
  const full = viewOf(state, 'warrior-veteran').hp;
  const turn = later(state, 'warrior-veteran');
  const burnt = calmly(turn, find(turn, 'end-turn'));
  assert.equal(only(burnt.events, 'damage')[0].parts[0].dice.length, 5);
  assert.ok(viewOf(burnt.state, 'warrior-veteran').hp < full);
  // Out of sight, but not out of the way of an attack that can't see it.
  assert.ok(!ids(later(state, 'mage9')).includes('spell:hold-person:warrior-veteran'));
  // Outside the ring nothing burns.
  const calm = later(state, 'fighter');
  assert.equal(only(calmly(calm, find(calm, 'end-turn')).events, 'damage').length, 0);
});

test('Wall of Fire burns the other side of the ring when its caster says so', () => {
  const before = start(['mage9 C3', 'fighter D3'], ['warrior-veteran L6'], 'mage9');
  const out = take(before, 'spell:wall-of-fire:around-L6', { wall: { center: { x: 11, y: 5 }, radius: 10, side: 'out' } }).state;
  const ends = (x, y) => {
    const turn = later(out, 'warrior-veteran', (_, get) => { get('warrior-veteran').position = { x, y }; });
    return only(calmly(turn, find(turn, 'end-turn')).events, 'damage').length;
  };
  // In the middle, in the wall itself, 10 feet outside it, and 15 feet outside it.
  assert.deepEqual([ends(11, 5), ends(12, 5), ends(14, 5), ends(15, 5)], [0, 1, 1, 0]);
});

// --- Wall of Force, p. 172 --------------------------------------------------------------------------
// "You can form it into a hemispherical dome or a globe with a radius of up to 10 feet ... Nothing can
// physically pass through the wall. It is immune to all damage and can't be dispelled by Dispel Magic."

test('Wall of Force shuts a creature in a dome that it can see through and not get out of', () => {
  const { state } = take(start(['mage9 C3', 'fighter D3'], ['druid9 L6', 'zombie L10'], 'mage9'), 'spell:wall-of-force:around-L6');
  const turn = later(state, 'druid9');
  const squares = legalOptions(turn).filter(({ kind, to }) => kind === 'move' && to).map(({ to }) => to);
  assert.ok(squares.length > 0 && squares.length < 12, squares.join());
  assert.ok(!ids(turn).some((id) => id.startsWith('spell:dispel-magic')));
  assert.ok(!ids(turn).some((id) => id.startsWith('attack:batter')));
  // It is in plain sight, and still behind Total Cover.
  assert.ok(!ids(later(state, 'mage9')).includes('spell:fire-bolt:druid9'));
});

test('a mage steps out of a dome of force with Misty Step', () => {
  const before = later(start(['mage9 C3', 'fighter D3'], ['mage9b L6'], 'mage9'), 'mage9', quietly('mage9'));
  const { state } = take(before, 'spell:wall-of-force:around-L6');
  const out = take(later(state, 'mage9b', quietly('mage9b')), 'spell:misty-step', { to: { x: 16, y: 5 } }).state;
  assert.deepEqual(at(out, 'mage9b').position, { x: 16, y: 5 });
});

// --- Wall of Stone, p. 173 --------------------------------------------------------------------------
// "If a creature would be surrounded on all sides by the wall ..., that creature can make a Dexterity saving
// throw. On a success, it can use its Reaction to move up to its Speed so that it is no longer enclosed by the
// wall. ... Each panel has AC 15 and 30 Hit Points per inch of thickness, and it has Immunity to Poison and
// Psychic damage. Reducing a panel to 0 Hit Points destroys it".

const stoned = (face) => take(withDice(start(['mage9 C3', 'fighter D3'], ['warrior-veteran L6'], 'mage9'), [20, face]), 'spell:wall-of-stone:around-L6');

test('Wall of Stone shuts in whoever fails its save, and lets out whoever makes it', () => {
  const shut = stoned(1).state;
  const inside = legalOptions(later(shut, 'warrior-veteran')).filter(({ kind, to }) => kind === 'move' && to);
  assert.ok(inside.length > 0 && inside.length < 12);
  const out = stoned(20).state;
  assert.ok(at(out, 'warrior-veteran').used.reaction);
  const { x, y } = at(out, 'warrior-veteran').position;
  assert.ok(Math.hypot(x + 0.5 - 11, y + 0.5 - 5) > 2, `${x},${y}`);
});

test('a panel of Wall of Stone breaks when its 180 Hit Points are gone, and opens the way', () => {
  const shut = later(stoned(1).state, 'warrior-veteran', (_, get) => { get('warrior-veteran').position = { x: 12, y: 5 }; });
  const id = ids(shut).find((x) => x.startsWith('attack:batter:'));
  assert.ok(id);
  const { events, state } = applyOption(withDice(shut, [20, 19]), find(shut, id));
  const [hit] = only(events, 'attack-wall');
  assert.deepEqual([hit.ac, hit.hit], [15, true]);
  const [{ dealt, left, section }] = only(events, 'wall-damage');
  assert.equal(left, 180 - dealt);
  assert.ok(at(state, 'warrior-veteran').attacks_left > 0);
  const weak = changed(shut, (copy) => { copy.encounter.zones[0].breaks.sections.find((x) => x.id === section).hp = 1; });
  const open = applyOption(withDice(weak, [20, 19]), { ...find(weak, id), action: { ...find(weak, id).action, section } }).state;
  assert.equal(open.encounter.zones[0].breaks.sections.length, shut.encounter.zones[0].breaks.sections.length - 1);
  const ways = (s) => legalOptions(later(s, 'warrior-veteran')).filter(({ kind, to }) => kind === 'move' && to).length;
  assert.ok(ways(open) > ways(shut));
});

test('a straight Wall of Stone through a creature pushes it to one side, and is no more once Concentration ends', () => {
  const before = start(['mage9 C3', 'fighter D3'], ['ogre I5'], 'mage9');
  const { state } = take(before, 'spell:wall-of-stone:straight', { wall: { from: { x: 9, y: 0 }, to: { x: 9, y: 12 } } });
  const { x } = at(state, 'ogre').position;
  assert.ok(x === 7 || x === 9, `${x}`);
  const free = letGo(state, 'mage9');
  assert.equal(calmly(free, find(free, 'end-turn')).state.encounter.zones.length, 0);
});

// --- creatures with a stat block, p. 120 and their own entries ---------------------------------------

test("a Mage's Protective Magic counters three times a day, and Misty Step is its own Bonus Action", () => {
  const state = later(start(['mage9 C3', 'fighter D3'], ['mage H3'], 'mage9'), 'mage9');
  const { state: after } = countering(withDice(state, [20, 1]), 'spell:misty-step', true);
  assert.equal(after.encounter.pending, null);
  assert.equal(Object.values(at(after, 'mage').daily_used).reduce((sum, n) => sum + n, 0), 1);
  const spent = later(after, 'mage9', (_, get) => {
    get('mage').used.reaction = false;
    for (const key of Object.keys(get('mage').daily_used)) get('mage').daily_used[key] = 3;
  });
  assert.equal(applyOption(spent, find(spent, 'spell:misty-step')).state.encounter.pending, null);
  const own = later(after, 'mage', quietly('mage'));
  assert.ok(legalOptions(own).some(({ action, cost }) => action.spell === 'misty-step' && cost === 'bonus_action'));
});

test('a spell without components can not be countered', () => {
  const state = later(start(['mage9 C3', 'fighter D3'], ['imp H3'], 'mage9'), 'imp');
  const unseen = legalOptions(state).find(({ action }) => action.spell === 'invisibility');
  if (unseen) assert.equal(applyOption(state, unseen).state.encounter.pending, null);
  assert.ok(unseen, 'the Imp has Invisibility');
});

test('Shield comes to nothing when it is countered', () => {
  const state = later(start(['mage9 C3', 'zombie D3'], ['mage9b E3'], 'mage9'), 'zombie', (_, get) => { get('mage9').used.reaction = false; });
  const asked = applyOption(withDice(state, [20, 14]), attackAt(state, 'mage9b'));
  assert.equal(asked.state.encounter.pending?.kind, 'parry');
  const shield = applyOption(asked.state, find(asked.state, 'use'));
  assert.equal(shield.state.encounter.pending?.kind, 'counterspell');
  assert.equal(shield.state.encounter.pending.combatant, 'mage9');
  const { state: after, events } = declining(applyOption(shield.state, find(shield.state, 'use')));
  const stopped = only(events, 'spell-stopped').length === 1;
  assert.equal(only(events, 'attack')[0].hit, stopped);
  assert.equal(slots(after, 'mage9b', 1), slots(state, 'mage9b', 1) - (stopped ? 0 : 1));
});
function attackAt(state, target) {
  return legalOptions(state).find((o) => o.kind === 'attack' && o.target === target);
}

test('someone levitating just above the ground pulls itself along it, at the cost of climbing', () => {
  const low = take(withDice(start(['mage9 C3', 'fighter D3'], ['zombie H3'], 'mage9'), [20, 1]), 'spell:levitate:zombie', { to: { x: 7, y: 2, altitude: 5 } }).state;
  const own = later(low, 'zombie');
  const step = legalOptions(own).filter(({ kind, to }) => kind === 'move' && to);
  assert.ok(step.length > 0);
  assert.equal(Math.min(...step.map(({ feet }) => feet)), 10);
  assert.ok(step.every(({ altitude }) => altitude === 5));
});

test('Telekinesis works on nothing larger than Huge', () => {
  const state = start(['mage9 C3', 'fighter D3'], ['adult-red-dragon K6'], 'mage9');
  assert.ok(ids(state).includes('spell:telekinesis:adult-red-dragon'));
  const huge = start(['mage9 C3', 'fighter D3'], ['ancient-red-dragon K6'], 'mage9');
  assert.ok(!ids(huge).includes('spell:telekinesis:ancient-red-dragon'));
});
