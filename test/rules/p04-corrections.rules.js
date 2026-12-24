// Corrections to P04 after an independent review (24 December 2026): the dead, the Light property,
// Exhaustion, first aid, Heavy weapons, Unarmed Strikes, Blindsight and grouped Initiative.
// Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { decide } from '../../src/ai/decide.js';
import { readableLog } from '../../src/log/readable.js';
import { applyOption, legalOptions, observe, RefusedOption } from '../../src/rules/fight.js';
import { afterFight, shortRest } from '../../src/rules/rest.js';
import { attack, calmly, changed, content, endTurn, fight, onTurnOf, strike, withDice, withDiceIn } from './arena.js';

const one = (events, type) => {
  const found = events.filter((event) => event.type === type);
  assert.equal(found.length, 1, `one "${type}" event, not ${found.length}`);
  return found[0];
};
const withCharacter = (id, build) => ({ ...content, characters: new Map([...content.characters, [id, build]]) });
const carrying = (copy, id, item, from = content) => {
  const { build, state } = copy.characters[id];
  copy.characters[id].state = engine.applyAction(build, state, from.catalog, { type: 'add_item', item, qty: 1 }).state;
};
const inOrder = (copy, ...ids) => {
  copy.encounter.order = ids;
  copy.encounter.turn = 0;
};
const dying = (copy, id) => Object.assign(copy.characters[id].state, { hp: { ...copy.characters[id].state.hp, current: 0 }, conditions: ['unconscious'] });

// --- the dead -------------------------------------------------------------------------------------

/** A level 1 Fighter with 1 Hit Point left, killed outright by a Critical Hit (page 17). */
function killedOutright(left, right, order) {
  const novice = structuredClone(content.characters.get('fighter'));
  novice.levels = [];
  const from = withCharacter('novice', novice);
  const start = onTurnOf(fight(left, right, { from }), 'berserker', (copy) => {
    copy.characters.novice.state.hp.current = 1;
    inOrder(copy, ...order);
  }, from);
  const { state } = strike(withDiceIn(from, start, [20, 19], [12, 11]), 'Greataxe', 'novice');
  assert.equal(state.characters.novice.state.dead, true);
  return endTurn(state).state;
}

test("someone killed outright doesn't trouble a shot from beside the body (p. 15)", () => {
  const state = killedOutright(['berserker C3', 'bandit C4'], ['novice D3', 'cleric H8'], ['berserker', 'bandit', 'novice', 'cleric']);
  assert.equal(one(strike(state, 'Light Crossbow', 'cleric').events, 'attack').mode, undefined);
});

test("someone killed outright doesn't help with Pack Tactics (p. 364)", () => {
  const state = killedOutright(['berserker C3'], ['novice D3', 'wolf C4'], ['berserker', 'wolf', 'novice']);
  assert.equal(one(strike(state, 'Bite', 'berserker').events, 'attack').mode, undefined);
});

// --- the Light property's extra attack ------------------------------------------------------------

/** Thalion with a Shortsword and a Scimitar, and the masteries named. */
function twoBlades(...masteries) {
  const dual = structuredClone(content.characters.get('thalion'));
  dual.choices['class:ranger#weapon_mastery'] = masteries;
  const from = withCharacter('dual', dual);
  return onTurnOf(fight(['dual C3'], ['berserker D3'], { from }), 'dual', (copy) => carrying(copy, 'dual', 'scimitar', from), from);
}
const lightExtras = (state) => legalOptions(state).filter(({ action }) => action.light_extra);

test('Nick: the extra attack takes no Bonus Action, and is offered after the last attack (p. 90)', () => {
  const { state } = strike(twoBlades('scimitar', 'shortsword'), 'Shortsword', 'berserker');
  const [nick, ...more] = lightExtras(state);
  assert.deepEqual([nick.action.attack, nick.cost, more], ['Scimitar', 'free', []]);
  const after = applyOption(state, nick).state;
  assert.equal(after.encounter.combatants[0].used.bonus_action, false);
  assert.deepEqual(lightExtras(after), []);
  assert.throws(() => applyOption(after, nick), RefusedOption);
});

test('without Nick it takes the Bonus Action, and comes once as well (p. 89)', () => {
  const { state } = strike(twoBlades('longbow', 'shortsword'), 'Shortsword', 'berserker');
  const [extra, ...more] = lightExtras(state);
  assert.deepEqual([extra.action.attack, extra.cost, more], ['Scimitar', 'bonus_action', []]);
  const after = applyOption(state, extra).state;
  assert.equal(after.encounter.combatants[0].used.bonus_action, true);
  assert.deepEqual(lightExtras(after), []);
});

test("the extra attack comes back on the creature's next turn", () => {
  const first = strike(twoBlades('scimitar', 'shortsword'), 'Shortsword', 'berserker').state;
  const again = onTurnOf(endTurn(endTurn(applyOption(first, lightExtras(first)[0]).state).state).state, 'dual');
  assert.equal(lightExtras(strike(again, 'Shortsword', 'berserker').state).length, 1);
});

test('the tactics take the Nick attack', () => {
  const { state } = strike(twoBlades('scimitar', 'shortsword'), 'Shortsword', 'berserker');
  const chosen = decide(state, content.profiles);
  assert.deepEqual([chosen.action.attack, chosen.action.light_extra], ['Scimitar', true]);
});

// --- Exhaustion -----------------------------------------------------------------------------------

/** What a Death Saving Throw with this face does to someone with this much Exhaustion. */
function deathSave(face, exhaustion) {
  const start = onTurnOf(fight(['berserker C3'], ['fighter D3', 'cleric H8']), 'berserker', (copy) => {
    dying(copy, 'fighter');
    copy.characters.fighter.state.exhaustion = exhaustion;
    inOrder(copy, 'berserker', 'fighter', 'cleric');
  });
  const { state, events } = endTurn(withDice(start, [20, face]));
  const { successes, failures } = state.characters.fighter.state.death_saves;
  return { result: [successes, failures], hp: state.characters.fighter.state.hp.current, event: one(events, 'death-save'), log: readableLog([...start.opening, ...events]) };
}

test('Exhaustion takes 2 for each level from a Death Saving Throw (pp. 180 and 181)', () => {
  assert.deepEqual(deathSave(10, 0).result, [1, 0]);
  assert.deepEqual(deathSave(10, 1).result, [0, 1]);
  assert.deepEqual(deathSave(13, 2).result, [0, 1]);
  assert.deepEqual(deathSave(14, 2).result, [1, 0]);
  const { event, log } = deathSave(10, 1);
  assert.deepEqual([event.d20, event.mods, event.total, event.success], [10, [{ source: 'Exhaustion', value: -2 }], 8, false]);
  assert.match(log, /Death Saving Throw, 10 - 2 \(Exhaustion\) = 8, failure/);
});

test('a 1 and a 20 on the die count as they are, whatever the Exhaustion (p. 18)', () => {
  assert.deepEqual(deathSave(1, 1).result, [0, 2]);
  assert.equal(deathSave(20, 3).hp, 1);
});

test('Exhaustion counts for the Death Saving Throws right after a fight too', () => {
  const start = changed(fight(['berserker C3'], ['fighter D3']), (copy) => {
    dying(copy, 'fighter');
    copy.characters.fighter.state.exhaustion = 2;
  });
  const party = afterFight(start, 'right');
  let told = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const rest = shortRest(party, content.catalog, seed);
    let [failures, successes] = [0, 0];
    for (const { d20, total, success } of rest.events.filter(({ type }) => type === 'death-save')) {
      assert.equal(total, d20 - 4);
      assert.equal(success, d20 === 20 || (d20 > 1 && d20 - 4 >= 10));
      if (success) successes += 1;
      else failures += d20 === 1 ? 2 : 1;
      if (d20 >= 10 && !success) told += 1;
    }
    // What the events say is what happened.
    assert.equal(rest.party.fighter.state.dead, failures >= 3, `seed ${seed}: ${successes} successes, ${failures} failures`);
  }
  assert.ok(told, 'a roll of 10 to 13 that fails came up');
});

// --- first aid ------------------------------------------------------------------------------------

const firstAid = (options) => options.filter(({ action }) => action.type === 'help' && action.stabilize);
const beside = (at = 'D3', settings) => onTurnOf(fight(['berserker H8'], ['fighter C3', `cleric ${at}`], { changes: settings }), 'cleric', (copy) => {
  dying(copy, 'fighter');
  copy.characters.cleric.state.heroic_inspiration = false;
});

test('the Help action stabilizes on a DC 10 Medicine check (p. 18)', () => {
  const start = beside();
  const [option, ...more] = firstAid(legalOptions(start));
  assert.deepEqual([option.target, option.cost, more], ['fighter', 'action', []]);
  const needs = 10 - one(applyOption(start, option).events, 'check').mods.reduce((sum, { value }) => sum + value, 0);
  assert.equal(option.does.chance, (21 - needs) / 20);
  for (const [face, success] of [[needs, true], [needs - 1, false]]) {
    const { state, events } = applyOption(withDice(start, [20, face]), option);
    const check = one(events, 'check');
    assert.match(readableLog([...start.opening, { type: 'turn', round: 1, who: 'cleric' }, ...events]), /First aid at Fighter; Cleric Wisdom \(medicine\) check, .+ against DC 10/);
    assert.deepEqual([check.skill, check.dc, check.success], ['medicine', 10, success]);
    assert.equal(state.characters.fighter.state.stable, success);
    assert.equal(state.characters.fighter.state.hp.current, 0);
    assert.deepEqual(firstAid(legalOptions(state)), [], 'it took the action');
  }
});

test('first aid is only for the dying, and only from beside them (Q39)', () => {
  const stable = changed(beside(), (copy) => { copy.characters.fighter.state.stable = true; });
  const well = onTurnOf(fight(['berserker H8'], ['fighter C3', 'cleric D3']), 'cleric');
  for (const state of [stable, well, beside('E3')]) assert.deepEqual(firstAid(legalOptions(state)), []);
  assert.equal(firstAid(legalOptions(beside('E3', { 'firstAid.feet': 10 }))).length, 1);
});

// --- weapons that are too heavy, and none at all --------------------------------------------------

test('a Heavy weapon has Disadvantage below Strength 13, or Dexterity 13 for a ranged one (p. 89)', () => {
  // Strength 9 and Dexterity 12, against the Fighter's Strength 17 and the Ranger's Dexterity 17.
  const swing = (who, weapon, name, at) => {
    const start = onTurnOf(fight([`${who} C3`], [`berserker ${at}`]), who, (copy) => {
      carrying(copy, who, weapon);
      // A Two-Handed weapon needs the hand that a Shield takes.
      for (const thing of copy.characters[who].state.inventory) if (thing.item === 'shield') thing.equipped = false;
    });
    return one(strike(withDice(start, [20, 18], [20, 17]), name, 'berserker').events, 'attack');
  };
  const weak = swing('comparison-cleric', 'greatsword', 'Greatsword', 'D3');
  assert.equal(weak.mode, 'disadvantage');
  assert.match(weak.why.join(), /Greatsword is Heavy, and .+'s Strength is below 13/);
  assert.equal(swing('comparison-cleric', 'longbow', 'Longbow', 'H3').mode, 'disadvantage');
  assert.equal(swing('comparison-cleric', 'mace', 'Mace', 'D3').mode, undefined);
  assert.equal(swing('fighter', 'greatsword', 'Greatsword', 'D3').mode, undefined);
  assert.equal(swing('ranger', 'longbow', 'Longbow', 'H3').mode, undefined);
});

test('a monster can make an Unarmed Strike with the Attack action (pp. 177, 190 and 256)', () => {
  const start = onTurnOf(fight(['berserker C3'], ['bandit D3']), 'berserker');
  const { events } = strike(withDice(start, [20, 15]), 'Unarmed Strike', 'bandit');
  // Strength 16 and a Proficiency Bonus of 2.
  assert.equal(one(events, 'attack').total, 15 + 5);
  assert.deepEqual(one(events, 'damage').parts.map(({ type, total }) => [type, total]), [['bludgeoning', 4]]);
});

test("an Unarmed Strike isn't one of a Multiattack's attacks (p. 256)", () => {
  const start = onTurnOf(fight(['bandit-captain C3'], ['berserker D3']), 'bandit-captain');
  const names = (state) => legalOptions(state).filter(({ action }) => action.type === 'attack').map(({ action }) => action.attack);
  assert.ok(names(start).includes('Unarmed Strike'));
  assert.ok(!names(calmly(start, attack(start, 'Scimitar', 'berserker')).state).includes('Unarmed Strike'));
  assert.ok(!names(calmly(start, attack(start, 'Unarmed Strike', 'berserker')).state).includes('Scimitar'));
});

test('empty hands can still strike, and the tactics prefer a weapon to a fist', () => {
  const start = onTurnOf(fight(['berserker C3'], ['fighter D3']), 'berserker');
  assert.equal(decide(start, content.profiles).action.attack, 'Greataxe');
  const empty = changed(start, (copy) => { copy.dropped = ['berserker']; });
  const attacks = legalOptions(empty).filter(({ action }) => action.type === 'attack').map(({ action }) => action.attack);
  assert.deepEqual(attacks, ['Unarmed Strike']);
});

// --- what is seen and told ------------------------------------------------------------------------

test('Blindsight sees the Invisible, and sees without eyes (p. 177)', () => {
  const seen = (viewer, target, change) =>
    observe(onTurnOf(fight([`${viewer} C3`], [target]), viewer, change), 'left').creatures.find(({ side }) => side === 'right').seen;
  const invisible = (_, get) => get('bandit').conditions.push('invisible');
  // Animated Armor has Blindsight 60 feet.
  assert.equal(seen('animated-armor', 'bandit E3', invisible), true);
  assert.equal(seen('animated-armor', 'bandit Q3', invisible), false);
  assert.equal(seen('berserker', 'bandit E3', invisible), false);
  const blinded = (id) => (_, get) => get(id).conditions.push('blinded');
  assert.equal(seen('berserker', 'bandit E3', blinded('berserker')), false);
});

test('1 damage halved to 0 is Resistance, not Immunity (p. 17)', () => {
  const hurt = (defenses) => {
    const weak = structuredClone(content.catalog.monsters.bandit);
    weak.actions[0].attack.damage = [{ average: 1, dice: null, bonus: 1, type: 'slashing' }];
    const target = { ...content.catalog.monsters.berserker, ...defenses };
    const from = { ...content, catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, bandit: weak, berserker: target } } };
    const start = onTurnOf(fight(['bandit C3'], ['berserker D3'], { from }), 'bandit', () => {}, from);
    const { events } = strike(withDiceIn(from, start, [20, 15]), 'Scimitar', 'berserker');
    return [one(events, 'hp').parts[0].because, readableLog([...start.opening, ...events])];
  };
  const [because, log] = hurt({ resistances: ['slashing'] });
  assert.equal(because, 'Resistance');
  assert.match(log, /Resistance makes 1 slashing into 0/);
  assert.equal(hurt({ immunities: ['slashing'] })[0], 'Immunity');
  assert.equal(hurt({ vulnerabilities: ['slashing'] })[0], 'Vulnerability');
  assert.equal(hurt({})[0], undefined);
});

test('grouped Initiative is one roll for each side of identical creatures (p. 13)', () => {
  const rolls = Array.from({ length: 20 }, (_, seed) =>
    fight(['bandit C3', 'bandit C5'], ['bandit M3', 'bandit M5'], { seed, changes: { 'initiative.groups': true } }).encounter.combatants.map((c) => c.initiative));
  for (const [a, b, c, d] of rolls) assert.deepEqual([a, c], [b, d]);
  assert.ok(rolls.some(([a, , c]) => a !== c));
});
