// Corrections to P20 (shared spell effects) and P21 (Barbarian, Fighter, Monk, Rogue, boons) after
// two independent reviews (25 December 2026). Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { attack, calmly, changed, content, fight, onTurnOf, optionCalled, withDice } from './arena.js';
import './casters.js';
import { hero } from './heroes.js';

const field = content.maps.get('open-field-20x12');
content.maps.set('audit-night', { ...field, id: 'audit-night', light: 'dark' });
const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const member = at;
const has = (state, id, condition) => viewOf(state, id).conditions.includes(condition);
const listed = (state) => legalOptions(state, { moves: false });
const find = (state, id) => optionCalled(state, id);
const asks = (state) => (state.encounter.pending ? state.encounter.pending.kind : state.asking.at(-1)?.moment?.kind ?? null);
const declining = (done) => {
  while (done.state.encounter.pending) {
    const { state, events } = applyOption(done.state, find(done.state, 'decline'));
    done = { state, events: [...done.events, ...events] };
  }
  return done;
};
const take = (state, id, change = {}) => {
  const option = find(state, id);
  if (!option) assert.fail(`${id} isn't an option: ${legalOptions(state).map((o) => o.id).join(', ')}`);
  return declining(calmly(state, { ...option, action: { ...option.action, ...change } }));
};
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, extra_used: undefined, first_action: undefined, features_used: [], cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** Nobody but this creature has a Reaction left, so that nobody counters its spells. */
const quietly = (who) => (copy) => { for (const c of copy.encounter.combatants) if (c.id !== who) c.used.reaction = true; };
const later = (state, who, change = () => {}) => onTurnOf(state, who, (copy, get) => {
  Object.assign(get(who), structuredClone(FRESH));
  change(copy, get);
});
const start = (left, right, who, setup) => onTurnOf(fight(left, right, setup), who);
/** A fight on this creature's turn, where nobody has Heroic Inspiration. */
const scene = (left, right, who, change = () => {}, more = {}) => onTurnOf(fight(left, right, more), who, (copy, get) => {
  for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
  change(copy, get);
});
const endTurn = (state, dice = []) => applyOption(dice.length ? withDice(state, ...dice) : state, listed(state).find((o) => o.id === 'end-turn'));

// --- spells (P20) -------------------------------------------------------------------------------------

const RING = { center: { x: 11, y: 5 }, radius: 10, side: 'out' };
/** A ring of Wall of Fire around P6's neighbourhood, hot on the outside, and the Veteran beside it. */
const besideTheFire = (x, y = 5) => {
  const state = changed(scene(['mage9 C3'], ['warrior-veteran P6'], 'mage9'), quietly('mage9'));
  const wall = take(state, 'spell:wall-of-fire:around-P6', { wall: RING }).state;
  return later(wall, 'warrior-veteran', (_, get) => { get('warrior-veteran').position = { x, y }; });
};
const walk = (state, to) => applyOption(state, legalOptions(state).find((o) => o.to === to));

test('Wall of Fire burns whoever enters the wall, not whoever comes near its hot side (p. 172)', () => {
  const near = walk(besideTheFire(17), 'O6');
  assert.deepEqual(only(near.events, 'damage'), []);
  // "each creature that ends its turn within 10 feet of that side".
  const ended = endTurn(near.state);
  assert.equal(only(ended.events, 'damage').length, 1);
  // "A creature takes the same damage when it enters the wall for the first time on a turn".
  const { wall_squares: squares } = besideTheFire(17).encounter.zones[0];
  assert.ok(squares.some(({ x, y }) => x === 12 && y === 5));
  const inside = applyOption(besideTheFire(15), { action: { type: 'move', id: 'warrior-veteran', path: [{ x: 14, y: 5 }, { x: 13, y: 5 }, { x: 12, y: 5 }] } });
  assert.equal(only(inside.events, 'damage').length, 1);
});

test('Telekinesis: whoever it holds up falls as soon as the Concentration ends (pp. 167, 179)', () => {
  const state = changed(scene(['mage9 C3'], ['zombie H3'], 'mage9'), quietly('mage9'));
  const held = take(withDice(state, [20, 1]), 'spell:telekinesis:zombie').state;
  assert.equal(at(held, 'zombie').altitude, 30);
  const { state: after, events } = take(later(held, 'mage9'), 'spell:invisibility:mage9');
  assert.deepEqual([at(after, 'zombie').altitude, has(after, 'zombie', 'restrained'), has(after, 'zombie', 'prone')], [0, false, true]);
  const [fall] = only(events, 'damage');
  assert.deepEqual([fall.cause, fall.parts[0].formula], ['Falling', '3d6']);
});

test('Haste and other spells for a willing creature are refused on an enemy (p. 139)', () => {
  const state = changed(scene(['mage9 C3', 'fighter D4'], ['zombie D3'], 'mage9'), quietly('mage9'));
  const ids = legalOptions(state).map(({ id }) => id).filter((id) => id.startsWith('spell:haste'));
  assert.deepEqual(ids.sort(), ['spell:haste:fighter', 'spell:haste:mage9']);
  const haste = (target) => ({ action: { type: 'cast', id: 'mage9', spell: 'haste', slot_level: 3, targets: [target] } });
  assert.throws(() => applyOption(state, haste('zombie')), /willing/i);
  assert.equal(applyOption(state, haste('fighter')).state.encounter.marks.some(({ on, label }) => on === 'fighter' && label === 'Haste'), true);
  for (const id of ['barkskin', 'darkvision', 'dragons-breath', 'freedom-of-movement', 'guidance', 'haste', 'heroism', 'jump', 'mage-armor', 'protection-from-energy', 'protection-from-evil-and-good', 'resistance', 'spider-climb', 'warding-bond']) {
    assert.equal(content.catalog.spells[id].mechanics.willing, true, id);
  }
});

const floating = (change) => {
  const state = changed(scene(['mage9 C3'], ['warrior-veteran C4'], 'mage9'), quietly('mage9'));
  return later(take(state, 'spell:levitate:mage9').state, 'mage9', change);
};

test('Levitate: moving oneself up or down is part of the move, foot for foot (p. 144)', () => {
  const fresh = floating((_, get) => { get('mage9').altitude = 20; });
  const down = take(fresh, 'spell:lift:levitate:down:mage9');
  assert.deepEqual([at(down.state, 'mage9').altitude, at(down.state, 'mage9').moved], [0, 20]);
  // 10 of its 30 feet are left, so it can't go 20 feet up.
  const tired = floating((_, get) => { Object.assign(get('mage9'), { altitude: 0, moved: 20 }); });
  const lift = (altitude) => ({ action: { type: 'lift', id: 'mage9', spell: 'levitate', target: 'mage9', to: { x: 2, y: 2, altitude } } });
  assert.match(whyNot(tired, lift(20)).join(' '), /20 feet of movement/);
  assert.deepEqual(whyNot(tired, lift(10)), []);
  assert.equal(find(tired, 'spell:lift:levitate:up:mage9').action.to.altitude, 10);
});

test('Levitate: at Speed 0 nobody moves themselves up or down (pp. 144, 182)', () => {
  const held = floating((copy, get) => {
    get('mage9').altitude = 0;
    copy.encounter.effects.push({ id: 'grip', target: 'mage9', condition: 'grappled', source: 'warrior-veteran', label: 'Grapple', concentration: false, ends: null, ends_on: [], escape_dc: 13, repeat_save: null, range: 5 });
    copy.characters.mage9.state.conditions = ['grappled'];
  });
  assert.equal(find(held, 'spell:lift:levitate:up:mage9'), undefined);
  assert.match(whyNot(held, { action: { type: 'lift', id: 'mage9', spell: 'levitate', target: 'mage9', to: { x: 2, y: 2, altitude: 10 } } }).join(' '), /Speed/);
});

test('whoever is brought back from the dead has 1 Exhaustion level fewer and no Attunement (p. 180)', () => {
  const sides = [
    { name: 'left', members: [{ use: 'priest9', at: 'C3', carry: { diamond: 1 } }, { use: 'fighter', at: 'D3' }] },
    { name: 'right', members: [{ use: 'zombie', at: 'J3' }] },
  ];
  const dead = (levels) => later(fight([], [], { sides }), 'priest9', (copy, get) => {
    copy.encounter.round = 3;
    Object.assign(copy.characters.fighter.state, { dead: true, exhaustion: levels });
    copy.characters.fighter.state.hp.current = 0;
    copy.characters.fighter.state.inventory.push({ id: 'cloak', item: 'cloak-of-protection', qty: 1, equipped: true, attuned: true, charges_spent: 0 });
    get('fighter').died = 2;
  });
  const revived = (levels) => take(dead(levels), 'spell:revivify:fighter').state.characters.fighter.state;
  assert.deepEqual([revived(2).exhaustion, revived(0).exhaustion], [1, 0]);
  assert.equal(revived(2).inventory.some(({ attuned }) => attuned), false);
});

// --- martial classes and boons (P21) ------------------------------------------------------------------

test('Brutal Strike is refused with Disadvantage, also when Reckless Attack cancels it out (p. 29)', () => {
  const who = hero('barbarian', 9, { wanted: ['greataxe'] });
  const raging = (conditions) => scene([`${who} C3`], ['ogre D3'], who, (copy) => {
    Object.assign(copy.characters[who].state, { active: ['barbarian:rage', 'barbarian:reckless-attack'], conditions });
  });
  const brutal = (state) => {
    const option = structuredClone(attack(state, 'Greataxe', 'ogre'));
    option.action.brutal = ['hamstring'];
    return whyNot(state, option);
  };
  assert.deepEqual(brutal(raging([])), []);
  assert.match(brutal(raging(['poisoned'])).join(' '), /Disadvantage/);
});

test('Merge with Shadows ends with any later action, Bonus Action or Reaction (p. 88)', () => {
  const who = hero('fighter', 19, { wanted: ['greatsword', 'boon-of-the-night-spirit'], name: 'night-fighter' });
  const state = scene([`${who} C3`], ['ogre M3'], who, (copy) => { copy.characters[who].state.hp.current = 50; }, { map: 'audit-night' });
  const use = (from, id) => applyOption(from, listed(from).find(({ action }) => action.feature?.endsWith(id))).state;
  const merged = use(state, ':merge-with-shadows');
  assert.equal(has(merged, who, 'invisible'), true);
  assert.equal(has(use(later(merged, who), ':second-wind'), who, 'invisible'), false);
});

test('Retaliation answers damage that Temporary Hit Points take, but not none at all (pp. 18, 30)', () => {
  const who = hero('barbarian', 10, { wanted: ['greataxe'] });
  const hit = (change) => {
    const state = scene([`${who} C3`], ['goblin-warrior D3'], 'goblin-warrior', change);
    return applyOption(withDice(state, [20, 19]), attack(state, 'Scimitar', who)).state;
  };
  const shielded = hit((copy) => { copy.characters[who].state.hp.temp = 20; });
  assert.ok(viewOf(shielded, who).temp_hp < 20);
  assert.equal(asks(shielded), 'hurt');
  const state = scene([`${who} C3`], ['goblin-warrior D3'], 'goblin-warrior', (copy) => { copy.characters[who].state.hp.temp = 20; });
  assert.notEqual(asks(applyOption(withDice(state, [20, 2]), attack(state, 'Scimitar', who)).state), 'hurt');
});

/** A Wall of Force from the top of the map between columns E and F. */
const FORCE = { action: { type: 'cast', id: 'mage9', spell: 'wall-of-force', slot_level: 5, wall: { from: { x: 5, y: 0 }, to: { x: 5, y: 8 } } } };

/** A Monk whose Deflect Attacks has taken a Light Crossbow's damage to 0. */
const deflected = (state, who) => {
  const hit = applyOption(withDice(state, [20, 19], [8, 1]), attack(state, 'Light Crossbow', who)).state;
  assert.equal(asks(hit), 'deflect_attacks');
  return applyOption(withDice(hit, [10, 10]), legalOptions(hit).find(({ id }) => id !== 'decline')).state;
};

test('Deflect Attacks sends no missile at a creature behind Total Cover, such as a Wall of Force (p. 51)', () => {
  const who = hero('monk', 10);
  const state = scene([`${who} C3`, 'mage9 C5'], ['goblin-warrior H3', 'bandit C9'], 'mage9');
  const targets = (from) => legalOptions(deflected(onTurnOf(from, 'bandit'), who)).map(({ id }) => id);
  assert.ok(targets(state).includes('redirect:goblin-warrior'));
  const walled = targets(applyOption(state, FORCE).state);
  assert.ok(!walled.includes('redirect:goblin-warrior'));
  assert.ok(walled.includes('redirect:bandit'));
});

test('Intimidating Presence is an Emanation, which Total Cover keeps out (pp. 30, 177)', () => {
  const who = hero('barbarian', 14, { wanted: ['greataxe'] });
  const state = scene([`${who} D3`, 'mage9 C5'], ['ogre G3', 'zombie D6'], 'mage9');
  const option = (from) => listed(onTurnOf(from, who)).find(({ action }) => action.feature?.endsWith(':intimidating-presence'));
  assert.deepEqual(option(state).action.targets, ['ogre', 'zombie']);
  const walled = applyOption(state, FORCE).state;
  assert.deepEqual(option(walled).action.targets, ['zombie']);
  const both = structuredClone(option(walled));
  both.action.targets = ['ogre', 'zombie'];
  assert.match(whyNot(onTurnOf(walled, who), both).join(' '), /Total Cover/);
});

/** A dying hero's turn begins, after the ogre's. `d20`: the Death Saving Throw's die. */
const dying = (who, d20, { left = [], change = () => {} } = {}) => {
  const state = scene([...left, `${who} C3`], ['ogre M3'], 'ogre', (copy) => {
    copy.characters[who].state.hp.current = 0;
    copy.characters[who].state.conditions = ['unconscious'];
    copy.encounter.order = ['ogre', who, ...copy.encounter.order.filter((id) => ![who, 'ogre'].includes(id))];
    copy.encounter.turn = 0;
    change(copy);
  });
  return endTurn(withDice(state, ...[d20].flat().map((face) => [20, face])));
};
const saves = (state, who) => state.characters[who].state.death_saves;
const say = (state, yes) => applyOption(state, legalOptions(state).find(({ id }) => (id === 'decline') !== yes));

test('Disciplined Survivor is for Death Saving Throws too: its bonus, and a reroll for 1 Focus Point (p. 52)', () => {
  const who = hero('monk', 14);
  const passed = dying(who, 5);
  assert.deepEqual(saves(passed.state, who), { successes: 1, failures: 0 });
  const [roll] = only(passed.events, 'death-save');
  assert.deepEqual([roll.d20, roll.total, roll.mods, roll.success], [5, 10, [{ source: 'Disciplined Survivor', value: 5 }], true]);
  const failed = dying(who, [4, 12]);
  assert.equal(asks(failed.state), 'disciplined_survivor');
  assert.deepEqual(saves(say(failed.state, false).state, who), { successes: 0, failures: 1 });
  const again = say(failed.state, true);
  assert.deepEqual(saves(again.state, who), { successes: 1, failures: 0 });
  const [second] = only(again.events, 'death-save');
  assert.deepEqual([second.dice, second.d20], [[4, 12], 12]);
  assert.equal(only(again.events, 'unexplained-dice').length, 0);
  const spent = only(again.events, 'resource').find(({ resource }) => resource.endsWith('focus-points'));
  assert.equal(spent.to - spent.from, 1);
});

test('Stroke of Luck turns a failed Death Saving Throw into a 20, even a natural 1 (pp. 18, 63)', () => {
  const who = hero('rogue', 20);
  for (const d20 of [5, 1]) {
    const failed = dying(who, d20).state;
    assert.equal(asks(failed), 'stroke_of_luck');
    const { hp, conditions } = say(failed, true).state.characters[who].state;
    assert.deepEqual([hp.current, conditions.includes('unconscious')], [1, false]);
    assert.equal(saves(say(failed, false).state, who).failures, d20 === 1 ? 2 : 1);
  }
});

test('Improve Fate can save a Death Saving Throw within 60 feet, but not a natural 1 (pp. 18, 88)', () => {
  const lucky = hero('fighter', 19, { wanted: ['greatsword', 'boon-of-fate'], name: 'fate-fighter' });
  const who = hero('fighter', 1);
  const failed = dying(who, 6, { left: [`${lucky} D3`] }).state;
  assert.equal(asks(failed), 'roll_reaction');
  assert.deepEqual(saves(applyOption(withDice(failed, [4, 2], [4, 2]), legalOptions(failed).find(({ id }) => id !== 'decline')).state, who), { successes: 1, failures: 0 });
  assert.deepEqual(saves(dying(who, 1, { left: [`${lucky} D3`] }).state, who), { successes: 0, failures: 2 });
});

test('Overcome Defenses gets past Resistance with a redirected missile too (p. 88)', () => {
  const who = hero('monk', 19, { wanted: ['boon-of-irresistible-offense'], name: 'irresistible-monk' });
  const other = hero('barbarian', 1);
  const lost = (monk) => {
    const state = scene([`${monk} C3`], [`${other} D3`, 'bandit C9'], 'bandit', (copy) => { copy.characters[other].state.active = ['barbarian:rage']; });
    const turned = deflected(state, monk);
    const { events } = applyOption(withDice(turned, [20, 1]), legalOptions(turned).find(({ id }) => id === `redirect:${other}`));
    const [{ total }, { from, to }] = [only(events, 'damage')[0], only(events, 'hp')[0]];
    return [from - to, total];
  };
  const [all, total] = lost(who);
  assert.equal(all, total);
  const [half, whole] = lost(hero('monk', 10));
  assert.equal(half, Math.floor(whole / 2));
});

test('a spell attack roll is an attack roll for Peerless Aim, Stroke of Luck, Overwhelming Strike and Studied Attacks (pp. 48, 63, 88, 177)', () => {
  const who = hero('fighter', 19, { wanted: ['greatsword', 'boon-of-combat-prowess'], name: 'aiming-fighter' });
  const state = scene([`${who} C3`], ['ogre M3'], who);
  const line = { source: 'Magic Initiate', ability: 'int', modifier: 3, attack_bonus: 9, save_dc: 17, list: 'wizard' };
  const caster = { ...viewOf(state, who), peerless_aim: false, stroke_of_luck: false, overwhelming_strike: null, spellcasting: [line] };
  const target = { ...viewOf(state, 'ogre'), armor_class: 25, defenses: { resistances: ['piercing'], vulnerabilities: [], immunities: [] } };
  const cast = (spell, more, d20, damage = 5, options = {}) => {
    const asked = [];
    const rng = { int: (_min, max) => (max === 20 ? d20 : damage) };
    const { targets } = engine.castSpell({ ...caster, ...more }, content.catalog.spells[spell], [target], { rng, decide: ({ kind }) => { asked.push(kind); return true; }, ...options });
    return { asked, targets, dealt: targets.map(({ instances }) => instances.reduce((sum, { amount }) => sum + amount, 0)) };
  };
  assert.equal(cast('fire-bolt', {}, 2).targets[0].attack.hit, false);
  for (const [kind, more] of [['peerless_aim', { peerless_aim: true }], ['stroke_of_luck', { stroke_of_luck: true }]]) {
    const { asked, targets } = cast('fire-bolt', more, 2);
    assert.deepEqual([asked, targets[0].attack.hit], [[kind], true]);
    // One use is one ray's.
    assert.equal(cast('scorching-ray', more, 2).targets.filter(({ attack: { hit } }) => hit).length, 1);
  }
  // 8d10 of 5 each, and the 20 of its ability score.
  assert.deepEqual([cast('fire-bolt', {}, 20).dealt, cast('fire-bolt', { overwhelming_strike: 20 }, 20).dealt], [[40], [60]]);
  const overcoming = { rules: [...caster.rules, 'overcome_defenses'] };
  assert.deepEqual([cast('ice-knife', {}, 19, 10).targets[0].outcome.dealt, cast('ice-knife', overcoming, 19, 10).targets[0].outcome.dealt], [5, 10]);
  const missed = [];
  cast('scorching-ray', {}, 2, 5, { missed: (index) => missed.push(index) });
  assert.deepEqual(missed, [0, 0, 0]);
});

test('in a fight, a spell attack spends Peerless Aim, and a miss gives Studied Attacks its Advantage (pp. 48, 88)', () => {
  const who = hero('fighter', 19, { wanted: ['greatsword', 'boon-of-combat-prowess', 'magic-initiate', 'wizard', 'fire-bolt'], name: 'aiming-caster' });
  const state = scene([`${who} C3`], ['ogre H3'], who);
  const bolt = listed(state).find(({ id }) => id === 'spell:fire-bolt:ogre');
  assert.ok(bolt, 'it knows Fire Bolt');
  const asked = applyOption(withDice(state, [20, 2]), bolt).state;
  assert.equal(asks(asked), 'peerless_aim');
  const hit = say(asked, true);
  assert.equal(only(hit.events, 'attack')[0].hit, true);
  assert.equal(at(hit.state, who).aimed, true);
  const missed = say(asked, false).state;
  const again = applyOption(changed(missed, (copy) => { Object.assign(copy.encounter.combatants.find(({ id }) => id === who), structuredClone(FRESH)); }), bolt);
  const [roll] = only(declining(again).events, 'attack');
  assert.equal(roll.mode, 'advantage');
});

const armed = (level, ...items) => {
  const who = hero('monk', level);
  return [who, scene([`${who} C3`], ['ogre D3', 'goblin-warrior M3'], who, (copy) => {
    copy.characters[who].state.inventory.push(...items.map((item) => ({ id: `${item}-1`, item, qty: 20 })));
  })];
};
const fist = (state, who) => {
  const { ability, damage_parts: [{ dice }] } = viewOf(state, who).attacks.find(({ name }) => name === 'Unarmed Strike');
  return [ability, dice];
};

test('a Monk has no Martial Arts while it holds a weapon that isn’t a Monk weapon (p. 50)', () => {
  const [who, state] = armed(5, 'shortbow', 'arrows');
  assert.deepEqual(fist(state, who), ['dex', '1d8']);
  const shot = applyOption(withDice(state, [20, 15]), attack(state, 'Shortbow', 'goblin-warrior')).state;
  assert.deepEqual(shot.hands[who].held, ['Shortbow']);
  assert.deepEqual(fist(shot, who), ['str', null]);
  // The DC of its Grapple goes by Strength as well.
  const { modifiers, proficiency_bonus: bonus } = viewOf(shot, who);
  const grapple = applyOption(shot, listed(shot).find(({ action }) => action.option === 'grapple'));
  assert.equal(only(grapple.events, 'save')[0].dc, 8 + modifiers.str + bonus);
});

test('a Monk puts another weapon away before an Unarmed Strike of its Attack action (pp. 50, 177)', () => {
  const [who, state] = armed(5, 'shortbow', 'arrows');
  const shot = applyOption(withDice(state, [20, 15]), attack(state, 'Shortbow', 'goblin-warrior')).state;
  const { state: after, events } = declining(applyOption(withDice(shot, [20, 15], [8, 6]), attack(shot, 'Unarmed Strike', 'ogre')));
  assert.deepEqual(after.hands[who].held, []);
  assert.equal(only(events, 'damage')[0].parts[0].formula.startsWith('1d8'), true);
  assert.deepEqual(fist(after, who), ['dex', '1d8']);
});

test('Blink Steps follows a Magic action that is a feature, not a Bonus Action one (p. 88)', () => {
  const cleric = hero('cleric', 19, { wanted: ['boon-of-dimensional-travel'], name: 'blinking-cleric' });
  const state = scene([`${cleric} C3`], ['ogre H3'], cleric);
  const spark = listed(state).find(({ action, target }) => action.feature?.endsWith(':divine-spark') && target === 'ogre');
  assert.equal(asks(applyOption(state, spark).state), 'blink');
  const fighter = hero('fighter', 19, { wanted: ['greatsword', 'boon-of-dimensional-travel'], name: 'blinking-fighter' });
  const hurt = scene([`${fighter} C3`], ['ogre H3'], fighter, (copy) => { copy.characters[fighter].state.hp.current = 50; });
  const wind = listed(hurt).find(({ action }) => action.feature?.endsWith(':second-wind'));
  assert.notEqual(asks(applyOption(hurt, wind).state), 'blink');
});

test("Blink Steps follows a Magic action that uses an ongoing spell: Dispel Evil and Good's (pp. 88, 124)", () => {
  const cleric = hero('cleric', 19, { wanted: ['boon-of-dimensional-travel', 'dispel-evil-and-good'], name: 'sending-cleric' });
  const state = scene([`${cleric} C3`], ['zombie C4', 'ogre H3'], cleric);
  const warded = take(state, 'spell:dispel-evil-and-good').state;
  const sent = find(later(warded, cleric), 'spell:dispel-evil-and-good:dismissal:zombie');
  const done = applyOption(later(warded, cleric), sent);
  assert.equal(asks(done.state), 'blink');
});

test('Fast Hands: a magic item or a brew that takes an action, as a Bonus Action (p. 64)', () => {
  const carrying = (level) => {
    const who = hero('rogue', level, { wanted: ['shortsword'] });
    return [who, scene([`${who} C3`], ['goblin-warrior F3'], who, (copy) => {
      copy.characters[who].state.inventory.push({ id: 'dust', item: 'sleep-dust', qty: 1 }, { id: 'beads', item: 'necklace-of-fireballs', qty: 1, equipped: true, attuned: true, charges_spent: 0 });
    })];
  };
  const [who, state] = carrying(3);
  for (const item of ['dust', 'beads']) {
    const kind = item === 'dust' ? 'sleep-dust' : item;
    const ways = listed(state).filter(({ action }) => action.item === kind);
    assert.deepEqual([...new Set(ways.map(({ cost }) => cost))].sort(), ['action', 'bonus_action'], item);
    const { used } = at(declining(applyOption(state, ways.find(({ cost }) => cost === 'bonus_action'))).state, who);
    assert.deepEqual([used.action, used.bonus_action], [false, true], item);
  }
  // Before level 3 there is only the action.
  const [novice, early] = carrying(2);
  assert.ok(listed(early).filter(({ action }) => ['sleep-dust', 'beads'].includes(action.item)).every(({ cost }) => cost === 'action'));
  const quick = { action: { ...listed(early).find(({ action }) => action.item === 'beads').action, bonus_action: true } };
  assert.match(whyNot(early, quick).join(' '), /Fast Hands/);
  assert.equal(novice, 'rogue-2');
});
