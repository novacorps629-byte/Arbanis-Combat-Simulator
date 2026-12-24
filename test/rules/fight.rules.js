// The five functions of src/rules/fight.js, and the rules of P04 through them.
//
// Needs the engine: npm run engine:install, npm run engine:build, npm run test:rules.
// Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, isOver, legalOptions, observe, RefusedOption, restoreFight, whoDecides, whyNot } from '../../src/rules/fight.js';
import { attack, calmly, changed, content, endTurn, fight, frozen, onTurnOf, play, simple, strike, withDice } from './arena.js';
import { catalog as trialCatalog, PARTY } from '../engine-trial/fight.js';

const only = (events, type) => events.filter((event) => event.type === type);
const one = (events, type) => {
  const found = only(events, type);
  assert.equal(found.length, 1, `one "${type}" event, not ${found.length}`);
  return found[0];
};
const faces = (sides) => Array.from({ length: sides }, (_, i) => i + 1);
const names = (options) => options.map((o) => o.label);

// --- attack rolls -------------------------------------------------------------------------------

// The Goblin Boss has AC 17.
const boss = () => onTurnOf(fight(['bandit C3'], ['goblin-boss D3']), 'bandit');
const restrained = (_, get) => get('goblin-boss').conditions.push('restrained');
const poisoned = (_, get) => get('bandit').conditions.push('poisoned');

test('a Bandit hits AC 17 on 7 of the 20 faces: 35 percent', () => {
  const state = boss();
  const hits = faces(20).filter((d20) => {
    const { events } = strike(withDice(state, [20, d20]), 'Scimitar', 'goblin-boss');
    const roll = one(events, 'attack');
    assert.deepEqual([roll.dice, roll.total, roll.ac], [[d20], d20 + 3, 17]);
    return roll.hit;
  });
  assert.equal(hits.length, 7);
});

test('with Advantage it hits on 231 of the 400 pairs: 57.75 percent', () => {
  const option = attack(changed(boss(), restrained), 'Scimitar', 'goblin-boss');
  const state = changed(boss(), restrained);
  let hits = 0;
  for (const a of faces(20)) {
    for (const b of faces(20)) {
      const roll = one(applyOption(withDice(state, [20, a], [20, b]), option).events, 'attack');
      assert.deepEqual([roll.dice, roll.mode], [[a, b], 'advantage']);
      if (roll.hit) hits++;
    }
  }
  assert.equal(hits, 231);
});

test('Advantage and Disadvantage together roll one die, however many there are of each (p. 8)', () => {
  const both = changed(boss(), (copy, get) => {
    restrained(copy, get);
    get('goblin-boss').conditions.push('stunned');
    poisoned(copy, get);
  });
  const roll = one(strike(both, 'Scimitar', 'goblin-boss').events, 'attack');
  assert.equal(roll.dice.length, 1);
  assert.equal(roll.mode, undefined);
  assert.equal(roll.why.length, 3);

  const worse = one(strike(withDice(changed(boss(), poisoned), [20, 19], [20, 4]), 'Scimitar', 'goblin-boss').events, 'attack');
  assert.deepEqual([worse.dice, worse.mode, worse.d20], [[19, 4], 'disadvantage', 4]);
});

test('a Critical Hit doubles all the dice and no modifiers (p. 16)', () => {
  const { events } = strike(withDice(boss(), [20, 20], [6, 2], [6, 5]), 'Scimitar', 'goblin-boss');
  assert.equal(one(events, 'attack').critical, true);
  const [part] = one(events, 'damage').parts;
  assert.deepEqual([part.dice, part.mods.map((m) => m.value), part.total], [[2, 5], [1], 8]);
  assert.deepEqual([one(events, 'hp').from, one(events, 'hp').to], [21, 13]);
});

test('a natural 20 always hits and a natural 1 always misses (p. 18)', () => {
  const easy = changed(onTurnOf(fight(['berserker C3'], ['zombie D3']), 'berserker'), () => {});
  const miss = one(strike(withDice(easy, [20, 1]), 'Greataxe', 'zombie').events, 'attack');
  assert.deepEqual([miss.hit, miss.automaticMiss, miss.total], [false, true, 6]);
});

// --- three traits the engine had only as text -----------------------------------------------------

test("a goblin's extra 1d4 counts only on a hit with Advantage, and a Critical Hit doubles it (p. 290)", () => {
  const start = onTurnOf(fight(['goblin-warrior C3'], ['berserker D3']), 'goblin-warrior');
  const plain = one(strike(withDice(start, [20, 15]), 'Scimitar', 'berserker').events, 'damage');
  assert.deepEqual(plain.parts.map((p) => p.formula), ['1d6']);

  const easy = changed(start, (_, get) => get('berserker').conditions.push('restrained'));
  const more = one(strike(withDice(easy, [20, 15], [20, 3]), 'Scimitar', 'berserker').events, 'damage');
  assert.deepEqual(more.parts.map((p) => [p.formula, p.dice.length]), [['1d6', 1], ['1d4', 1]]);
  assert.match(more.parts[1].because, /Advantage/);

  const crit = one(strike(withDice(easy, [20, 20], [20, 3]), 'Scimitar', 'berserker').events, 'damage');
  assert.deepEqual(crit.parts.map((p) => [p.dice.length, p.mods.length]), [[2, 1], [2, 0]]);

  // Advantage that Disadvantage cancels isn't Advantage.
  const cancelled = changed(easy, (_, get) => get('goblin-warrior').conditions.push('poisoned'));
  assert.equal(one(strike(withDice(cancelled, [20, 15]), 'Scimitar', 'berserker').events, 'damage').parts.length, 1);
});

test('the Berserker has Advantage on attacks and saves only while Bloodied (p. 263)', () => {
  const start = onTurnOf(fight(['berserker C3'], ['goblin-boss D3']), 'berserker');
  for (const [hp, mode] of [[34, undefined], [33, 'advantage']]) {
    const state = changed(start, (_, get) => {
      get('berserker').hp = hp;
    });
    assert.equal(one(strike(state, 'Greataxe', 'goblin-boss').events, 'attack').mode, mode, `${hp} HP`);

    const grabbed = onTurnOf(state, 'goblin-boss');
    const grapple = legalOptions(grabbed).find((o) => o.action.option === 'grapple');
    const save = one(applyOption(grabbed, grapple).events, 'save');
    assert.deepEqual([save.who, save.mode, save.cause], ['berserker', mode, 'Grapple']);
  }
});

test('Undead Fortitude: DC 5 plus the damage taken, and 1 Hit Point on a success (p. 343)', () => {
  const start = onTurnOf(fight(['berserker C3'], ['zombie D3']), 'berserker', (_, get) => {
    get('zombie').hp = 6;
  });
  const hit = (d12, save) => strike(withDice(start, [20, 10], [12, d12], [20, save]), 'Greataxe', 'zombie');

  // 4 + 3 = 7 damage, so DC 12, and the Zombie adds 3.
  const lives = hit(4, 9);
  const save = one(lives.events, 'save');
  assert.deepEqual([save.dc, save.total, save.success, save.cause], [12, 12, true, 'Undead Fortitude']);
  assert.equal(one(lives.events, 'hp').to, 1);
  assert.equal(isOver(lives.state).over, false);

  const dies = hit(4, 8);
  assert.equal(one(dies.events, 'save').success, false);
  assert.deepEqual(isOver(dies.state), { over: true, winner: 'left', reason: 'beaten', rounds: 1 });

  const critical = strike(withDice(start, [20, 20]), 'Greataxe', 'zombie');
  assert.equal(only(critical.events, 'save').length, 0);
  assert.equal(isOver(critical.state).over, true);

  // No save when it stays above 0.
  const healthy = changed(start, (_, get) => {
    get('zombie').hp = 15;
  });
  assert.equal(only(strike(withDice(healthy, [20, 10], [12, 4]), 'Greataxe', 'zombie').events, 'save').length, 0);
});

test('Radiant damage leaves no Undead Fortitude save', () => {
  const start = onTurnOf(fight(['cleric C3'], ['zombie D3']), 'cleric', (_, get) => {
    get('zombie').hp = 1;
  });
  const flame = legalOptions(start).find((o) => o.action.spell === 'sacred-flame');
  assert.ok(flame, 'the Cleric knows Sacred Flame');
  const { events, state } = applyOption(withDice(start, [20, 1]), flame);
  assert.deepEqual(only(events, 'save').map((e) => e.cause), ['Sacred Flame']);
  assert.equal(isOver(state).winner, 'left');
});

test('D31: any Radiant damage in a hit stops Undead Fortitude, whatever else is in it', () => {
  const saves = (type) => {
    const holy = structuredClone(content.catalog.monsters.berserker);
    holy.actions[0].attack.damage.push({ average: 1, dice: null, bonus: 1, type });
    const from = { ...content, catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, berserker: holy } } };
    const start = onTurnOf(fight(['berserker C3'], ['zombie D3'], { from }), 'berserker', () => {}, from);
    const state = changed(start, (copy, get) => {
      get('zombie').hp = 1;
      copy.rng.fight = withDice(boss(), [20, 12]).rng.fight;
    }, from);
    return only(strike(state, 'Greataxe', 'zombie').events, 'save').length;
  };
  assert.equal(saves('fire'), 1);
  assert.equal(saves('radiant'), 0);
});

// --- damage, dropping to 0 and dying ----------------------------------------------------------------

test('Temporary Hit Points go first, and Resistance halves before that, rounded down (pp. 17-18)', () => {
  const special = structuredClone(content.catalog.monsters.bandit);
  special.resistances = ['slashing'];
  const from = { ...content, catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, bandit: special } } };
  const start = onTurnOf(
    fight(['berserker C3'], ['bandit D3'], { from }),
    'berserker',
    (_, get) => {
      get('bandit').temp_hp = 3;
    },
    from,
  );
  let state = start;
  let events = [];
  // The first hit that isn't a Critical Hit: try different dice until there is one.
  for (let a = 1; !events.some((e) => e.type === 'damage' && !e.critical); a++) {
    state = changed(start, (copy) => {
      copy.rng.fight.a = a;
    }, from);
    events = strike(state, 'Greataxe', 'bandit').events;
  }
  const rolled = one(events, 'damage').total;
  const hp = one(events, 'hp');
  const taken = Math.floor(rolled / 2);
  assert.deepEqual(hp.parts, [{ type: 'slashing', amount: rolled, taken, because: 'Resistance' }]);
  assert.equal(hp.temporary, Math.min(3, taken) || undefined);
  assert.equal(hp.to, 11 - Math.max(0, taken - 3));
});

test('a creature dies at 0 Hit Points and a character starts Death Saving Throws (p. 17)', () => {
  const start = onTurnOf(fight(['berserker C3'], ['fighter D3', 'cleric H8']), 'berserker');
  const near = changed(start, (copy) => {
    copy.characters.fighter.state.hp.current = 1;
    // The Fighter is next, so its save is the first roll after the Berserker's turn.
    copy.encounter.order = ['berserker', 'fighter', 'cleric'];
    copy.encounter.turn = 0;
  });
  const { state, events } = strike(withDice(near, [20, 19], [12, 3]), 'Greataxe', 'fighter');
  assert.equal(one(events, 'status').status, 'down');
  assert.equal(isOver(state).over, false);
  assert.ok(!legalOptions(state).some((o) => o.target === 'fighter'), 'D15: the fallen are left alone');

  const saves = (...dice) => {
    const next = endTurn(withDice(state, ...dice));
    return { ...next, roll: one(next.events, 'death-save') };
  };
  assert.deepEqual([saves([20, 10]).roll.who, saves([20, 10]).roll.success, saves([20, 9]).roll.success], ['fighter', true, false]);
  assert.equal(saves([20, 9]).state.characters.fighter.state.death_saves.failures, 1);
  assert.equal(saves([20, 1]).state.characters.fighter.state.death_saves.failures, 2);
  assert.equal(saves([20, 20]).state.characters.fighter.state.hp.current, 1);
  // Someone at 0 Hit Points can only end their turn.
  assert.deepEqual(names(legalOptions(saves([20, 10]).state)), ['End the turn']);
});

test('D15: spells leave the fallen alone too', () => {
  const start = onTurnOf(fight(['cultist-fanatic C3'], ['fighter D3', 'cleric E3']), 'cultist-fanatic');
  const holds = (state) => legalOptions(state).filter((o) => o.action.spell === 'hold-person').map((o) => o.target).sort();
  assert.deepEqual(holds(start), ['cleric', 'fighter']);
  const fallen = (copy) => {
    Object.assign(copy.characters.fighter.state, { conditions: ['unconscious'] });
    copy.characters.fighter.state.hp.current = 0;
  };
  assert.deepEqual(holds(changed(start, fallen)), ['cleric']);
  const ruthless = changed(start, (copy) => {
    fallen(copy);
    copy.settings.attackDowned = true;
  });
  assert.deepEqual(holds(ruthless), ['cleric', 'fighter']);
});

test('a "Melee or Ranged" attack can be thrown, with Disadvantage past its normal range (p. 15)', () => {
  const at = (square) => {
    const state = onTurnOf(fight(['guard C3'], [`berserker ${square}`]), 'guard');
    const found = legalOptions(state).filter((o) => o.action.type === 'attack' && o.target === 'berserker');
    return found.map((o) => [Boolean(o.action.thrown), applyOption(state, o).events.find((e) => e.type === 'attack').mode]);
  };
  // The Guard's Spear reaches 5 feet and is thrown 20 feet, or 60 with Disadvantage.
  assert.deepEqual(at('F3'), [[true, undefined]]);
  assert.deepEqual(at('J3'), [[true, 'disadvantage']]);
  assert.deepEqual(at('P3'), []);
});

test('D15: with the setting on, the fallen can be attacked, and a hit from 5 feet is 2 failures', () => {
  const start = fight(['berserker C3'], ['fighter D3', 'cleric H8'], { options: { attackDowned: true } });
  const state = onTurnOf(start, 'berserker', (copy) => {
    Object.assign(copy.characters.fighter.state, { conditions: ['unconscious'] });
    copy.characters.fighter.state.hp.current = 0;
  });
  const { state: after, events } = strike(withDice(state, [20, 18], [20, 17], [12, 1]), 'Greataxe', 'fighter');
  assert.equal(one(events, 'attack').critical, true);
  assert.equal(after.characters.fighter.state.death_saves.failures, 2);
});

// --- Initiative and turns -----------------------------------------------------------------------------

test('D16: every creature rolls its own Initiative, and the setting gives the SRD way (p. 13)', () => {
  const six = ['bandit C1', 'bandit C2', 'bandit C3', 'bandit C4', 'bandit C5', 'bandit C6'];
  const own = fight(six, ['tough H3', 'tough H5']);
  const rolls = only(own.opening, 'initiative');
  assert.equal(rolls.length, 8);
  assert.ok(rolls.every(({ dice }) => dice.length === 1));
  assert.ok(new Set(rolls.slice(0, 6).map(({ total }) => total)).size > 1);
  const totals = own.encounter.order.map((id) => rolls.find(({ who }) => who === id).total);
  assert.deepEqual(totals, totals.toSorted((a, b) => b - a));

  const shared = fight(six, ['tough H3', 'tough H5'], { changes: { 'initiative.groups': true } });
  const counts = shared.encounter.combatants.map(({ initiative }) => initiative);
  assert.equal(new Set(counts.slice(0, 6)).size, 1);
  assert.equal(only(shared.opening, 'initiative').length, 2);
});

test('a turn has one action, one move that can be split, and gives them back next turn (p. 14)', () => {
  let state = onTurnOf(fight(['bandit C3'], ['berserker F3']), 'bandit');
  const move = (to) => legalOptions(state).find((o) => o.to === to);
  assert.equal(move('E3').feet, 10);
  assert.equal(move('F3'), undefined, 'the Berserker is there');
  assert.equal(move('J3'), undefined, 'out of reach');
  state = applyOption(state, move('E3')).state;
  state = strike(withDice(state, [20, 2]), 'Scimitar', 'berserker').state;
  assert.ok(!legalOptions(state).some((o) => o.kind === 'attack' || o.id === 'action:dash'));
  assert.equal(Math.max(...legalOptions(state).filter((o) => o.to).map((o) => o.feet)), 20);
  state = calmly(state, move('D3')).state;
  state = endTurn(endTurn(state).state).state;
  assert.equal(whoDecides(state), 'bandit');
  assert.ok(legalOptions(state).some((o) => o.id === 'action:dash'));
});

test('D17: a fight that is still going after the last round is a draw', () => {
  const start = fight(['bandit A1'], ['bandit T12'], { limits: { maxRounds: 3 } });
  const { state, events } = play(start, (options) => options.at(-1));
  assert.deepEqual(isOver(state), { over: true, winner: null, reason: 'rounds', rounds: 3 });
  assert.equal(only(events, 'turn').length, 6);
  assert.deepEqual(legalOptions(state), []);
  assert.throws(() => applyOption(state, { action: { type: 'next_turn' } }), RefusedOption);
  assert.equal(fight(['bandit A1'], ['bandit T12']).settings['limits.maxRounds'], 30);
});

// --- Multiattack --------------------------------------------------------------------------------------

const attacksOf = (state) =>
  [...new Set(legalOptions(state).filter((o) => o.kind === 'attack').map((o) => o.action.attack ?? o.action.option))].sort();

test('Multiattack: a Bandit Captain mixes its weapons, and a Veteran keeps to one (D32)', () => {
  const captain = onTurnOf(fight(['bandit-captain C3'], ['berserker D3']), 'bandit-captain');
  assert.deepEqual(attacksOf(captain), ['Pistol', 'Scimitar', 'Unarmed Strike', 'grapple', 'shove']);
  const second = strike(captain, 'Scimitar', 'berserker').state;
  assert.deepEqual(attacksOf(second), ['Pistol', 'Scimitar']);
  assert.deepEqual(attacksOf(strike(second, 'Pistol', 'berserker').state), []);

  const veteran = (changes) =>
    strike(onTurnOf(fight(['warrior-veteran C3'], ['berserker D3'], { changes }), 'warrior-veteran'), 'Greatsword', 'berserker').state;
  assert.deepEqual(attacksOf(veteran()), ['Greatsword']);
  assert.deepEqual(attacksOf(veteran({ 'multiattack.either': 'mixed' })), ['Greatsword', 'Heavy Crossbow']);
  const [why] = whyNot(veteran(), { action: { type: 'attack', id: 'warrior-veteran', target: 'berserker', attack: 'Heavy Crossbow' } });
  assert.match(why, /Multiattack doesn't allow Heavy Crossbow after Greatsword/);
});

test('a grapple is the whole action of a creature with Multiattack', () => {
  const state = onTurnOf(fight(['bandit-captain C3'], ['bandit D3']), 'bandit-captain');
  const grapple = legalOptions(state).find((o) => o.action.option === 'grapple');
  assert.deepEqual(attacksOf(applyOption(state, grapple).state), []);
});

// --- what can't be asked for ----------------------------------------------------------------------------

test('an option that breaks a rule is refused with the reason, and changes nothing', () => {
  const state = frozen(onTurnOf(fight(['bandit C3', 'bandit C4'], ['berserker K3']), 'bandit-1'));
  const refused = (action, reason) => {
    assert.throws(() => applyOption(state, { action }), (error) => {
      assert.ok(error instanceof RefusedOption, error.stack);
      assert.match(error.message, reason);
      return true;
    });
    assert.match(whyNot(state, { action }).join(' '), reason);
  };
  const swing = { type: 'attack', id: 'bandit-1', target: 'berserker', attack: 'Scimitar' };
  refused(swing, /5|reach|away/);
  refused({ ...swing, attack: 'Light Crossbow', mode: 'advantage' }, /can't set "mode"/);
  refused({ ...swing, force: true }, /can't set "force"/);
  refused({ ...swing, target: 'bandit-2' }, /side/);
  refused({ ...swing, target: 'nobody' }, /no creature called "nobody"/);
  refused({ ...swing, id: 'berserker', target: 'bandit-1' }, /turn/);
  refused({ type: 'damage', id: 'berserker', amount: 50 }, /isn't something a creature can do/);
  refused({ type: 'decide', use: true }, /nothing to choose/);
  refused({ type: 'move', id: 'bandit-1', path: [{ x: 9, y: 9 }] }, /./);
  assert.throws(() => applyOption(state, {}), TypeError);
});

test('settings, maps and creatures that do not exist are named', () => {
  assert.throws(() => fight(['bandit C3'], ['bandit D3'], { changes: { nonsense: 1 } }), /nonsense/);
  assert.throws(() => fight(['bandit C3'], ['bandit D3'], { changes: { attackDowned: 'yes' } }), /attackDowned/);
  assert.throws(() => fight(['bandit C3'], ['bandit D3'], { map: 'nowhere' }), /nowhere/);
  assert.throws(() => fight(['dragonborn C3'], ['bandit D3']), /dragonborn/);
  const sides = [{ name: 'a', members: [{ use: 'bandit', at: 'C3', carry: { torch: 1 } }] }, { name: 'b', members: [{ use: 'tough', at: 'D3' }] }];
  assert.throws(() => createFight({ id: 'x', map: 'open-field-20x12', sides }, content, 1), /can't carry/);
});

// --- choices after a roll ---------------------------------------------------------------------------------

test('a Reaction stops the fight for an answer, through the same two functions', () => {
  const from = { ...content, catalog: trialCatalog, characters: new Map([['wizard', PARTY.wizard]]) };
  const start = onTurnOf(fight(['berserker C3'], ['wizard D3'], { from }), 'berserker', () => {}, from);
  let asked;
  for (let a = 1; !asked?.state.encounter.pending; a++) {
    const dice = (copy) => {
      copy.rng.fight.a = a;
    };
    asked = strike(changed(start, dice, from), 'Greataxe', 'wizard');
  }
  assert.equal(whoDecides(asked.state), 'wizard');
  assert.deepEqual(asked.events.map((e) => e.type), ['choice']);
  assert.match(whyNot(asked.state, { action: { type: 'next_turn' } })[0], /has to choose first/);
  assert.equal(observe(asked.state, 'left').choice, null);
  assert.ok(observe(asked.state, 'right').choice);

  // The choice can be saved and answered later.
  const saved = restoreFight(JSON.parse(JSON.stringify(asked.state)), from);
  const [yes, no] = legalOptions(saved);
  const used = applyOption(saved, yes).events;
  const roll = one(used, 'attack');
  assert.match(roll.reroll.cause, /Hagstone/i);
  assert.equal(roll.dice.length, 2);
  assert.equal(roll.d20, Math.min(...roll.dice));
  assert.equal(only(used, 'unexplained-dice').length, 0);
  assert.equal(one(applyOption(saved, no).events, 'attack').hit, true);
});

// --- the state ----------------------------------------------------------------------------------------------

test('the state is plain JSON: a fight saved after every step goes on the same', () => {
  const make = () => fight(['bandit C3', 'goblin-warrior C5', 'zombie C7'], ['berserker H4', 'fighter H6'], { seed: 11 });
  const straight = play(make(), simple);
  let state = make();
  const events = [...state.opening];
  while (!isOver(state).over) {
    state = restoreFight(JSON.parse(JSON.stringify(state)), content);
    const done = applyOption(state, simple(legalOptions(state), state));
    events.push(...done.events);
    state = done.state;
  }
  assert.deepEqual(events, straight.events);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), JSON.parse(JSON.stringify(straight.state)));
  assert.throws(() => legalOptions(JSON.parse(JSON.stringify(state = make()))), /restoreFight/);
});

test('a saved fight is refused when the rules have changed since', () => {
  const saved = JSON.parse(JSON.stringify(fight(['bandit C3'], ['bandit D3'])));
  saved.rules['srd-corrections'] = '0.9';
  assert.throws(() => restoreFight(saved, content), /version 0\.9 .*srd-corrections/);
});

test('the same seed gives the same fight, and another seed another', () => {
  const run = (seed) => play(fight(['bandit C3', 'bandit C5'], ['tough H4'], { seed }), simple).events;
  assert.deepEqual(run(5), run(5));
  assert.notDeepEqual(run(5), run(6));
});

// --- every option works, and every die is explained -----------------------------------------------------------

test('every listed option can be taken, never changes the state it came from, and explains its dice', () => {
  const fights = [
    fight(['bandit C3', 'goblin-boss C5', 'warrior-veteran D7'], ['fighter F4', 'cleric G6', 'ranger H8'], { seed: 3 }),
    fight(['goblin-warrior C3', 'zombie D4', 'animated-armor C6', 'cultist-fanatic D8'], ['berserker F4', 'bandit-captain F6'], { seed: 4, map: 'light-woodland-16x12' }),
  ];
  let taken = 0;
  let pick = 0;
  const kinds = new Set();
  for (let state of fights) {
    for (let step = 0; step < 45 && !isOver(state).over; step++) {
      const options = legalOptions(frozen(state));
      assert.equal(new Set(options.map(({ id }) => id)).size, options.length, 'each option has its own id');
      const results = options.map((option, i) => {
        kinds.add(option.kind);
        // Of the many squares to move to, one in five is enough.
        if (option.to && i % 5) return null;
        taken++;
        const result = applyOption(state, option);
        const { events } = result;
        for (const e of events) {
          assert.notEqual(e.type, 'unexplained-dice', JSON.stringify([option, events]));
          if (e.mods && e.dice?.length) {
            assert.equal(e.mods.reduce((sum, m) => sum + m.value, e.d20), e.total, JSON.stringify(e));
            assert.ok(!e.mods.some((m) => m.source === 'other effects'), JSON.stringify(e));
          }
        }
        if (option.to) {
          // However often it stops to ask, a move goes all the way if nobody reacts.
          const moves = only(calmly(state, option).events, 'move').filter((e) => e.who === option.who);
          assert.equal(moves.reduce((sum, e) => sum + e.feet, 0), option.feet);
          assert.equal(moves.at(-1).to, option.to);
        }
        return result;
      });
      // Attacks and spells first, then a walk about.
      const good = results.filter((r, i) => r && ['attack', 'spell', 'ability', 'feature', 'choice', 'reaction'].includes(options[i].kind));
      const pool = good.length ? good : results.filter(Boolean);
      state = pool[pick++ % pool.length].state;
    }
  }
  assert.ok(taken > 1000, `${taken} options taken`);
  for (const kind of ['attack', 'action', 'move', 'spell', 'feature', 'reaction', 'end-turn']) assert.ok(kinds.has(kind), kind);
});

// --- what a side can know -------------------------------------------------------------------------------------

test('observe tells a side nothing it could not know', () => {
  const start = onTurnOf(fight(['bandit C3'], ['berserker D3', 'fighter E3']), 'bandit');
  const other = changed(start, (copy, get) => {
    get('berserker').hp = 40;
    copy.characters.fighter.state.hp.current = 20;
    copy.characters.fighter.state.inventory = [];
    copy.rng.fight.a = 1;
    copy.seed = 999;
  });
  // Different HP, gear and dice look the same from across the field.
  assert.deepEqual(observe(start, 'left'), observe(other, 'left'));
  assert.notDeepEqual(observe(start, 'right'), observe(other, 'right'));
  const seen = observe(start, 'left').creatures.find(({ id }) => id === 'berserker');
  for (const key of ['hp', 'max', 'ac', 'temporary']) assert.ok(!(key in seen), key);
  assert.throws(() => observe(start, 'nobody'), /nobody/);
});

test('a side learns from its attacks, and not where a hidden creature is', () => {
  const start = onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit');
  const seenBy = (state, side = 'left') => observe(state, side).creatures.find(({ id }) => id === 'berserker');
  const miss = strike(withDice(start, [20, 8]), 'Scimitar', 'berserker').state;
  assert.deepEqual([seenBy(miss).acAbove, seenBy(miss).acAtMost, seenBy(miss).damage], [11, null, 0]);
  const hit = strike(withDice(start, [20, 15], [6, 4]), 'Scimitar', 'berserker').state;
  assert.deepEqual([seenBy(hit).acAbove, seenBy(hit).acAtMost, seenBy(hit).damage], [null, 18, 5]);

  const hidden = changed(start, (_, get) => {
    get('berserker').hidden = 17;
    get('berserker').conditions.push('invisible');
  });
  assert.deepEqual([seenBy(hidden).at, seenBy(hidden).seen, seenBy(hidden).conditions], [null, false, []]);
  assert.equal(seenBy(hidden, 'right').at, 'D3');
  assert.ok(!legalOptions(hidden).some((o) => o.target === 'berserker'));
});
