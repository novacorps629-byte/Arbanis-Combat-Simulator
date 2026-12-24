// The features of the Barbarian, Fighter, Monk and Rogue, and of their SRD subclasses, that P21
// added (SRD 5.2.1 pages 28 to 30, 47 to 52 and 62 to 64), used through the options of a fight. The
// proofs of what worked before are in coverage-features.rules.js. Each feature is also tested where
// it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, createFight, legalOptions, RefusedOption, viewOf, whyNot } from '../../src/rules/fight.js';
import { createGrid } from '../../src/core/grid.js';
import { coverFrom } from '../../src/core/sight.js';
import { attack, changed, content, fight, onTurnOf, withDice } from './arena.js';
import './casters.js';
import { hero } from './heroes.js';

const field = content.maps.get('open-field-20x12');
content.maps.set('test-night', { ...field, id: 'test-night', light: 'dark' });
content.maps.set('test-wall', { ...field, id: 'test-wall', walls: [{ from: [1, 7], to: [8, 7], blocks: ['move', 'sight'] }] });

const only = (events, type) => events.filter((event) => event.type === type);
const has = (state, id, condition) => viewOf(state, id).conditions.includes(condition);
const hp = (state, id) => viewOf(state, id).hp;
const member = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const listed = (state, how = { moves: false }) => legalOptions(state, how);
const labels = (state) => listed(state).map((o) => o.label).join(', ');
const named = (state, label) => listed(state).find((o) => o.label === label || o.id === label);
const usesOf = (state, id) => {
  const { build, state: now } = state.characters[id];
  const { play } = engine.computePlaySheet(build, now, content.catalog);
  return Object.fromEntries(play.uses.map(({ key, max, spent }) => [key.split(':').at(-1), max - spent]));
};
const sheetOf = (state, id) => engine.computePlaySheet(state.characters[id].build, state.characters[id].state, content.catalog);

/** A fight on this creature's turn, where nobody has Heroic Inspiration. */
const scene = (left, right, who, change = () => {}, more = {}) =>
  onTurnOf(fight(left, right, more), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, get);
  });
/** The same fight on someone's next turn, with everything ready again. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    const me = get(who);
    Object.assign(me, { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, light_attacks: [], nick_used: false, granted_attacks: null, features_used: [], hits: [] });
    for (const key of ['attacked', 'steady', 'monk_hits', 'fleet', 'aimed']) delete me[key];
    for (const x of copy.encounter.combatants) x.riders_used = [];
    change(copy, get);
  });
/** Takes an option by its label or id. Every die has to be told in the log. */
const take = (state, label, dice = [], change = {}) => {
  const found = named(state, label);
  assert.ok(found, `${label} is an option. There are: ${labels(state)}`);
  const option = structuredClone(found);
  Object.assign(option.action, change);
  const done = applyOption(dice.length ? withDice(state, ...dice) : state, option);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], label);
  return done;
};
const strike = (state, name, target, dice = [], change = {}, granted = false) => {
  const option = structuredClone(granted ? listed(state).find((o) => o.action.granted && o.action.attack === name && o.target === target) : attack(state, name, target));
  Object.assign(option.action, change);
  const done = applyOption(dice.length ? withDice(state, ...dice) : state, option);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], name);
  return done;
};
/** A character's play state after getting a condition. */
const suffers = (state, id, condition) =>
  engine.applyAction(state.characters[id].build, state.characters[id].state, content.catalog, { type: 'add_condition', condition }).state;
/** What an attack is refused for, with these changes. */
const refused = (state, name, target, change) => whyNot(state, { action: { ...attack(state, name, target).action, ...change } });
const answer = (state, yes, dice = []) => {
  const option = legalOptions(state).find(({ id }) => (id === 'decline') !== yes);
  return applyOption(dice.length ? withDice(state, ...dice) : state, option);
};
const endTurn = (state, dice = []) => applyOption(dice.length ? withDice(state, ...dice) : state, legalOptions(state, { moves: false }).find((o) => o.id === 'end-turn'));
const asks = (state) => (state.encounter.pending ? state.encounter.pending.kind : state.asking.at(-1)?.moment?.kind ?? null);
const rolled = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula ?? ''} ${type}`.trim()));
const attackOf = (events) => { const [first] = only(events, 'attack'); return first && { ...first, mode: first.mode ?? 'normal' }; };
const learns = (copy, id, more) => Object.assign(copy.characters[id].state, more);
const barbarian = (level, wanted = []) => hero('barbarian', level, { wanted: ['greataxe', ...wanted] });
const raging = (id) => (copy) => { copy.characters[id].state.active = ['barbarian:rage']; };
const reckless = (id) => (copy) => { copy.characters[id].state.active = ['barbarian:rage', 'barbarian:reckless-attack']; };

// --- Barbarian (pages 28 to 30) ---------------------------------------------------------------------

test('Rage: a Bonus Action and a use, for Resistance and damage. An attack on an enemy or a Bonus Action extends it', () => {
  const me = barbarian(1);
  const start = scene([`${me} C3`], ['ogre D3', 'ogre M9'], me);
  const { state } = take(start, 'Rage');
  assert.equal(usesOf(state, me).rage, usesOf(start, me).rage - 1);
  assert.ok(member(state, me).used.bonus_action);
  assert.deepEqual(['bludgeoning', 'piercing', 'slashing'].filter((t) => !viewOf(state, me).defenses.resistances.includes(t)), []);
  // The turn it starts it lasts to the end of the next turn, also when nothing extends it.
  const around = (s) => later(endTurn(s).state, me);
  const next = around(state);
  assert.deepEqual(next.characters[me].state.active, ['barbarian:rage']);
  assert.deepEqual(endTurn(next).state.characters[me].state.active, [], 'nothing extended it');
  assert.deepEqual(endTurn(take(next, 'Extend Rage').state).state.characters[me].state.active, ['barbarian:rage']);
  const swung = strike(next, 'Greataxe', 'ogre-1', [[20, 2]]).state;
  assert.deepEqual(endTurn(swung).state.characters[me].state.active, ['barbarian:rage'], 'a miss is an attack roll too');
  assert.equal(named(start, 'Extend Rage'), undefined, 'not without a Rage');
  assert.equal(named(next, 'Rage'), undefined, 'not twice');
});

test('Rage: not in Heavy armor, and a Bonus Action for something else does not extend it', () => {
  const me = barbarian(1);
  const heavy = scene([`${me} C3`], ['ogre M9'], me, (copy) => {
    const { inventory } = copy.characters[me].state;
    inventory.push({ ...inventory[0], id: 'mail', item: 'chain-mail', qty: 1, equipped: true });
  });
  assert.equal(named(heavy, 'Rage'), undefined);
  const drinks = scene([`${me} C3`], ['ogre M9'], me, (copy) => {
    raging(me)(copy);
    const { inventory } = copy.characters[me].state;
    inventory.push({ ...inventory[0], id: 'p', item: 'potion-of-healing', qty: 1, equipped: false });
    copy.characters[me].state.hp.current = 3;
  });
  const potion = listed(drinks).find((o) => /^Drink a/.test(o.label));
  assert.deepEqual(endTurn(applyOption(drinks, potion).state).state.characters[me].state.active, []);
});

test('Reckless Attack: chosen at the first attack roll, Advantage with Strength, and Advantage for everyone against it', () => {
  const me = barbarian(5);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const { state } = take(start, 'Reckless Attack');
  assert.ok(!member(state, me).used.bonus_action && !member(state, me).used.action, 'it costs nothing');
  assert.equal(attackOf(strike(state, 'Greataxe', 'ogre').events).mode, 'advantage');
  assert.equal(attackOf(applyOption(onTurnOf(state, 'ogre'), attack(onTurnOf(state, 'ogre'), 'Greatclub', me)).events).mode, 'advantage');
  const once = strike(start, 'Greataxe', 'ogre', [[20, 2]]).state;
  assert.equal(named(once, 'Reckless Attack'), undefined, 'the first roll has been made');
});

test('Primal Knowledge: while raging, Acrobatics and four more are Strength checks, with Advantage', () => {
  const me = barbarian(3);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const check = (state, skill) => engine.applyEncounterAction(state.encounter, { type: 'check', id: me, skill, dc: 15 }, {
    catalog: content.catalog, characters: state.characters, rng: { int: () => 10 },
  }).result;
  const calm = check(start, 'stealth');
  const raged = check(onTurnOf(start, me, raging(me)), 'stealth');
  assert.equal(calm.ability, 'dex');
  assert.equal(raged.ability, 'str');
  assert.ok(raged.reasons.length, 'a Rage gives Strength checks Advantage');
  assert.equal(check(onTurnOf(start, me, raging(me)), 'arcana').ability, 'int', 'not every skill');
});

test('Instinctive Pounce: up to half its Speed with the Bonus Action of its Rage, and it provokes', () => {
  const me = barbarian(7);
  const start = scene([`${me} C3`], ['ogre D3', 'ogre M9'], me);
  const { state } = take(start, 'Rage');
  assert.equal(asks(state), 'free_move');
  const ways = legalOptions(state).filter(({ to }) => to);
  assert.equal(Math.max(...ways.map(({ feet }) => feet)), 20, 'half of 40 feet');
  const away = ways.find(({ provokes }) => provokes);
  const left = applyOption(state, away).state;
  assert.equal(asks(left), 'leaves_reach', 'the Ogre may strike');
  const free = applyOption(state, ways.find(({ provokes }) => !provokes)).state;
  assert.equal(member(free, me).moved, 0, 'its own movement is still there');
  assert.equal(asks(free), null, 'one move');
  assert.equal(asks(take(scene([`${barbarian(6)} C3`], ['ogre M9'], barbarian(6)), 'Rage').state), null, 'not before level 7');
});

test('Brutal Strike: no Advantage on one attack of a Reckless turn, for 1d10 more and an effect', () => {
  const me = barbarian(9);
  const start = scene([`${me} C3`], ['ogre D3'], me, reckless(me));
  assert.deepEqual(attack(start, 'Greataxe', 'ogre').choose, { brutal: ['forceful', 'hamstring'], brutalCount: 1 });
  const hit = strike(start, 'Greataxe', 'ogre', [[20, 15]], { brutal: ['hamstring'] });
  assert.equal(attackOf(hit.events).mode, 'normal');
  assert.ok(rolled(hit.events).includes('1d10 slashing'), 'of the weapon’s own type');
  assert.ok(hit.state.encounter.marks.some(({ kind, on }) => kind === 'hamstrung' && on === 'ogre'));
  assert.match(refused(hit.state, 'Greataxe', 'ogre', { brutal: ['hamstring'] }).join(), /already used Brutal Strike/, 'one attack a turn');
  assert.ok(refused(scene([`${me} C3`], ['ogre D3'], me, raging(me)), 'Greataxe', 'ogre', { brutal: ['hamstring'] }).length, 'only with Reckless Attack');
  assert.ok(refused(start, 'Greataxe', 'ogre', { brutal: ['forceful', 'hamstring'] }).length, 'one effect before level 17');
  const poisoned = scene([`${me} C3`], ['ogre D3'], me, (copy) => { reckless(me)(copy); learns(copy, me, { conditions: ['poisoned', 'frightened'] }); });
  assert.equal(attackOf(strike(poisoned, 'Greataxe', 'ogre', [[20, 15]]).events).mode, 'normal');
});

test('Forceful Blow: 15 feet straight away, and then up to half its Speed straight after it', () => {
  const me = barbarian(9);
  const start = scene([`${me} C3`], ['berserker D3'], me, reckless(me));
  const { state } = strike(start, 'Greataxe', 'berserker', [[20, 15]], { brutal: ['forceful'] });
  assert.deepEqual(member(state, 'berserker').position, { x: 6, y: 2 });
  assert.equal(asks(state), 'free_move');
  const ways = legalOptions(state).filter(({ to }) => to).map(({ to }) => to);
  assert.deepEqual(ways.sort(), ['D3', 'E3', 'F3'], 'only on the line to its target');
});

test('Improved Brutal Strike: Staggering and Sundering Blow at 13, 2d10 and two different effects at 17', () => {
  const at = (level) => scene([`${barbarian(level)} C3`, 'guard C2'], ['ogre D3'], barbarian(level), reckless(barbarian(level)));
  const two = strike(at(17), 'Greataxe', 'ogre', [[20, 15]], { brutal: ['staggering', 'sundering'] });
  assert.ok(rolled(two.events).includes('2d10 slashing'));
  assert.deepEqual(['staggered', 'sundered'].filter((kind) => !two.state.encounter.marks.some((m) => m.kind === kind)), []);
  assert.ok(refused(at(17), 'Greataxe', 'ogre', { brutal: ['sundering', 'sundering'] }).length, 'two different ones');
  assert.ok(refused(at(13), 'Greataxe', 'ogre', { brutal: ['staggering', 'sundering'] }).length, 'one at level 13');
  assert.ok(refused(at(9), 'Greataxe', 'ogre', { brutal: ['staggering'] }).length, 'not at level 9');
  const helped = onTurnOf(two.state, 'guard');
  const bonus = attackOf(strike(helped, 'Spear', 'ogre').events);
  assert.equal(bonus.mods.reduce((sum, { value }) => sum + value, 0) + bonus.d20, bonus.total);
  assert.ok(bonus.total - bonus.d20 >= 8, '+5 for someone else');
});

test('Relentless Rage: DC 10 and 5 more each time, for twice the Barbarian level', () => {
  const me = barbarian(11);
  const start = scene([`${me} C3`], ['ogre D3'], 'ogre', (copy) => { raging(me)(copy); copy.characters[me].state.hp.current = 2; });
  const { state } = strike(start, 'Greatclub', me, [[20, 19]]);
  assert.equal(asks(state), 'relentless_rage');
  const kept = answer(state, true, [[20, 19]]).state;
  assert.equal(hp(kept, me), 22);
  const again = scene([`${me} C3`], ['ogre D3'], 'ogre', (copy) => { raging(me)(copy); Object.assign(copy.characters[me].state, { hp: { ...copy.characters[me].state.hp, current: 2 }, uses_spent: { 'barbarian:relentless-rage': 1 } }); });
  assert.match(strike(again, 'Greatclub', me, [[20, 19]]).state.encounter.pending.question, /DC 15/);
  const calm = scene([`${me} C3`], ['ogre D3'], 'ogre', (copy) => { copy.characters[me].state.hp.current = 2; });
  assert.equal(asks(strike(calm, 'Greatclub', me, [[20, 19]]).state), null, 'only while raging');
});

test('Persistent Rage: every use back when Initiative is rolled, once per Long Rest, and no need to extend it', () => {
  const me = barbarian(15);
  const setup = { id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: me, at: 'C3' }] }, { name: 'right', members: [{ use: 'ogre', at: 'M9' }] }] };
  const fresh = createFight(setup, content, 1);
  assert.equal(asks(fresh), null, 'nothing is expended');
  const tired = structuredClone(fresh.characters[me].state);
  tired.uses_spent = { 'barbarian:rage': 4 };
  const start = createFight(setup, content, 1, {}, { [me]: tired });
  assert.equal(asks(start), 'initiative');
  const back = applyOption(start, legalOptions(start)[0]).state;
  assert.deepEqual([usesOf(back, me).rage, usesOf(back, me)['persistent-rage']], [5, 0]);
  const spent = createFight(setup, content, 1, {}, { [me]: { ...back.characters[me].state, uses_spent: { 'barbarian:rage': 4, 'barbarian:persistent-rage': 1 } } });
  assert.equal(asks(spent), null, 'not again before a Long Rest');
  const quiet = scene([`${me} C3`], ['ogre M9'], me, raging(me));
  assert.deepEqual(endTurn(quiet).state.characters[me].state.active, ['barbarian:rage']);
  const still = (condition) => suffers(quiet, me, condition).active.includes('barbarian:rage');
  assert.deepEqual([still('stunned'), still('unconscious')], [true, false], 'only Unconscious ends it');
});

test('Indomitable Might: a Strength check or save is never less than the Strength score', () => {
  const me = barbarian(18);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const { str } = sheetOf(start, me).scores;
  const save = (dc) => engine.rollSavingThrow(viewOf(start, me), 'str', dc, { rng: { int: () => 2 } });
  assert.equal(save(str).total, str);
  assert.ok(save(str).success);
  assert.ok(!save(str + 1).success);
  assert.ok(!engine.rollSavingThrow(viewOf(start, me), 'dex', str, { rng: { int: () => 2 } }).success, 'Strength alone');
});

// --- Path of the Berserker (page 30) ----------------------------------------------------------------

test('Frenzy: d6s for the Rage Damage bonus on the first hit of a Reckless, raging turn. A miss does not use it up', () => {
  const me = barbarian(5);
  const start = scene([`${me} C3`], ['ogre D3'], me, reckless(me));
  const missed = strike(start, 'Greataxe', 'ogre', [[20, 2], [20, 2]]);
  const hit = strike(missed.state, 'Greataxe', 'ogre', [[20, 15], [20, 2]]);
  assert.ok(rolled(hit.events).includes('2d6 slashing'));
  const more = later(start, me);
  const first = strike(more, 'Greataxe', 'ogre', [[20, 15], [20, 2]]).state;
  assert.ok(!rolled(strike(first, 'Greataxe', 'ogre', [[20, 15], [20, 2]]).events).includes('2d6 slashing'), 'once a turn');
  assert.ok(!rolled(strike(scene([`${me} C3`], ['ogre D3'], me, raging(me)), 'Greataxe', 'ogre', [[20, 15]]).events).includes('2d6 slashing'), 'only when Reckless');
});

test('Mindless Rage: Charmed and Frightened end when the Rage starts, and cannot come back during it', () => {
  const me = barbarian(6);
  const start = scene([`${me} C3`], ['ogre D3'], me, (copy) => learns(copy, me, { conditions: ['frightened'] }));
  const { state } = take(start, 'Rage');
  assert.ok(!has(state, me, 'frightened'));
  assert.ok(['charmed', 'frightened'].every((id) => viewOf(state, me).condition_immunities.includes(id)));
});

test('Retaliation: a Reaction after damage from someone within 5 feet, with a weapon or an Unarmed Strike', () => {
  const me = barbarian(10);
  const start = scene([`${me} C3`], ['ogre D3', 'bandit H3'], 'ogre');
  const { state } = strike(start, 'Greatclub', me, [[20, 19]]);
  assert.equal(asks(state), 'hurt');
  const ways = legalOptions(state).map(({ label }) => label);
  assert.ok(ways.includes('Retaliation: Greataxe at Ogre') && ways.includes('Retaliation: Unarmed Strike at Ogre'));
  const done = applyOption(state, legalOptions(state).find(({ label }) => label === 'Retaliation: Greataxe at Ogre'));
  assert.equal(attackOf(done.events).who, me);
  assert.ok(member(done.state, me).used.reaction);
  assert.equal(asks(strike(start, 'Greatclub', me, [[20, 2]]).state), null, 'only when it is hurt');
  assert.equal(asks(applyOption(withDice(onTurnOf(start, 'bandit'), [20, 19]), attack(onTurnOf(start, 'bandit'), 'Light Crossbow', me)).state), null, 'not from afar');
});

test('Intimidating Presence: a Wisdom save for each enemy within 30 feet, repeated, and a use of Rage brings it back', () => {
  const me = barbarian(14);
  const start = scene([`${me} C3`], ['ogre D3', 'bandit F3', 'guard T12'], me);
  const { state, events } = take(start, 'Intimidating Presence');
  assert.deepEqual(only(events, 'save').map(({ who }) => who).sort(), ['bandit', 'ogre']);
  const failed = only(events, 'save').filter(({ success }) => !success).map(({ who }) => who);
  assert.ok(failed.length && failed.every((id) => has(state, id, 'frightened')));
  assert.ok(state.encounter.effects.every(({ repeat_save: again }) => again.ability === 'wis'));
  assert.equal(named(later(state, me), 'Intimidating Presence'), undefined);
  const again = take(later(state, me), 'Intimidating Presence: Restore').state;
  assert.equal(usesOf(again, me).rage, usesOf(state, me).rage - 1);
  assert.ok(named(again, 'Intimidating Presence'));
});

// --- Fighter (pages 47 to 49) -----------------------------------------------------------------------

const fighter = (level, wanted = [], name) => hero('fighter', level, { wanted: ['greatsword', 'defense', ...wanted], ...(name ? { name } : {}) });
const context = (state, int = () => 10) => ({ catalog: content.catalog, characters: state.characters, rng: { int } });
const engineAct = (state, action, int, settings) => engine.applyEncounterAction(state.encounter, action, { ...context(state, int), ...(settings ? { settings } : {}) });

test('Fighting Style: Great Weapon Fighting counts a 1 or 2 on a damage die as a 3, with both hands on a Melee weapon', () => {
  const great = hero('fighter', 1, { wanted: ['greatsword', 'great-weapon-fighting'], name: 'fighter-gwf' });
  const start = scene([`${great} C3`], ['ogre D3'], great);
  const { events } = strike(start, 'Greatsword', 'ogre', [[20, 15], [6, 1], [6, 2]]);
  const [damage] = only(events, 'damage');
  assert.equal(damage.total ?? damage.parts.reduce((sum, { total }) => sum + total, 0), 6 + viewOf(start, great).modifiers.str);
  const plain = fighter(1);
  const other = scene([`${plain} C3`], ['ogre D3'], plain);
  const [usual] = only(strike(other, 'Greatsword', 'ogre', [[20, 15], [6, 1], [6, 2]]).events, 'damage');
  assert.equal(usual.total ?? usual.parts.reduce((sum, { total }) => sum + total, 0), 3 + viewOf(other, plain).modifiers.str);
});

test('Fighting Style: Two-Weapon Fighting adds the ability modifier to the extra attack of the Light property', () => {
  const extra = (style) => {
    const me = hero('fighter', 1, { wanted: [style, 'shortsword', 'dagger', 'scimitar'], name: `fighter-${style}` });
    const { attacks, modifiers } = viewOf(scene([`${me} C3`], ['ogre D3'], me), me);
    const line = attacks.find((one) => one.light_extra_damage_parts);
    return [line.light_extra_damage_parts.reduce((sum, { bonus = 0 }) => sum + bonus, 0), modifiers[line.ability]];
  };
  const [added, modifier] = extra('two-weapon-fighting');
  assert.ok(modifier > 0);
  assert.equal(added, modifier);
  assert.equal(extra('archery')[0], 0);
});

test('Action Surge: one more action, never a Magic action, and once a turn also with two uses at level 17', () => {
  const me = fighter(17);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  assert.equal(usesOf(start, me)['action-surge'], 2);
  const acted = take(start, 'Dodge').state;
  const surged = take(acted, 'Action Surge').state;
  assert.ok(!member(surged, me).used.action);
  assert.equal(usesOf(surged, me)['action-surge'], 1);
  assert.equal(named(take(surged, 'Dash').state, 'Action Surge'), undefined, 'once a turn');
  assert.ok(named(take(later(surged, me, (copy, get) => { get(me).surged = false; }), 'Dodge').state, 'Action Surge'));
});

test('Tactical Mind: 1d10 on a failed ability check, and the use of Second Wind is only gone when it helps', () => {
  const me = fighter(2);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const check = (dc, faces) => engineAct(start, { type: 'check', id: me, skill: 'arcana', dc }, () => faces.shift(), { decisions: 'auto' });
  const left = ({ states }) => usesOf({ characters: { [me]: { ...start.characters[me], state: states[me] ?? start.characters[me].state } } }, me)['second-wind'];
  const usual = usesOf(start, me)['second-wind'];
  const saved = check(12, [5, 9]);
  assert.equal(saved.result.success, true);
  assert.equal(left(saved), usual - 1);
  const still = check(14, [5, 1]);
  assert.equal(still.result.success, false);
  assert.equal(left(still), usual, 'it still fails, so nothing is expended');
  assert.equal(left(check(5, [15])), usual, 'a success needs nothing');
});

test('Tactical Shift: half its Speed after Second Wind, and nobody gets an Opportunity Attack', () => {
  const me = fighter(5);
  const start = scene([`${me} C3`], ['ogre D3'], me, (copy) => { copy.characters[me].state.hp.current = 5; });
  const { state } = take(start, `Second Wind`);
  assert.equal(asks(state), 'free_move');
  const ways = legalOptions(state).filter(({ to }) => to);
  assert.equal(Math.max(...ways.map(({ feet }) => feet)), 15);
  assert.ok(ways.every(({ provokes }) => !provokes));
  const moved = applyOption(state, ways.find(({ feet }) => feet === 15)).state;
  assert.equal(asks(moved), null);
  assert.equal(member(moved, me).moved, 0);
});

test('Tactical Master: Push, Sap or Slow in place of the weapon’s own mastery property', () => {
  const me = fighter(9);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  assert.deepEqual(attack(start, 'Greatsword', 'ogre').choose.mastery, ['push', 'sap', 'slow']);
  const sapped = strike(start, 'Greatsword', 'ogre', [[20, 15]], { mastery: 'sap' }).state;
  assert.ok(sapped.encounter.masteries.some(({ mastery, on }) => mastery === 'sap' && on === 'ogre'));
  const missed = strike(start, 'Greatsword', 'ogre', [[20, 2]], { mastery: 'push' });
  assert.deepEqual(rolled(missed.events), [], 'no Graze either');
  assert.ok(refused(scene([`${fighter(5)} C3`], ['ogre D3'], fighter(5)), 'Greatsword', 'ogre', { mastery: 'sap' }).length, 'not before level 9');
  assert.ok(refused(start, 'Unarmed Strike', 'ogre', { mastery: 'sap' }).length, 'only a weapon with a mastery property');
});

test('Studied Attacks: after a miss, Advantage on the next attack against that creature only', () => {
  const me = fighter(13);
  const start = scene([`${me} C3`], ['berserker D3', 'ogre C4'], me);
  const missed = strike(start, 'Greatsword', 'berserker', [[20, 2]]).state;
  assert.equal(attackOf(strike(missed, 'Greatsword', 'ogre', [[20, 15]]).events).mode, 'normal');
  const next = strike(missed, 'Greatsword', 'berserker', [[20, 15], [20, 3]]);
  assert.equal(attackOf(next.events).mode, 'advantage');
  assert.equal(attackOf(strike(next.state, 'Greatsword', 'berserker', [[20, 15]]).events).mode, 'normal', 'once');
  const waits = later(endTurn(missed).state, me);
  assert.equal(attackOf(strike(waits, 'Greatsword', 'berserker', [[20, 15], [20, 3]]).events).mode, 'advantage', 'until the end of its next turn');
  assert.deepEqual(endTurn(waits).state.encounter.masteries.filter(({ mastery }) => mastery === 'studied'), []);
});

test('Champion: another Fighting Style at 7, and Heroic Inspiration at the start of every turn without it at 10', () => {
  const me = hero('fighter', 10, { wanted: ['greatsword', 'defense', 'great-weapon-fighting'], name: 'champion-10' });
  assert.ok(['defense', 'great-weapon-fighting'].every((id) => Object.values(content.characters.get(me).choices).flat().includes(id)));
  const start = scene([`${me} C3`], ['ogre M9'], 'ogre');
  assert.equal(start.characters[me].state.heroic_inspiration, false);
  assert.equal(endTurn(start).state.characters[me].state.heroic_inspiration, true);
  const younger = hero('fighter', 9, { wanted: ['greatsword', 'defense'], name: 'champion-9' });
  assert.equal(endTurn(scene([`${younger} C3`], ['ogre M9'], 'ogre')).state.characters[younger].state.heroic_inspiration, false);
});

// --- Monk (pages 50 to 52) --------------------------------------------------------------------------

const monk = (level) => hero('monk', level);
const focus = (state, id) => usesOf(state, id)['focus-points'];

test('Martial Arts: an Unarmed Strike as a Bonus Action, without armor or Shield, and only with Monk weapons in hand', () => {
  const me = monk(1);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const { state } = take(start, 'Martial Arts');
  assert.ok(member(state, me).used.bonus_action);
  const hit = strike(state, 'Unarmed Strike', 'ogre', [[20, 15]], {}, true);
  assert.deepEqual(rolled(hit.events), ['1d6 bludgeoning']);
  assert.ok(!member(hit.state, me).used.action);
  assert.ok(!listed(hit.state).some(({ action }) => action.granted), 'one strike');
  const mailed = scene([`${me} C3`], ['ogre D3'], me, (copy) => {
    const { inventory } = copy.characters[me].state;
    inventory.push({ ...inventory[0], id: 'mail', item: 'leather-armor', qty: 1, equipped: true });
  });
  assert.equal(named(mailed, 'Martial Arts'), undefined);
  const armed = scene([`${me} C3`], ['ogre D3'], me, (copy) => {
    const { inventory } = copy.characters[me].state;
    inventory.push({ ...inventory[0], id: 'sword', item: 'greatsword', qty: 1, equipped: true });
    copy.hands = { [me]: { held: ['Greatsword'], left: 1, fired: [] } };
  });
  assert.equal(named(armed, 'Martial Arts'), undefined, 'a Greatsword is no Monk weapon');
});

test('Martial Arts: the save against its Grapple or Shove uses the better of Strength and Dexterity', () => {
  const me = monk(5);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const { events } = take(start, 'Grapple Ogre');
  const { modifiers, proficiency_bonus: pb } = viewOf(start, me);
  assert.equal(only(events, 'save')[0].dc, 8 + modifiers.dex + pb);
});

test('Monk’s Focus: Dash and Disengage as a Bonus Action for nothing, and more for a Focus Point', () => {
  const me = monk(2);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const calm = take(start, 'Disengage as a Bonus Action').state;
  assert.ok(member(calm, me).disengaged && focus(calm, me) === 2);
  assert.ok(take(start, 'Dash as a Bonus Action').state);
  const patient = take(start, 'Patient Defense').state;
  assert.ok(member(patient, me).disengaged && member(patient, me).dodging && focus(patient, me) === 1);
  const wind = take(start, 'Step of the Wind').state;
  assert.ok(member(wind, me).disengaged && member(wind, me).extra_movement === 40 && focus(wind, me) === 1);
  const jump = (state) => engine.jumpLimit(context(state), member(state, me), { run: 10, up: false });
  assert.equal(jump(wind), 2 * jump(start));
  const flurry = take(start, 'Flurry of Blows').state;
  assert.equal(focus(flurry, me), 1);
  const [first] = [strike(flurry, 'Unarmed Strike', 'ogre', [[20, 2]], {}, true).state];
  assert.ok(!listed(strike(first, 'Unarmed Strike', 'ogre', [[20, 2]], {}, true).state).some(({ action }) => action.granted), 'two strikes');
});

test('Uncanny Metabolism: all Focus Points and some Hit Points when Initiative is rolled. Perfect Focus gives up to 4', () => {
  const start = (level, spent, more = {}) => {
    const me = monk(level);
    const setup = { id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: me, at: 'C3' }] }, { name: 'right', members: [{ use: 'ogre', at: 'M9' }] }] };
    const fresh = createFight(setup, content, 1).characters[me].state;
    return createFight(setup, content, 1, {}, { [me]: { ...fresh, hp: { ...fresh.hp, current: 5 }, uses_spent: { 'monk:focus-points': spent, ...more } } });
  };
  const five = start(5, 4);
  assert.equal(asks(five), 'initiative');
  const back = applyOption(withDice(five, [8, 3]), legalOptions(five)[0]);
  assert.equal(focus(back.state, 'monk-5'), 5);
  assert.equal(hp(back.state, 'monk-5'), 5 + 5 + 3, 'its level and a Martial Arts die');
  assert.equal(focus(applyOption(five, legalOptions(five).at(-1)).state, 'monk-5'), 1, 'it can decline');
  assert.equal(focus(start(5, 4, { 'monk:uncanny-metabolism': 1 }), 'monk-5'), 1, 'not again before a Long Rest');
  assert.equal(focus(start(15, 14, { 'monk:uncanny-metabolism': 1 }), 'monk-15'), 4);
  assert.equal(focus(start(15, 9, { 'monk:uncanny-metabolism': 1 }), 'monk-15'), 6, 'only from 3 or fewer');
});

test('Deflect Attacks: when nothing is left of the damage, 1 Focus Point sends some of it on', () => {
  const me = monk(3);
  const start = scene([`${me} C3`], ['bandit D3', 'guard M9'], 'bandit');
  const hit = strike(start, 'Scimitar', me, [[20, 19]]).state;
  assert.equal(asks(hit), 'deflect_attacks');
  const gone = answer(hit, true).state;
  assert.equal(asks(gone), 'deflected');
  assert.deepEqual(legalOptions(gone).map(({ target }) => target), ['bandit', undefined], 'someone within 5 feet');
  const sent = applyOption(gone, legalOptions(gone)[0]);
  assert.equal(focus(sent.state, me), 2);
  assert.equal(only(sent.events, 'save')[0].ability, 'dex');
  const damage = only(sent.events, 'damage').flatMap(({ parts }) => parts);
  assert.ok(damage.every(({ type }) => type === 'slashing'), 'the type of the attack');
  const poor = onTurnOf(start, 'bandit', (copy) => { copy.characters[me].state.uses_spent = { 'monk:focus-points': 3 }; });
  assert.equal(asks(answer(strike(poor, 'Scimitar', me, [[20, 19]]).state, true).state), null, 'it needs a Focus Point');
});

test('Deflect Energy: from level 13 the damage can be of any type', () => {
  for (const [level, kind] of [[12, null], [13, 'deflect_attacks']]) {
    const me = monk(level);
    const start = scene([`${me} C3`], ['mage F3'], 'mage');
    const spell = listed(start).find((o) => o.kind === 'attack' && o.target === me);
    const { state } = applyOption(withDice(start, [20, 19], [20, 19]), spell);
    assert.equal(asks(state), kind, `level ${level}: ${spell.label}`);
  }
});

test('Slow Fall: a Reaction takes five times the Monk level off the damage of a fall', () => {
  const me = monk(4);
  const start = scene([`${me} C3`], ['ogre M9'], me, (copy, get) => { get(me).altitude = 40; });
  const falls = (yes) => engineAct(start, { type: 'effects', id: me, actions: [{ type: 'add_condition', condition: 'prone' }] }, () => 6, { decisions: yes ? 'auto' : 'ask' });
  assert.equal(falls(false).pending?.kind, 'slow_fall');
  const { encounter, states } = falls(true);
  const lost = viewOf(start, me).hp - (states[me]?.hp.current ?? viewOf(start, me).hp);
  assert.equal(lost, 24 - 20, '4d6 of all sixes, less 20');
  assert.ok(encounter.combatants.find(({ id }) => id === me).used.reaction);
});

test('Stunning Strike: only after a hit with a Monk weapon or an Unarmed Strike, once a turn', () => {
  const me = monk(5);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  assert.equal(named(start, 'Stunning Strike on Ogre'), undefined);
  const { state } = strike(start, 'Unarmed Strike', 'ogre', [[20, 15]]);
  const stunned = take(state, 'Stunning Strike on Ogre', [[20, 2]]).state;
  assert.ok(has(stunned, 'ogre', 'stunned'));
  assert.equal(focus(stunned, me), 4);
  assert.equal(named(strike(stunned, 'Unarmed Strike', 'ogre', [[20, 15]]).state, 'Stunning Strike on Ogre'), undefined);
});

test('Empowered Strikes: an Unarmed Strike does Force damage, or its own type', () => {
  const me = monk(6);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  assert.deepEqual(rolled(strike(start, 'Unarmed Strike', 'ogre', [[20, 15]]).events), ['1d8 force']);
  assert.deepEqual(rolled(strike(start, 'Unarmed Strike', 'ogre', [[20, 15]], { force_damage: false }).events), ['1d8 bludgeoning']);
  assert.deepEqual(rolled(strike(scene([`${monk(5)} C3`], ['ogre D3'], monk(5)), 'Unarmed Strike', 'ogre', [[20, 15]]).events), ['1d8 bludgeoning']);
  // Also as an Opportunity Attack.
  const leaving = scene([`${me} C3`], ['bandit D3'], 'bandit');
  const { state } = applyOption(leaving, legalOptions(leaving).find(({ to }) => to === 'F3'));
  const kick = legalOptions(state).find(({ label }) => label === 'Opportunity Attack: Unarmed Strike at Bandit');
  assert.deepEqual(rolled(applyOption(withDice(state, [20, 15]), kick).events), ['1d8 force']);
});

test('Acrobatic Movement: up walls and over water at full Speed, without armor', () => {
  const { special_speeds: speeds, speed } = sheetOf(scene([`${monk(9)} C3`], ['ogre M9'], monk(9)), monk(9));
  assert.deepEqual([speeds.climb, speeds.swim], [speed.total, speed.total]);
  assert.equal(sheetOf(scene([`${monk(8)} C3`], ['ogre M9'], monk(8)), monk(8)).special_speeds.climb, 0);
});

test('Heightened Focus: three strikes, Temporary Hit Points, and a friend who comes along', () => {
  const me = monk(10);
  const start = scene([`${me} C3`, 'guard C4'], ['ogre D3'], me);
  let { state } = take(start, 'Flurry of Blows');
  for (let i = 0; i < 3; i++) ({ state } = strike(state, 'Unarmed Strike', 'ogre', [[20, 2]], {}, true));
  assert.ok(!listed(state).some(({ action }) => action.granted));
  const patient = take(start, 'Patient Defense', [[8, 5], [8, 6]]).state;
  assert.equal(viewOf(patient, me).temp_hp, 11);
  const wind = take(start, 'Step of the Wind, taking Guard along').state;
  const move = legalOptions(wind).find(({ to }) => to === 'C8');
  const { state: moved, events } = applyOption(wind, move);
  const [a, b] = [member(moved, me).position, member(moved, 'guard').position];
  assert.ok(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1, 'the Guard is beside it');
  assert.equal(only(events, 'reaction').length, 0);
});

test('Self-Restoration: one of Charmed, Frightened and Poisoned ends at the end of its turn', () => {
  const me = monk(10);
  const start = scene([`${me} C3`], ['ogre M9'], me, (copy) => learns(copy, me, { conditions: ['frightened', 'poisoned'] }));
  const { state } = endTurn(start);
  assert.equal(asks(state), 'turn_ends');
  const done = applyOption(state, legalOptions(state).find(({ label }) => /Poisoned/.test(label))).state;
  assert.deepEqual([has(done, me, 'poisoned'), has(done, me, 'frightened')], [false, true]);
  assert.equal(engine.currentCombatant(done.encounter).id, 'ogre', 'only one');
});

test('Disciplined Survivor: every saving throw, and a Focus Point to roll a failed one again', () => {
  const me = monk(14);
  const start = scene([`${me} C3`], ['ogre M9'], me);
  assert.ok(Object.values(sheetOf(start, me).saving_throws).every((save) => save.proficient ?? save >= 0));
  const other = monk(5);
  const { state } = strike(scene([`${me} C3`], [`${other} D3`], other), 'Unarmed Strike', me, [[20, 20]]);
  const hit = asks(state) === 'deflect_attacks' ? answer(state, false).state : state;
  const failed = take(hit, `Stunning Strike on ${me}`, [[20, 2]]).state;
  assert.equal(asks(failed), 'disciplined_survivor');
  const again = answer(failed, true);
  assert.equal(focus(again.state, me), 13);
  assert.ok(has(answer(failed, false).state, me, 'stunned'));
});

test('Superior Defense: 3 Focus Points at the start of the turn, for Resistance to all but Force', () => {
  const me = monk(18);
  const start = scene([`${me} C3`], ['ogre M9'], me);
  const { state } = take(start, 'Superior Defense');
  assert.equal(focus(state, me), 15);
  const { resistances } = viewOf(state, me).defenses;
  assert.equal(resistances.length, 12);
  assert.ok(!resistances.includes('force'));
  assert.equal(named(take(start, 'Dodge').state, 'Superior Defense'), undefined, 'only at the start');
  assert.deepEqual(suffers(state, me, 'stunned').active, [], 'it ends when Incapacitated');
});

// --- Warrior of the Open Hand (page 52) -------------------------------------------------------------

test('Open Hand Technique: Addle, Push or Topple with a Flurry of Blows, and with nothing else', () => {
  const me = monk(3);
  const start = scene([`${me} C3`], ['berserker D3'], me);
  const { state } = take(start, 'Flurry of Blows');
  const granted = listed(state).find(({ action }) => action.granted);
  assert.deepEqual(granted.choose.technique, ['addle', 'push', 'topple']);
  const pushed = strike(state, 'Unarmed Strike', 'berserker', [[20, 19], [6, 1], [20, 2]], { technique: 'push' }, true).state;
  assert.equal(member(pushed, 'berserker').position.x, 6);
  const toppled = strike(state, 'Unarmed Strike', 'berserker', [[20, 19], [6, 1], [20, 2]], { technique: 'topple' }, true).state;
  assert.ok(has(toppled, 'berserker', 'prone'));
  const addled = strike(state, 'Unarmed Strike', 'berserker', [[20, 19]], { technique: 'addle' }, true).state;
  assert.ok(addled.encounter.marks.some(({ kind }) => kind === 'no_opportunity_attacks'));
  const bonus = take(start, 'Martial Arts').state;
  const other = listed(bonus).find(({ action }) => action.granted);
  assert.ok(whyNot(bonus, { action: { ...other.action, technique: 'push' } }).length, 'not with the strike of Martial Arts');
});

test('Fleet Step: Step of the Wind right after another Bonus Action', () => {
  const me = monk(11);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const healed = take(onTurnOf(start, me, (copy) => { copy.characters[me].state.hp.current = 9; }), 'Wholeness of Body').state;
  const wind = take(healed, 'Step of the Wind').state;
  assert.ok(member(wind, me).disengaged);
  assert.equal(named(wind, 'Step of the Wind'), undefined, 'once');
  assert.ok(take(healed, 'Dash as a Bonus Action').state, 'or only its Dash, for nothing');
  assert.equal(named(take(healed, 'Dodge').state, 'Step of the Wind'), undefined, 'not after something else');
  let { state } = take(start, 'Flurry of Blows');
  state = strike(state, 'Unarmed Strike', 'ogre', [[20, 2]], {}, true).state;
  assert.ok(named(state, 'Step of the Wind'), 'the strikes belong to the Bonus Action');
  const young = scene([`${monk(10)} C3`], ['ogre D3'], monk(10));
  assert.equal(named(take(young, 'Flurry of Blows').state, 'Step of the Wind'), undefined);
});

test('Quivering Palm: 4 Focus Points after an Unarmed Strike hits, and an action or an attack for 10d12', () => {
  const me = monk(17);
  const start = scene([`${me} C3`], ['stone-giant D3', 'bandit C2'], me);
  const { state } = strike(start, 'Unarmed Strike', 'stone-giant', [[20, 19]]);
  const set = take(state, 'Quivering Palm on Stone Giant').state;
  assert.equal(focus(set, me), 13);
  assert.equal(named(start, 'Quivering Palm on Stone Giant'), undefined, 'only after a hit');
  assert.equal(named(set, 'Quivering Palm: End the Vibrations on Bandit'), undefined);
  const { state: ended, events } = take(set, 'Quivering Palm: End the Vibrations on Stone Giant', [[20, 1]]);
  assert.equal(only(events, 'save')[0].ability, 'con');
  assert.deepEqual(rolled(events), ['10d12 force']);
  assert.equal(member(ended, me).attacks_left, 0, 'it took the second attack');
  assert.equal(named(ended, 'Quivering Palm: End the Vibrations on Stone Giant'), undefined);
  const moved = strike(later(set, me), 'Unarmed Strike', 'bandit', [[20, 19]]);
  if (!member(moved.state, 'bandit').defeated) {
    const other = take(moved.state, 'Quivering Palm on Bandit').state;
    assert.deepEqual(other.encounter.marks.filter(({ kind }) => kind === 'vibrations').map(({ on }) => on), ['bandit'], 'one creature at a time');
  }
});

// --- Rogue (pages 62 to 64) -------------------------------------------------------------------------

const rogue = (level, wanted = [], name) => hero('rogue', level, { wanted: ['dagger', 'shortbow', 'shortsword', ...wanted], ...(name ? { name } : {}) });
const kit = (id) => (copy) => {
  const { inventory } = copy.characters[id].state;
  for (const item of ['poisoners-kit', 'healers-kit']) inventory.push({ ...inventory[0], id: `test-${item}`, item, qty: 1, equipped: false });
};
/** With an ally beside the target, so that a hit is a Sneak Attack. */
const ambush = (level, change = () => {}) => {
  const me = rogue(level);
  return scene([`${me} C3`, 'guard D2'], ['berserker D3', 'bandit T12'], me, (copy, get) => { kit(me)(copy); change(copy, get, me); });
};
const sneak = { riders: [{ rider: 'sneak-attack' }] };

test('Steady Aim: Advantage on the next attack of the turn, only before moving, for a Speed of 0', () => {
  const me = rogue(3);
  const start = scene([`${me} C3`], ['ogre H3'], me);
  const { state } = take(start, 'Steady Aim');
  assert.ok(member(state, me).used.bonus_action);
  assert.ok(!legalOptions(state).some(({ to }) => to), 'it can’t move');
  const shot = strike(state, 'Shortbow', 'ogre', [[20, 15], [20, 3]], sneak);
  assert.equal(attackOf(shot.events).mode, 'advantage');
  assert.ok(rolled(shot.events).some((part) => part.startsWith('2d6')), 'so it is a Sneak Attack');
  const step = legalOptions(start).find(({ to }) => to === 'C4');
  assert.equal(named(applyOption(start, step).state, 'Steady Aim'), undefined, 'not after a move');
  assert.ok(legalOptions(later(endTurn(state).state, me)).some(({ to }) => to), 'only this turn');
});

test('Cunning Strike: Poison with its kit, Trip up to Large, and Withdraw, each for a d6 of the Sneak Attack', () => {
  const start = ambush(5);
  const me = rogue(5);
  assert.deepEqual(attack(start, 'Dagger', 'berserker').choose.cunning, ['poison', 'trip', 'withdraw']);
  const poisoned = strike(start, 'Dagger', 'berserker', [[20, 15], [4, 2], [6, 2], [6, 2], [20, 1]], { ...sneak, cunning: ['poison'] });
  assert.ok(has(poisoned.state, 'berserker', 'poisoned'));
  assert.ok(rolled(poisoned.events).some((part) => part.startsWith('2d6')), 'one of three dice is gone');
  assert.equal(only(poisoned.events, 'save')[0].dc, 8 + viewOf(start, me).modifiers.dex + viewOf(start, me).proficiency_bonus);
  const tripped = strike(start, 'Dagger', 'berserker', [[20, 15], [4, 2], [6, 2], [6, 2], [20, 1]], { ...sneak, cunning: ['trip'] });
  assert.ok(has(tripped.state, 'berserker', 'prone'));
  const without = onTurnOf(start, me, (copy) => { copy.characters[me].state.inventory = copy.characters[me].state.inventory.filter(({ item }) => item !== 'poisoners-kit'); });
  assert.ok(refused(without, 'Dagger', 'berserker', { ...sneak, cunning: ['poison'] }).length, 'without the kit');
  assert.ok(refused(start, 'Dagger', 'berserker', { cunning: ['trip'] }).length, 'only with a Sneak Attack');
  assert.ok(refused(start, 'Dagger', 'berserker', { ...sneak, cunning: ['trip', 'withdraw'] }).length, 'one at level 5');
  const { state } = strike(start, 'Dagger', 'berserker', [[20, 15]], { ...sneak, cunning: ['withdraw'] });
  assert.equal(asks(state), 'free_move');
  const ways = legalOptions(state).filter(({ to }) => to);
  assert.equal(Math.max(...ways.map(({ feet }) => feet)), 15);
  assert.equal(member(applyOption(state, ways[0]).state, me).moved, 0);
});

test('Cunning Strike: Trip does nothing to a Huge creature', () => {
  const me = rogue(5);
  const start = scene([`${me} C3`, 'guard D2'], ['stone-giant D3'], me);
  const { state, events } = strike(start, 'Dagger', 'stone-giant', [[20, 19]], { ...sneak, cunning: ['trip'] });
  assert.deepEqual(only(events, 'save'), []);
  assert.ok(!has(state, 'stone-giant', 'prone'));
});

test('Improved Cunning Strike: two effects on one Sneak Attack, and both are paid for', () => {
  const { state, events } = strike(ambush(11), 'Dagger', 'berserker', [[20, 15]], { ...sneak, cunning: ['trip', 'poison'] });
  assert.equal(only(events, 'save').length, 2);
  assert.ok(rolled(events).some((part) => part.startsWith('4d6')), 'two of six dice are gone');
  assert.ok(state);
});

test('Devious Strikes: Daze, Knock Out and Obscure at level 14', () => {
  const start = ambush(14);
  const fails = [[20, 15], [4, 2], ...Array(5).fill([6, 1])];
  const dazed = strike(start, 'Dagger', 'berserker', [...fails, [20, 1]], { ...sneak, cunning: ['daze'] }).state;
  assert.ok(dazed.encounter.marks.some(({ kind, on }) => kind === 'dazed' && on === 'berserker'));
  // On its next turn it moves, or acts: what it could still do after either isn't offered.
  const itsTurn = later(endTurn(dazed).state, 'berserker');
  const struck = applyOption(itsTurn, listed(itsTurn).find(({ kind, target }) => kind === 'attack' && target === rogue(14))).state;
  const calm = struck.asking.length || struck.encounter.pending ? answer(struck, false).state : struck;
  assert.ok(!legalOptions(calm).some(({ to }) => to), 'no move after an attack');
  assert.ok(legalOptions(itsTurn).some(({ to }) => to), 'or a move first');
  const out = strike(start, 'Dagger', 'berserker', [[20, 15], [4, 2], [6, 1], [20, 1]], { ...sneak, cunning: ['knock_out'] });
  assert.ok(has(out.state, 'berserker', 'unconscious'));
  assert.ok(rolled(out.events).some((part) => part.startsWith('1d6')), 'six of seven dice are gone');
  assert.ok(!has(strike(later(onTurnOf(out.state, 'guard'), 'guard'), 'Spear', 'berserker', [[20, 19], [20, 18]]).state, 'berserker', 'unconscious'), 'damage wakes it');
  const blind = strike(start, 'Dagger', 'berserker', [[20, 15], [4, 2], ...Array(4).fill([6, 1]), [20, 1]], { ...sneak, cunning: ['obscure'] }).state;
  assert.ok(has(blind, 'berserker', 'blinded'));
  assert.ok(refused(ambush(13), 'Dagger', 'berserker', { ...sneak, cunning: ['daze'] }).length);
});

test('Uncanny Dodge: only against an attacker it can see', () => {
  const me = rogue(5);
  const start = scene([`${me} C3`], ['ogre D3'], 'ogre');
  assert.equal(asks(strike(start, 'Greatclub', me, [[20, 19]]).state), 'uncanny_dodge');
  const unseen = onTurnOf(start, 'ogre', (copy, get) => { get('ogre').conditions = ['invisible']; });
  assert.notEqual(asks(strike(unseen, 'Greatclub', me, [[20, 19], [20, 18]]).state), 'uncanny_dodge');
});

test('Elusive: nobody has Advantage against it, unless it is Incapacitated', () => {
  const at = (level, conditions) => {
    const me = rogue(level);
    const start = scene([`${me} C3`], ['ogre D3'], 'ogre', (copy) => learns(copy, me, { conditions }));
    return attackOf(strike(start, 'Greatclub', me, [[20, 2], [20, 2]]).events).mode;
  };
  assert.equal(at(17, ['restrained']), 'advantage');
  assert.equal(at(18, ['restrained']), 'normal');
  assert.equal(at(18, ['stunned']), 'advantage');
});

test('Stroke of Luck: a failed D20 Test becomes a 20, once until a Short Rest', () => {
  const me = rogue(20);
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const missed = strike(start, 'Dagger', 'ogre', [[20, 1]]).state;
  assert.equal(asks(missed), 'stroke_of_luck');
  const lucky = answer(missed, true);
  const [hit] = only(lucky.events, 'attack');
  assert.ok(hit.hit && hit.critical, 'a 20 on the d20 is a Critical Hit');
  assert.equal(usesOf(lucky.state, me)['stroke-of-luck'], 0);
  assert.equal(asks(strike(later(lucky.state, me), 'Dagger', 'ogre', [[20, 1]]).state), null);
  assert.equal(asks(strike(start, 'Dagger', 'ogre', [[20, 19]]).state), null, 'only when it fails');
});

// --- Thief (pages 63 and 64) ------------------------------------------------------------------------

test('Fast Hands: a Healer’s Kit as a Bonus Action', () => {
  const me = rogue(3);
  const start = scene([`${me} C3`, `${fighter(1)} C4`], ['ogre M9'], me, (copy) => {
    kit(me)(copy);
    Object.assign(copy.characters[fighter(1)].state, { hp: { ...copy.characters[fighter(1)].state.hp, current: 0 }, conditions: ['unconscious'] });
  });
  const { state } = take(start, `Use a Healer's Kit on ${fighter(1)} as a Bonus Action`);
  assert.deepEqual([member(state, me).used.action, member(state, me).used.bonus_action], [false, true]);
  assert.ok(state.characters[fighter(1)].state.stable);
  const younger = scene([`${rogue(2)} C3`, `${fighter(1)} C4`], ['ogre M9'], rogue(2), kit(rogue(2)));
  assert.ok(!listed(younger).some(({ action }) => action.type === 'use_item' && action.bonus_action));
});

test('Supreme Sneak: a Stealth Attack keeps it hidden, if the turn ends behind enough cover', () => {
  const me = rogue(9);
  const hides = (at) => scene([`${me} ${at}`], ['ogre H5'], me, (copy, get) => {
    learns(copy, me, { conditions: ['invisible'] });
    get(me).hidden = 20;
    copy.encounter.effects.push({ id: 'h', target: me, source: me, label: 'Hidden', condition: 'invisible', concentration: false, ends: null, ends_on: [], escape_dc: null });
  }, { map: 'test-wall' });
  const shoots = (state, cunning) => strike(state, 'Shortbow', 'ogre', [[20, 15], [20, 15]], { ...sneak, ...(cunning ? { cunning: ['stealth_attack'] } : {}) });
  const open = hides('C5');
  assert.ok(!has(shoots(open, false).state, me, 'invisible'), 'an ordinary attack gives it away');
  const { state, events } = shoots(open, true);
  assert.ok(has(state, me, 'invisible'));
  assert.ok(rolled(events).some((part) => part.startsWith('4d6')), 'one of five dice is gone');
  assert.ok(!has(endTurn(state).state, me, 'invisible'), 'in the open it is found at the end of the turn');
  // On a map with a low wall it can step behind that after the attack.
  const stays = legalOptions(state).filter(({ to }) => to).map((move) => applyOption(state, move).state)
    .filter((moved) => moved.asking.length === 0 && has(endTurn(moved).state, me, 'invisible'));
  assert.ok(stays.length > 0, 'somewhere there is enough cover');
  for (const moved of stays) {
    const at = (id, size) => ({ position: member(moved, id).position, size });
    const { degree } = coverFrom(createGrid(content.maps.get('test-wall')), at('ogre', 2), at(me, 1));
    assert.ok(['three-quarters', 'total'].includes(degree), degree);
  }
});

test('Use Magic Device: four attuned magic items', () => {
  const sheet = (level) => sheetOf(scene([`${rogue(level)} C3`], ['ogre M9'], rogue(level)), rogue(level));
  assert.deepEqual([sheet(12).attunement_max, sheet(13).attunement_max], [3, 4]);
});

test('Thief’s Reflexes: a second turn in the first round, at its Initiative less 10', () => {
  const me = rogue(17);
  const turns = (seed) => {
    let state = fight([`${me} C3`], ['ogre M9', 'bandit P9', 'mage R11'], { seed });
    const taken = [];
    while (state.encounter.round < 3) {
      taken.push([state.encounter.round, engine.currentCombatant(state.encounter).id]);
      state = endTurn(state).state;
    }
    return { taken, state };
  };
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { taken, state } = turns(seed);
    const of = (round) => taken.filter(([r]) => r === round).map(([, id]) => id);
    assert.equal(of(1).filter((id) => id === me).length, 2);
    assert.equal(of(2).filter((id) => id === me).length, 1);
    const initiative = Object.fromEntries(state.encounter.combatants.map((c) => [c.id, c.initiative]));
    const second = of(1).lastIndexOf(me);
    for (const [i, id] of of(1).entries()) {
      if (id === me) continue;
      if (initiative[id] > initiative[me] - 10) assert.ok(i < second, `seed ${seed}: ${id} is before its second turn`);
      if (initiative[id] < initiative[me] - 10) assert.ok(i > second, `seed ${seed}: ${id} is after its second turn`);
    }
  }
});

// --- Epic Boons (pages 87 and 88) -------------------------------------------------------------------

const booned = (boon, more = []) => fighter(19, [boon, ...more], `fighter-${boon}`);
const feature = (state, name) => listed(state).find(({ label }) => label.startsWith(name));

test('Epic Boon: Combat Prowess turns one miss a turn into a hit', () => {
  const me = booned('boon-of-combat-prowess');
  const start = scene([`${me} C3`], ['ogre D3'], me);
  const missed = strike(start, 'Greatsword', 'ogre', [[20, 1]]).state;
  assert.equal(asks(missed), 'peerless_aim');
  const { state, events } = answer(missed, true);
  assert.ok(attackOf(events).hit && !attackOf(events).critical);
  assert.equal(asks(strike(state, 'Greatsword', 'ogre', [[20, 1]]).state), null, 'not again before its next turn');
});

test('Epic Boon: Dimensional Travel, up to 30 feet after the Attack action', () => {
  const me = booned('boon-of-dimensional-travel');
  let state = scene([`${me} C3`], ['ogre D3'], me);
  for (let i = 0; i < 3; i++) {
    assert.equal(asks(state), null);
    ({ state } = strike(state, 'Greatsword', 'ogre', [[20, 2]]));
  }
  assert.equal(asks(state), 'blink');
  const ways = legalOptions(state).filter(({ to }) => to);
  assert.equal(Math.max(...ways.map(({ feet }) => feet)), 30);
  assert.ok(!ways.some(({ to }) => ['D3', 'E3', 'D4', 'E4'].includes(to)), 'an unoccupied space');
  const gone = applyOption(state, ways.find(({ to }) => to === 'C9')).state;
  assert.deepEqual([member(gone, me).position, asks(gone), member(gone, me).moved], [{ x: 2, y: 8 }, null, 0]);
});

test('Epic Boon: Fate adds or takes 2d4 once a fight, without a Reaction', () => {
  const me = booned('boon-of-fate');
  const start = scene([`${me} C3`], ['ogre D3'], 'ogre');
  const { armor_class: ac } = viewOf(start, me);
  const bonus = viewOf(start, 'ogre').attacks[0].attack_bonus;
  const hit = strike(start, 'Greatclub', me, [[20, ac - bonus]]).state;
  assert.equal(asks(hit), 'roll_reaction');
  const { state, events } = answer(hit, true);
  assert.equal(attackOf(events).hit, false);
  assert.ok(!member(state, me).used.reaction);
  assert.equal(asks(strike(later(state, 'ogre'), 'Greatclub', me, [[20, ac - bonus]]).state), null);
  const setup = { id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: me, at: 'C3' }] }, { name: 'right', members: [{ use: 'ogre', at: 'M9' }] }] };
  const next = createFight(setup, content, 1, {}, { [me]: state.characters[me].state });
  assert.equal(usesOf(next, me)['improve-fate'], 1, 'it is back when Initiative is rolled');
});

test('Epic Boon: Irresistible Offense gets past Resistance, and a 20 adds the score', () => {
  const me = booned('boon-of-irresistible-offense');
  const start = scene([`${me} C3`], ['gargoyle D3'], me);
  const hit = strike(start, 'Greatsword', 'gargoyle', [[20, 19]]);
  for (const part of only(hit.events, 'hp').flatMap(({ parts }) => parts ?? [])) assert.equal(part.taken, part.amount);
  const { str } = sheetOf(start, me).scores;
  const crit = only(strike(start, 'Greatsword', 'gargoyle', [[20, 20]]).events, 'damage').flatMap(({ parts }) => parts);
  assert.ok(crit.some(({ total }) => total === str), JSON.stringify(crit));
});

test('Epic Boon: the Night Spirit hides in Dim Light and Darkness, and Truesight sees through that', () => {
  const me = booned('boon-of-the-night-spirit');
  const seer = booned('boon-of-truesight');
  const start = scene([`${me} C3`], [`${seer} H3`, 'ogre M9'], me, () => {}, { map: 'test-night' });
  const { state } = take(start, 'Merge with Shadows');
  assert.ok(has(state, me, 'invisible'));
  const seen = (id) => engine.canSee(state.encounter, { catalog: content.catalog, characters: state.characters }, member(state, id), member(state, me));
  assert.deepEqual([seen(seer), seen('ogre')], [true, false]);
  assert.ok(viewOf(state, me).defenses.resistances.includes('fire') && !viewOf(state, me).defenses.resistances.includes('radiant'));
  assert.ok(!has(take(state, 'Dodge').state, me, 'invisible'), 'until it acts');
  const day = scene([`${me} C3`], ['ogre M9'], me);
  assert.equal(feature(day, 'Merge with Shadows'), undefined);
  assert.ok(!viewOf(day, me).defenses.resistances.includes('fire'));
});

// --- where they must not work ----------------------------------------------------------------------

/** Someone with this much of a feature with a limit used up. */
const spent = (id, uses) => (copy) => { copy.characters[id].state.uses_spent = uses; };

test('nothing is offered once its uses are gone', () => {
  const none = (id, uses, label, more = () => {}) => {
    const change = (copy, get) => { more(copy, get); spent(id, uses)(copy); };
    const at = scene([`${id} C3`], ['ogre D3'], id, change);
    assert.equal(named(at, label), undefined, `${id}: ${label}`);
    return at;
  };
  none(barbarian(1), { 'barbarian:rage': 2 }, 'Rage');
  none(fighter(5), { 'fighter:second-wind': 3 }, 'Second Wind', (copy) => { copy.characters[fighter(5)].state.hp.current = 5; });
  none(fighter(5), { 'fighter:action-surge': 1 }, 'Action Surge');
  for (const label of ['Flurry of Blows', 'Patient Defense', 'Step of the Wind']) none(monk(5), { 'monk:focus-points': 5 }, label);
  none(monk(18), { 'monk:focus-points': 16 }, 'Superior Defense');
  const poor = none(monk(17), { 'monk:focus-points': 14 }, 'Martial Arts and nothing else');
  const { state } = strike(poor, 'Unarmed Strike', 'ogre', [[20, 19]]);
  assert.equal(named(state, 'Quivering Palm on Ogre'), undefined, 'it takes 4 Focus Points');
  assert.ok(named(state, 'Stunning Strike on Ogre'), 'and Stunning Strike only 1');
});

test('nobody reacts twice in a round: Retaliation, Uncanny Dodge and Deflect Attacks', () => {
  for (const [me, from] of [[barbarian(10), 'hurt'], [rogue(5), 'uncanny_dodge'], [monk(3), 'deflect_attacks']]) {
    const start = scene([`${me} C3`], ['ogre D3'], 'ogre');
    assert.equal(asks(strike(start, 'Greatclub', me, [[20, 19]]).state), from);
    const used = onTurnOf(start, 'ogre', (copy, get) => { get(me).used.reaction = true; });
    assert.equal(asks(strike(used, 'Greatclub', me, [[20, 19]]).state), null, me);
  }
});

test('a Shield: 2 more AC with a Barbarian’s Unarmored Defense, and no Martial Arts for a Monk', () => {
  const shield = (id) => (copy) => {
    const { inventory } = copy.characters[id].state;
    inventory.push({ ...inventory[0], id: 'shield', item: 'shield', qty: 1, equipped: true });
  };
  const ac = (id, change) => viewOf(scene([`${id} C3`], ['ogre D3'], id, change), id).armor_class;
  assert.equal(ac(barbarian(1), shield(barbarian(1))), ac(barbarian(1)) + 2);
  const me = monk(1);
  const start = scene([`${me} C3`], ['ogre D3'], me, shield(me));
  assert.equal(named(start, 'Martial Arts'), undefined);
  assert.equal(sheetOf(start, me).speed.total, 30);
});

test('a Cunning Strike needs its dice, and a Rogue without Advantage or a friend has none', () => {
  const me = rogue(5);
  const alone = scene([`${me} C3`], ['berserker D3'], me);
  assert.ok(refused(alone, 'Dagger', 'berserker', { ...sneak, cunning: ['trip'] }).length);
  const spentIt = strike(ambush(5), 'Dagger', 'berserker', [[20, 15]], sneak).state;
  assert.ok(refused(later(spentIt, me, (copy, get) => { get(me).riders_used = ['sneak-attack']; }), 'Dagger', 'berserker', { ...sneak, cunning: ['trip'] }).length, 'once a turn');
});

test('Relentless Rage: a failed save leaves it at 0', () => {
  const me = barbarian(11);
  const start = scene([`${me} C3`], ['ogre D3'], 'ogre', (copy) => { raging(me)(copy); copy.characters[me].state.hp.current = 2; });
  const { state } = strike(start, 'Greatclub', me, [[20, 19]]);
  assert.equal(hp(answer(state, true, [[20, 1]]).state, me), 0);
});

// --- With the shared spell effects of P20: Haste (p. 139) and Slow (p. 163) --------------------------

/** After the Mage's spell, on this creature's turn. Its enemy is too tough to fall. */
const under = (spell, who, enemies = ['zombie E3']) => {
  const own = spell === 'haste' ? [['mage9 C3', `${who} D3`], enemies] : [[`${who} D3`], ['mage9b C6', ...enemies]];
  const caster = spell === 'haste' ? 'mage9' : 'mage9b';
  const before = scene(own[0], own[1], caster, (copy) => { for (const c of copy.encounter.combatants) if (c.id !== caster) c.used.reaction = true; });
  let { state } = spell === 'haste' ? take(before, `spell:haste:${who}`) : take(before, 'spell:slow', [[20, 1], [20, 1], [20, 1]]);
  while (state.encounter.pending) state = applyOption(state, listed(state).find((o) => o.id === 'decline')).state;
  return later(state, who, (copy, get) => { get(enemies[0].split(' ')[0]).hp = 500; });
};
const swings = (state, name, target) => {
  let count = 0;
  for (; count < 20; count++) {
    const option = listed(state).find((o) => o.action.type === 'attack' && !o.action.granted && !o.action.light_extra && !o.action.cleave && o.action.attack === name && o.target === target && o.cost === 'attack');
    if (!option) break;
    state = applyOption(withDice(state, [20, 2]), option).state;
    while (state.encounter.pending) state = applyOption(state, listed(state).find((o) => o.id === 'decline')).state;
  }
  return { count, state };
};

test('Haste gives a Fighter one attack more, and Action Surge still gives a whole action', () => {
  const start = under('haste', fighter(11));
  const { name } = listed(start).filter((o) => o.action.type === 'attack').map((o) => ({ name: o.action.attack }))[0];
  const first = swings(start, name, 'zombie');
  assert.equal(first.count, 4);
  const again = swings(take(first.state, 'Action Surge').state, name, 'zombie');
  assert.equal(again.count, 3);
});

test("Haste's attack can end Quivering Palm's vibrations, and Slow leaves a Monk one attack or a Bonus Action", () => {
  const start = under('haste', monk(17));
  let { state } = strike(start, 'Unarmed Strike', 'zombie', [[20, 19]]);
  while (state.encounter.pending) state = applyOption(state, listed(state).find((o) => o.id === 'decline')).state;
  state = take(state, 'Quivering Palm on Zombie').state;
  const spent = swings(state, 'Unarmed Strike', 'zombie');
  assert.equal(spent.count, 2, 'Extra Attack and the one of Haste');
  assert.equal(named(spent.state, 'Quivering Palm: End the Vibrations on Zombie'), undefined);
  const ready = changed(spent.state, (copy, get) => { delete get(monk(17)).extra_used; });
  const { events } = take(ready, 'Quivering Palm: End the Vibrations on Zombie', [[20, 1]]);
  assert.ok(only(events, 'damage').length);

  const slow = under('slow', monk(17));
  assert.ok(named(slow, 'Flurry of Blows'));
  const hit = swings(slow, 'Unarmed Strike', 'zombie');
  assert.equal(hit.count, 1);
  assert.equal(named(hit.state, 'Flurry of Blows'), undefined);
});

test("Slow keeps a Barbarian from raging and attacking on one turn, and Haste's attack can be Reckless", () => {
  const slow = under('slow', barbarian(9));
  const raging = take(slow, 'Rage').state;
  assert.ok(!listed(raging).some((o) => o.action.type === 'attack'));
  const fast = under('haste', barbarian(9));
  const reckless = take(fast, 'Reckless Attack').state;
  const weapon = listed(reckless).find((o) => o.action.type === 'attack').action.attack;
  assert.equal(swings(reckless, weapon, 'zombie').count, 3);
});

test("Dimensional Travel also follows Haste's Attack action", () => {
  let state = under('haste', booned('boon-of-dimensional-travel'));
  for (let i = 0; i < 3; i++) ({ state } = strike(state, 'Greatsword', 'zombie', [[20, 2]]));
  assert.equal(asks(state), 'blink');
  state = applyOption(state, listed(state).find(({ to }) => !to)).state;
  assert.equal(asks(state), null);
  ({ state } = strike(state, 'Greatsword', 'zombie', [[20, 2]]));
  assert.equal(asks(state), 'blink');
});
