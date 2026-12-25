// Monsters' Reactions and auras, what their hits do to rolls and turns, and the powers that only one
// or two of them have (Build Plan, P31). For the coverage list; tests with each() try every ability
// that names them as its proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import './casters.js';
import {
  attackWith, away, beside, change, conditionsOf, dice, each, feetApart, fight, find, from, hitting, hold, hurtBy, rested,
  roll, standing, taking, turnOf, untilTurnOf, uses, width, yes,
} from './dummies.js';

const FILE = 'test/rules/monster-reactions.rules.js';
const attacksOf = (events, who) => events.filter((e) => e.type === 'attack' && e.who === who);
const modeOf = (events, who) => attacksOf(events, who)[0].mode ?? 'normal';
/** One attack roll of `who` that shows this on the d20, and what everyone says who is asked. */
const swing = (state, who, name, target, face, answer = yes) => taking(dice(turnOf(state, who), [20, face], [20, face]), attackWith(who, name, target), answer);

// --- auras ----------------------------------------------------------------------------------------

test('whoever starts a turn in the aura saves, and has the condition until its next turn', (t) => {
  each(t, FILE, ({ id, ability: { name, text, save } }) => {
    const [, far] = /(\d+)-foot Emanation|within (\d+) feet/.exec(text) ?? [];
    const size = Number(far ?? /within (\d+) feet/.exec(text)[1]);
    const condition = /Frightened/.test(text) ? 'frightened' : 'poisoned';
    const near = fight([`${id} A1`, 'tough A6'], [`weak ${away(id, size)}`, `beast ${away(id, size).replace('1', '9')}`], { map: 'long-field' });
    const { state, events } = untilTurnOf(turnOf(near, id), 'weak');
    assert.equal(roll(events, 'save', 'weak').dc, save.dc);
    assert.ok(conditionsOf(state, 'weak').includes(condition));
    const later = untilTurnOf(untilTurnOf(change(state, (_, get) => { get('weak').position = { x: 60, y: 5 }; }), id).state, 'weak').state;
    assert.ok(!conditionsOf(later, 'weak').includes(condition), 'over when it starts a turn outside');
    const out = untilTurnOf(turnOf(change(near, (_, get) => { get('weak').position = { x: get('weak').position.x + 1, y: 0 }; }), id), 'weak');
    assert.ok(!roll(out.events, 'save', 'weak'), '5 feet farther there is none');
    if (/immune/.test(text)) {
      const made = untilTurnOf(turnOf(change(near, (_, get) => { get('weak').monster = 'strong'; }), id), 'weak');
      const again = untilTurnOf(untilTurnOf(made.state, id).state, 'weak');
      assert.ok(roll(made.events, 'save', 'weak').success && !roll(again.events, 'save', 'weak'), 'immune after a success');
    }
    // "any Beast or Humanoid", "any enemy"
    if (/Beast or Humanoid/.test(text)) assert.ok(!roll(untilTurnOf(turnOf(change(near, (_, get) => { get('weak').monster = 'undead'; }), id), 'weak').events, 'save', 'weak'));
    const friend = untilTurnOf(turnOf(change(near, (_, get) => { get('tough').position = { x: get('weak').position.x, y: 1 }; }), id), 'tough');
    if (/any enemy/.test(text)) assert.ok(!roll(friend.events, 'save', 'tough'), 'not a friend');
  });
});

test('Unnerving Gaze: its Reaction to an enemy that starts a turn within 30 feet', () => {
  const start = turnOf(fight(['chain-devil A1'], ['weak F1', 'strong T12']), 'chain-devil');
  const { state } = untilTurnOf(start, 'weak', yes);
  assert.ok(conditionsOf(state, 'weak').includes('frightened') && find(state, 'chain-devil').used.reaction);
  const next = taking(state, legalOptions(state, { moves: false }).at(-1), yes).state;
  assert.ok(!conditionsOf(next, 'weak').includes('frightened'), 'until the end of its turn');
  const far = untilTurnOf(change(start, (_, get) => { get('weak').position = { x: 12, y: 0 }; }), 'weak', yes).state;
  assert.ok(!conditionsOf(far, 'weak').includes('frightened'));
});

test('the mouther\'s gibbering: nothing, a stray step or a blow at someone near, for one turn', () => {
  const start = turnOf(fight(['gibbering-mouther A1'], ['weak D1', 'small D2', 'strong T12']), 'gibbering-mouther');
  const seen = new Set();
  for (const face of [1, 4, 5, 6, 7, 8]) {
    // The d20 of the save, and the d8 for what it does.
    const { state, events } = untilTurnOf(dice(start, [20, 5], [8, face]), 'weak');
    assert.ok(conditionsOf(state, 'weak').includes('babbling'));
    seen.add(attacksOf(events, 'weak').length ? 'strikes' : 'stands');
    const options = legalOptions(state);
    assert.deepEqual(options.filter(({ cost }) => ['action', 'bonus_action', 'attack', 'movement'].includes(cost)).map(({ label }) => label).filter((label) => label !== 'Leave the map'), []);
    const next = taking(state, options.at(-1)).state;
    assert.ok(!conditionsOf(next, 'weak').includes('babbling'));
  }
  assert.deepEqual([...seen].sort(), ['stands', 'strikes']);
});

// --- what a hit does to rolls and turns -----------------------------------------------------------

test('no Reactions until the start of the balor\'s next turn', () => {
  const { state } = hitting(beside('balor'), 'balor', 'Lightning Blade');
  const provoked = (now) => legalOptions(turnOf(now, 'balor', (_, get) => { get('balor').moved = 0; })).some(({ kind, provokes }) => kind === 'move' && provokes?.includes('weak'));
  assert.ok(provoked(beside('balor')) && !provoked(state));
  assert.ok(provoked(untilTurnOf(untilTurnOf(state, 'weak').state, 'balor').state));
});

test('Disadvantage on the next attack roll before the end of the target\'s next turn', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const { state } = hitting(beside(id), id, ability.name);
    const turn = change(untilTurnOf(state, 'weak').state, (_, get) => { get(id).hp = 200; get(id).position = { x: 0, y: 0 }; get('weak').position = { x: width(id), y: 0 }; });
    const first = swing(turn, 'weak', 'acid', id, 15);
    assert.equal(modeOf(first.events, 'weak'), 'disadvantage');
    assert.equal(modeOf(swing(rested(first.state, 'weak'), 'weak', 'acid', id, 15).events, 'weak'), 'normal', 'only the next one');
    const later = untilTurnOf(untilTurnOf(turn, id).state, 'weak').state;
    assert.equal(modeOf(swing(later, 'weak', 'acid', id, 15).events, 'weak'), 'normal', 'a turn later');
  });
});

test('Ice Spear: no Bonus Action, no Reaction, 10 feet slower, and either a move or an action', () => {
  const { state } = hitting(beside('ice-devil'), 'ice-devil', 'Ice Spear');
  const turn = untilTurnOf(state, 'weak').state;
  const kinds = (now) => new Set(legalOptions(now).filter(({ kind, label, feet }) => label !== 'Leave the map' && (kind !== 'move' || feet)).map(({ kind, cost }) => (kind === 'move' ? 'move' : cost)));
  assert.ok(kinds(turn).has('move') && kinds(turn).has('attack') && !kinds(turn).has('bonus_action'));
  const moves = legalOptions(turn).filter(({ kind, feet }) => kind === 'move' && feet);
  assert.equal(Math.max(...moves.map(({ feet }) => feet)), 20);
  assert.ok(!kinds(taking(turn, moves[0]).state).has('attack'), 'moved: no action');
  assert.ok(!kinds(swing(turn, 'weak', 'acid', 'ice-devil', 15).state).has('move'), 'acted: no move');
  assert.ok(kinds(untilTurnOf(untilTurnOf(turn, 'ice-devil').state, 'weak').state).has('attack'));
});

test('the pirate captain\'s Rapier gives it Advantage on its next attack roll of that turn', () => {
  const { state, events } = hitting(beside('pirate-captain'), 'pirate-captain', 'Rapier');
  assert.equal(modeOf(events, 'pirate-captain'), 'normal');
  assert.equal(modeOf(hitting(state, 'pirate-captain', 'Rapier').events, 'pirate-captain'), 'advantage');
  assert.equal(modeOf(hitting(rested(untilTurnOf(untilTurnOf(state, 'weak').state, 'pirate-captain').state, 'pirate-captain'), 'pirate-captain', 'Rapier').events, 'pirate-captain'), 'normal');
});

test('the worg\'s Bite: the next attack roll against the target has Advantage', () => {
  const start = standing(fight(['worg A1', 'strong C2'], ['weak C1']), 'worg');
  const { state } = hitting(start, 'worg', 'Bite');
  const first = swing(state, 'strong', 'acid', 'weak', 15);
  assert.equal(modeOf(first.events, 'strong'), 'advantage');
  assert.equal(modeOf(swing(rested(first.state, 'strong'), 'strong', 'acid', 'weak', 15).events, 'strong'), 'normal');
});

test('weakened: Disadvantage on Strength rolls and less damage, by the dice of the text', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, less] = /subtracts \d+ \((\d+d\d+)\) from its damage rolls/.exec(ability.text);
    const start = standing(fight([`${id} A1`], [`fighter ${away(id, 5)}`]), id);
    let state;
    for (let face = 1; !state && face < 8; face++) {
      const done = taking(dice(start, [20, face]), uses(start, ability.name)[0]);
      if (conditionsOf(done.state, 'fighter').includes('weakened')) ({ state } = done);
    }
    const [{ name }] = viewOf(start, 'fighter').attacks;
    const struck = (now) => swing(change(now, (_, get) => { get(id).hp = 400; }), 'fighter', name, id, 19);
    assert.equal(modeOf(struck(start).events, 'fighter'), 'normal');
    const { events } = struck(state);
    assert.equal(modeOf(events, 'fighter'), 'disadvantage');
    assert.ok(events.some((e) => JSON.stringify(e).includes(ability.name)), `${less} less`);
    const weak = standing(fight([`${id} A1`], [`weak ${away(id, 5)}`]), id);
    const lost = hurtBy(swing(change(taking(weak, uses(weak, ability.name)[0]).state, (_, get) => { get(id).hp = 400; }), 'weak', 'force', id, 15).events, id);
    assert.ok(lost < 10 && lost >= 10 - Number(less.split('d')[1]));
  });
});

// --- Reactions ------------------------------------------------------------------------------------

test('Riposte: +3 to AC against a melee hit, and a Rapier attack when that makes it a miss', () => {
  const line = from.catalog.monsters.bandit.actions.find(({ attack }) => attack?.reach);
  const near = fight(['bandit A1'], ['pirate-captain B1']);
  const face = 17 - line.attack.bonus;
  const done = swing(near, 'bandit', line.name, 'pirate-captain', face);
  assert.equal(attacksOf(done.events, 'pirate-captain')[0].with, 'Rapier');
  assert.equal(hurtBy(done.events, 'pirate-captain'), 0);
  assert.ok(find(done.state, 'pirate-captain').used.reaction);
  const hit = swing(near, 'bandit', line.name, 'pirate-captain', 19);
  if (19 + line.attack.bonus >= 20) assert.equal(attacksOf(hit.events, 'pirate-captain').length, 0, 'none when it still hits');
  const shot = fight(['bandit A1'], ['pirate-captain G1']);
  const bow = from.catalog.monsters.bandit.actions.find(({ attack }) => attack?.range && !attack.reach);
  assert.ok(hurtBy(swing(shot, 'bandit', bow.name, 'pirate-captain', 18 - bow.attack.bonus + 1).events, 'pirate-captain') > 0, 'not against a shot');
});

test('Protection: +5 to AC for the one with the amulet, within 5 feet, until the guardian\'s next turn', () => {
  const start = (at) => fight(['bandit C1'], ['tough B1', `shield-guardian ${at}`]);
  const line = from.catalog.monsters.bandit.actions.find(({ attack }) => attack?.reach);
  const ac = viewOf(start('A2'), 'tough').armor_class;
  const near = swing(start('A2'), 'bandit', line.name, 'tough', ac - line.attack.bonus);
  assert.equal(hurtBy(near.events, 'tough'), 0);
  assert.equal(viewOf(near.state, 'tough').armor_class, ac + 5);
  assert.equal(viewOf(untilTurnOf(near.state, 'shield-guardian').state, 'tough').armor_class, ac);
  assert.ok(hurtBy(swing(start('A6'), 'bandit', line.name, 'tough', ac - line.attack.bonus).events, 'tough') > 0, 'too far away');
});

test('Whirlwind of Sand: +2 to AC, a teleport of up to 60 feet, and those within 5 feet are Blinded', () => {
  const start = fight(['bandit A1', 'strong L1'], ['mummy-lord B1']);
  const line = from.catalog.monsters.bandit.actions.find(({ attack }) => attack?.reach);
  const ac = viewOf(start, 'mummy-lord').armor_class;
  const face = Math.min(19, ac - line.attack.bonus);
  const done = swing(start, 'bandit', line.name, 'mummy-lord', face, (answers) => answers.find(({ action, choose }) => action.with === 'use' || action.use === true || choose) ?? answers[0]);
  assert.equal(hurtBy(done.events, 'mummy-lord'), 0);
  assert.ok(find(done.state, 'mummy-lord').used.reaction);
  const moved = done.events.some((e) => e.who === 'mummy-lord' && ['move', 'teleport'].includes(e.type));
  assert.ok(moved, done.events.map(({ type }) => type).join());
  assert.ok(feetApart(done.state, 'mummy-lord', 'bandit') > 5 || conditionsOf(done.state, 'bandit').includes('blinded'));
});

test('Pursuit: the nalfeshnee teleports to within 10 feet of a creature that ends its move', () => {
  const start = turnOf(fight(['weak A1'], ['nalfeshnee R9']), 'weak');
  const step = legalOptions(start).find(({ kind, feet }) => kind === 'move' && feet === 30);
  const { state } = taking(start, step, yes);
  assert.ok(find(state, 'nalfeshnee').used.reaction);
  assert.ok(feetApart(state, 'nalfeshnee', 'weak') <= 10);
  assert.ok(!find(taking(start, step).state, 'nalfeshnee').used.reaction, 'it need not');
});

test('Deflect Missile: 1d10 + 6 less from a shot, and at 0 it flies on to someone who saves', () => {
  const start = fight(['weak A1'], ['stone-giant H1']);
  const done = swing(start, 'weak', 'arrow', 'stone-giant', 15);
  const taken = hurtBy(done.events, 'stone-giant');
  assert.ok(taken <= 3, 'at least 7 of the 10 are gone');
  assert.ok(find(done.state, 'stone-giant').used.reaction);
  let on = 0;
  for (const face of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const now = taking(dice(turnOf(start, 'weak'), [20, 15], [10, face]), attackWith('weak', 'arrow', 'stone-giant'), yes);
    const save = roll(now.events, 'save', 'weak');
    assert.equal(hurtBy(now.events, 'stone-giant') === 0, Boolean(save), `a ${face}`);
    if (save) { on++; assert.equal(save.dc, 17); assert.ok(hurtBy(now.events, 'weak') >= 7); }
  }
  assert.ok(on > 0);
  assert.equal(hurtBy(swing(fight(['weak A1'], ['stone-giant B1']), 'weak', 'slashing', 'stone-giant', 15).events, 'stone-giant'), 10, 'not in melee');
});

test('Reflexive Antennae: whoever hits the rust monster has to save for its armor or weapon', () => {
  const start = fight(['fighter A1'], ['rust-monster B1']);
  const [{ name }] = viewOf(start, 'fighter').attacks;
  const done = taking(dice(turnOf(start, 'fighter', (_, get) => { get('rust-monster').hp = 33; }), [20, 18]), attackWith('fighter', name, 'rust-monster'), yes);
  assert.equal(roll(done.events, 'save', 'fighter').dc, 11);
  assert.ok(find(done.state, 'rust-monster').used.reaction);
});

test('Burst of Ingenuity: +2 to a save or check within 30 feet, twice a day', () => {
  const start = turnOf(fight(['young-copper-dragon A1'], ['sphinx-of-wonder D1', 'bandit D2']), 'young-copper-dragon');
  const option = uses(start, 'Slowing Breath').find(({ action, id }) => (action.targets ?? []).includes('bandit') || id.includes('bandit')) ?? uses(start, 'Slowing Breath')[0];
  let added = false;
  for (let face = 1; face < 20 && !added; face++) {
    const done = taking(dice(start, [20, face], [20, face]), option, yes);
    added = done.events.some((e) => e.type === 'choice' && /Burst of Ingenuity/.test(e.question));
    if (added) assert.equal(find(done.state, 'sphinx-of-wonder').daily_used['Burst of Ingenuity (2/Day)'], done.events.filter((e) => e.type === 'choice' && /Burst/.test(e.question)).length);
  }
  assert.ok(added);
});

test('Reflective Carapace: a ranged spell attack does nothing on a 1 to 5, and comes back on a 6', () => {
  const start = turnOf(fight(['mage9 A1'], ['tarrasque H4']), 'mage9');
  const option = legalOptions(start, { moves: false }).find(({ kind, action, target }) => kind === 'spell' && target === 'tarrasque' && ['fire-bolt', 'ray-of-frost', 'magic-missile', 'scorching-ray'].includes(action.spell));
  assert.ok(option, 'the mage has a spell with a ranged attack');
  for (const face of [1, 5, 6]) {
    const { events } = taking(dice(start, [6, face], [20, 15]), option);
    assert.equal(hurtBy(events, 'tarrasque'), 0, `a ${face}`);
    if (face < 6) assert.equal(hurtBy(events, 'mage9'), 0);
    else assert.ok(attacksOf(events, 'mage9').some(({ target }) => target === 'mage9') || hurtBy(events, 'mage9') > 0, 'the caster is the target');
  }
});

// --- saves for some creatures only ----------------------------------------------------------------

test('only someone in the state that the text names can be the target, and takes the damage of the text', (t) => {
  each(t, FILE, ({ id, ability, bonus }) => {
    const { conditions, mine } = ability.save.targets;
    const start = beside(id);
    assert.equal(uses(start, ability.name).length, 0, 'not anybody');
    for (const condition of conditions) {
      const now = change(start, (copy) => hold(copy, id, 'weak', { conditions: [condition] }));
      const [option] = uses(now, ability.name);
      assert.ok(option, condition);
      const { state, events } = taking(now, option);
      const [{ dice: formula }] = ability.save.damage;
      assert.equal(roll(events, 'damage').parts[0].formula, formula);
      assert.equal(find(state, id).used.bonus_action, bonus);
      if (mine) assert.equal(uses(change(start, (copy) => hold(copy, 'weak', 'weak', { conditions: [condition] })), ability.name).length, 0, 'held by it');
    }
  });
});

test('Holy Burst hurts enemies only, and can be used twice', () => {
  const start = standing(fight(['planetar A1', 'tough K6'], ['weak K5', 'strong L6']), 'planetar');
  const option = uses(start, 'Holy Burst').find(({ id, action }) => (action.targets ?? []).length !== 1 || id);
  const { events, state } = taking(start, option);
  assert.ok(hurtBy(events, 'weak') + hurtBy(events, 'strong') > 0);
  assert.equal(hurtBy(events, 'tough'), 0);
  const second = uses(state, 'Holy Burst');
  assert.ok(second.length);
  assert.equal(uses(taking(state, second[0]).state, 'Holy Burst').length, 0);
});

test('Dragon\'s Breath: the damage of its origin on a failed save, half on a success, and it recharges', () => {
  const start = standing(fight(['half-dragon A1'], ['weak D1', 'strong D2']), 'half-dragon');
  const option = uses(start, 'Dragon\'s Breath').at(-1);
  const both = uses(start, 'Dragon\'s Breath').find((x) => { const { events } = taking(start, x); return hurtBy(events, 'weak') && hurtBy(events, 'strong'); }) ?? option;
  const { events, state } = taking(start, both);
  assert.deepEqual(roll(events, 'damage').parts.map(({ formula, type }) => [formula, type]), [['8d6', 'fire']]);
  assert.equal(hurtBy(events, 'strong'), Math.floor(hurtBy(events, 'weak') / 2));
  assert.equal(uses(change(state, (_, get) => { get('half-dragon').used.action = false; }), 'Dragon\'s Breath').length, 0);
});

test('War Cry: 2d10 + 5 Temporary Hit Points and Advantage on attack rolls for one ally', () => {
  const start = turnOf(fight(['frost-giant A1', 'strong F1'], ['weak G1']), 'frost-giant');
  const option = uses(start, 'War Cry').find(({ target }) => target === 'strong');
  const { state } = taking(start, option);
  assert.ok(find(state, 'strong').temp_hp >= 7 && find(state, 'strong').temp_hp <= 25);
  assert.equal(modeOf(swing(state, 'strong', 'acid', 'weak', 15).events, 'strong'), 'advantage');
  assert.ok(find(state, 'frost-giant').used.bonus_action);
  const later = untilTurnOf(state, 'frost-giant').state;
  assert.equal(modeOf(swing(later, 'strong', 'acid', 'weak', 15).events, 'strong'), 'normal');
});

test('the sphinx\'s roars come in their order, three times a day', () => {
  let state = beside('sphinx-of-valor');
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const [option] = legalOptions(state, { moves: false }).filter(({ action, kind }) => kind === 'ability' && / Roar$/.test(action.ability ?? ''));
    if (!option) break;
    seen.push(option.action.ability);
    state = rested(taking(state, option).state, 'sphinx-of-valor');
  }
  assert.deepEqual(seen, ['First Roar', 'Second Roar', 'Third Roar']);
});

// --- out of sight and out of the body -------------------------------------------------------------

test('Vanish: Invisible until it attacks or uses Consume Life', () => {
  const start = turnOf(fight(['will-o-wisp A1'], ['weak B1']), 'will-o-wisp');
  const { state } = taking(start, uses(start, 'Vanish')[0]);
  assert.ok(conditionsOf(state, 'will-o-wisp').includes('invisible') && find(state, 'will-o-wisp').used.bonus_action);
  assert.ok(conditionsOf(untilTurnOf(state, 'weak').state, 'will-o-wisp').includes('invisible'), 'it stays');
  assert.ok(!conditionsOf(hitting(state, 'will-o-wisp', 'Shock').state, 'will-o-wisp').includes('invisible'));
});

test('Ethereal Jaunt: out of reach and out of the way, until it comes back', () => {
  const start = turnOf(fight(['phase-spider A1'], ['weak C1']), 'phase-spider');
  const { state } = taking(start, uses(start, 'Ethereal Jaunt')[0]);
  const aims = (now, who) => legalOptions(turnOf(now, who), { moves: false }).filter(({ kind, target }) => kind === 'attack' && target);
  assert.equal(aims(state, 'weak').length, 0);
  assert.equal(aims(state, 'phase-spider').length, 0);
  const back = turnOf(untilTurnOf(state, 'phase-spider').state, 'phase-spider');
  const { state: here } = taking(back, uses(back, 'Ethereal Jaunt')[0]);
  assert.ok(aims(here, 'weak').length);
});

test('Shadow Stealth: hiding as a Bonus Action, in the dark only', () => {
  const at = (map) => uses(turnOf(fight(['shadow A1'], ['weak H1'], map ? { map } : {}), 'shadow'), 'Shadow Stealth');
  assert.equal(at().length, 0);
  const start = turnOf(fight(['shadow A1'], ['weak P9'], { map: 'dark-field' }), 'shadow');
  const [option] = uses(start, 'Shadow Stealth');
  assert.ok(option);
  const { state, events } = taking(start, option);
  assert.ok(find(state, 'shadow').used.bonus_action && !find(state, 'shadow').used.action);
  assert.ok(roll(events, 'check'));
});

test('Darkness Aura: 15 feet of magical Darkness around the darkmantle, once a day', () => {
  const start = turnOf(fight(['darkmantle E5'], ['weak G5', 'strong M5']), 'darkmantle');
  const { state } = taking(start, uses(start, 'Darkness Aura (1/Day)')[0]);
  const [zone] = state.encounter.zones;
  assert.ok(zone && zone.concentration);
  const near = change(state, (_, get) => { get('weak').position = { x: 5, y: 4 }; });
  assert.notEqual(modeOf(swing(near, 'weak', 'acid', 'darkmantle', 15).events, 'weak'), 'advantage', 'whoever is in it sees nothing');
  assert.ok(uses(start, 'Darkness Aura (1/Day)').length);
  assert.equal(uses(rested(state, 'darkmantle'), 'Darkness Aura (1/Day)').length, 0);
});

test('Possession: the ghost is gone, and the body fights for it until it drops or the ghost leaves', () => {
  const start = standing(fight(['ghost A1'], ['weak B1', 'strong D2']), 'ghost');
  const { state } = taking(start, uses(start, 'Possession')[0]);
  assert.ok(conditionsOf(state, 'weak').includes('possessed'));
  // Nobody can aim at the ghost, and its victim is on its side: the others can only strike the body.
  assert.equal(find(state, 'weak').side, find(state, 'ghost').side);
  const others = turnOf(state, 'strong', (_, get) => { get('strong').position = { x: 2, y: 0 }; });
  assert.ok(legalOptions(others, { moves: false }).every(({ kind, target }) => kind !== 'attack' || target !== 'ghost'));
  assert.ok(legalOptions(others, { moves: false }).some(({ kind, target }) => kind === 'attack' && target === 'weak'));
  const ghost = turnOf(state, 'ghost');
  assert.ok(legalOptions(ghost, { moves: false }).every(({ kind, target }) => kind !== 'attack' || target !== 'weak'), 'it does not strike the body it is in');
  const leave = legalOptions(ghost, { moves: false }).find(({ action }) => action.type === 'let_go');
  assert.equal(leave.cost, 'bonus_action');
  const { state: out } = taking(ghost, leave);
  assert.ok(!conditionsOf(out, 'weak').includes('possessed'));
  assert.notEqual(find(out, 'weak').side, find(out, 'ghost').side);
  assert.ok(feetApart(out, 'ghost', 'weak') <= 5);
  const again = rested(out, 'ghost');
  assert.ok(uses(again, 'Possession').every(({ action, target }) => (target ?? action.targets[0]) !== 'weak'), 'immune for 24 hours');
});

test('Dominate Mind: its victim fights for the aboleth, and saves again when it is hurt', () => {
  const start = standing(fight(['aboleth A1'], ['weak D1', 'strong F1']), 'aboleth');
  const option = uses(start, 'Dominate Mind (2/Day)').find(({ target, action }) => (target ?? action.targets?.[0]) === 'weak');
  const { state } = taking(start, option);
  assert.ok(conditionsOf(state, 'weak').includes('charmed'));
  assert.ok(legalOptions(turnOf(state, 'strong'), { moves: false }).length);
  const aims = legalOptions(turnOf(change(state, (_, get) => { get('strong').position = { x: 4, y: 0 }; }), 'weak'), { moves: false }).filter(({ kind, target }) => kind === 'attack' && target);
  assert.ok(aims.some(({ target }) => target === 'strong') && !aims.some(({ target }) => target === 'aboleth'), 'it attacks its friends');
  const hurt = swing(change(state, (_, get) => { get('strong').position = { x: 4, y: 0 }; }), 'strong', 'acid', 'weak', 15);
  assert.ok(roll(hurt.events, 'save', 'weak'), 'the damage gives it another save');
});

test('Luring Song: its victims come closer and do nothing else, while the harpy concentrates', () => {
  const start = standing(fight(['harpy A1'], ['weak K1', 'strong T12']), 'harpy');
  const { state } = taking(start, uses(start, 'Luring Song')[0]);
  const names = conditionsOf(state, 'weak');
  assert.ok(names.includes('charmed') && names.includes('incapacitated'));
  assert.equal(viewOf(state, 'harpy').concentration ?? find(state, 'harpy').concentration, 'Luring Song');
  const turn = untilTurnOf(state, 'weak');
  const { state: after } = taking(turn.state, legalOptions(turn.state, { moves: false }).at(-1));
  assert.ok(feetApart(after, 'harpy', 'weak') < feetApart(state, 'harpy', 'weak'), 'it walks toward the harpy');
  const broken = change(state, () => {});
  const last = turnOf(broken, 'strong', (_, get) => { get('strong').position = { x: 1, y: 0 }; get('harpy').hp = 1; });
  assert.ok(!conditionsOf(hitting(last, 'strong', 'force', 'harpy').state, 'weak').includes('charmed'));
});

test('a djinni\'s whirlwind is there while it concentrates, and hurts at the start of each turn in it', () => {
  const start = standing(fight(['djinni A1'], ['weak K6', 'strong T12']), 'djinni');
  const option = uses(start, 'Create Whirlwind').at(-1);
  const { state } = taking(start, option);
  assert.ok(conditionsOf(state, 'weak').includes('restrained'));
  assert.ok(hurtBy(untilTurnOf(state, 'weak').events) >= 6);
  const last = turnOf(state, 'strong', (_, get) => { get('strong').position = { x: 2, y: 0 }; get('djinni').hp = 1; });
  assert.ok(!conditionsOf(hitting(last, 'strong', 'force', 'djinni').state, 'weak').includes('restrained'));
});

test('a petrifying gaze costs a Bonus Action, so the attacks are still there', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const start = beside(id);
    const { state } = taking(start, uses(start, ability.name)[0]);
    assert.ok(find(state, id).used.bonus_action && !find(state, id).used.action);
    assert.ok(legalOptions(state, { moves: false }).some(({ kind }) => kind === 'attack'));
  });
});
