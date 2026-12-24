// Corrections to P05 after an independent review (24 December 2026): hiding and searching, who is in
// the way, pushes in the air, falling Prone on the way, and grapples. Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSquare, squareName } from '../../src/core/grid.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions, observe, viewOf, whoDecides, whyNot } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { attack, changed, content, endTurn, fight, onTurnOf, withDice, withDiceIn } from './arena.js';
import { character } from '../engine-trial/fight.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const at = (state, id) => squareName(get(state, id).position);
const has = (state, id) => legalOptions(state).some((o) => o.id === id);
const pick = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  if (!found) throw new Error(`"${id}" isn't an option. The options are: ${legalOptions(state).map((o) => o.id).join(', ')}`);
  return found;
};
const take = (state, id) => applyOption(state, pick(state, id));
const along = (id, ...names) => ({ action: { type: 'move', id, path: names.map((name) => parseSquare(name)) } });
const smoke = (...names) => (copy) => {
  const squares = names.map(parseSquare).map(({ x, y }) => `${x},${y}`);
  copy.map.clouds = [{ squares, level: 'heavy', magical: false }];
};
/** The Fighter, or someone else's character, lying dead where they fell. */
const dead = (id) => (copy) => {
  const { state } = copy.characters[id];
  state.hp.current = 0;
  state.dead = true;
  state.conditions.push('unconscious');
};
/** A fight for a Wizard who has one prepared spell, called "wiz". */
const wizardly = (spell) => ({ ...content, characters: new Map([...content.characters, ['wiz', character('Wiz', 'wizard', 'sage', { int: 2, con: 1 }, [spell])]]) });

// --- hiding and searching -------------------------------------------------------------------------

/** A Goblin Warrior hidden in smoke on C3, with a Stealth total of at least 15. */
const hidden = (others) => {
  const start = onTurnOf(fight(['goblin-warrior C3'], others), 'goblin-warrior', smoke('C3'));
  const state = applyOption(withDice(start, [20, 15]), pick(start, 'action:hide:bonus')).state;
  assert.ok(get(state, 'goblin-warrior').hidden >= 15);
  return state;
};

test('the Search action finds someone hidden when the Perception check equals their Stealth (pages 183 and 187)', () => {
  const wisdom = viewOf(hidden(['fighter D3']), 'fighter').skills.perception;
  const state = onTurnOf(hidden(['fighter D3']), 'fighter', (_, c) => { c('goblin-warrior').hidden = 15 + wisdom; });
  assert.ok(!legalOptions(state).some((o) => o.target === 'goblin-warrior'), "nobody can aim at someone whose place they don't know");
  const search = pick(state, 'action:search');
  assert.equal(search.cost, 'action');

  const { state: found, events } = applyOption(withDice(state, [20, 15]), search);
  assert.equal(get(found, 'goblin-warrior').hidden, null);
  assert.ok(!get(found, 'goblin-warrior').conditions.includes('invisible'));
  assert.equal(observe(found, get(found, 'fighter').side).creatures.find(({ id }) => id === 'goblin-warrior').at, 'C3');
  assert.match(readableLog([...fight(['goblin-warrior C3'], ['fighter D3']).opening, ...events]), /Search; .*check, 15; Goblin Warrior is no longer Invisible/);

  const missed = applyOption(withDice(state, [20, 14]), search).state;
  assert.equal(get(missed, 'goblin-warrior').hidden, 15 + wisdom);
  assert.equal(get(missed, 'fighter').used.action, true);
});

test('Search is only offered when an enemy is hiding, and takes no DC of its own', () => {
  assert.ok(!has(onTurnOf(fight(['bandit C3'], ['fighter D3']), 'fighter'), 'action:search'));
  const state = onTurnOf(hidden(['fighter D3']), 'fighter');
  assert.ok(whyNot(state, { action: { type: 'search', id: 'fighter', dc: 1 } }).length);
});

test('the tactics search when the only enemy left is hiding', () => {
  const state = onTurnOf(hidden(['fighter D3']), 'fighter');
  for (const tactics of ['fast', 'full']) assert.equal(decide(state, content.profiles, tactics).action.type, 'search');
});

test('Blindsight sees through hiding, and only for the one who has it (page 177)', () => {
  const state = changed(hidden(['animated-armor R3', 'bandit D4']), smoke());
  const near = onTurnOf(state, 'animated-armor', (_, c) => { c('animated-armor').position = parseSquare('C4'); });
  assert.ok(legalOptions(near).some((o) => o.kind === 'attack' && o.target === 'goblin-warrior'));
  assert.ok(!has(near, 'action:search'), 'there is nobody it would have to look for');
  const { at: place, seen } = observe(near, get(near, 'bandit').side).creatures.find(({ id }) => id === 'goblin-warrior');
  assert.deepEqual([place, seen], ['C3', true]);
  const bandit = onTurnOf(near, 'bandit');
  assert.ok(!legalOptions(bandit).some((o) => o.kind === 'attack' && o.target === 'goblin-warrior'));
});

test('hiding needs cover or heavy smoke, also from enemies who are Incapacitated (page 183)', () => {
  const held = (condition, more) => onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit', (copy, c) => {
    c('berserker').conditions.push(condition);
    more?.(copy);
  });
  assert.ok(!has(held('paralyzed'), 'action:hide'));
  assert.ok(!has(held('unconscious'), 'action:hide'));
  assert.ok(has(held('unconscious', smoke('C3')), 'action:hide'));
});

test('an attack roll ends hiding, also with a spell that has no Verbal component (page 183)', () => {
  const from = wizardly('ice-knife');
  const start = onTurnOf(fight(['wiz C3'], ['zombie H3'], { from }), 'wiz', smoke('C3'), from);
  const state = applyOption(withDiceIn(from, start, [20, 18]), pick(start, 'action:hide')).state;
  assert.notEqual(get(state, 'wiz').hidden, null);
  const again = endTurn(endTurn(state).state).state;
  const cast = legalOptions(again).find((o) => o.action.spell === 'ice-knife');
  const { state: after, events } = applyOption(again, cast);
  assert.equal(events.find(({ type }) => type === 'attack').mode, 'advantage', 'it is still hidden for the attack itself');
  assert.equal(get(after, 'wiz').hidden, null);
});

// --- who is in the way ----------------------------------------------------------------------------

test('a dead character leaves their square free, to walk into and to be pushed into (pages 14 and 191)', () => {
  const walks = onTurnOf(fight(['bandit C3'], ['fighter D3', 'zombie K9']), 'bandit', dead('fighter'));
  assert.equal(at(take(walks, 'move:D3').state, 'bandit'), 'D3');
  const pushes = onTurnOf(fight(['bandit B3'], ['zombie C3', 'fighter D3']), 'bandit', dead('fighter'));
  assert.equal(at(applyOption(withDice(pushes, [20, 1]), pick(pushes, 'attack:push:zombie')).state, 'zombie'), 'D3');
});

test('someone at 0 Hit Points who is still alive keeps their square', () => {
  const state = onTurnOf(fight(['bandit C3'], ['fighter D3', 'zombie K9']), 'bandit', (copy) => {
    copy.characters.fighter.state.hp.current = 0;
    copy.characters.fighter.state.conditions.push('unconscious');
  });
  assert.ok(!has(state, 'move:D3'));
});

test('D34: a flyer 10 feet up is pushed over the wagon, and one lower down is stopped by it', () => {
  const pushed = (altitude) => {
    const state = onTurnOf(fight(['hawk F2'], ['imp F3'], { map: 'forest-road-12x8' }), 'hawk', (_, c) => {
      c('hawk').altitude = altitude;
      c('imp').altitude = altitude;
    });
    return at(applyOption(withDice(state, [20, 1]), pick(state, 'attack:push:imp')).state, 'imp');
  };
  assert.equal(pushed(10), 'F4');
  assert.equal(pushed(5), 'F3');
});

// --- moving -----------------------------------------------------------------------------------------

test('whoever falls Prone on the way stops there, and can choose what to do next (pages 179 and 186)', () => {
  const from = wizardly('grease');
  const start = onTurnOf(fight(['bandit C3'], ['wiz K9'], { from }), 'wiz', () => {}, from);
  const greasy = applyOption(start, { action: { type: 'cast', id: 'wiz', spell: 'grease', area: { point: parseSquare('D3') } } }).state;
  const state = onTurnOf(greasy, 'bandit', (_, c) => { c('bandit').moved = 15; }, from);
  const { state: fallen, events } = applyOption(withDiceIn(from, state, [20, 1]), along('bandit', 'D3', 'D2'));
  assert.ok(get(fallen, 'bandit').conditions.includes('prone'));
  assert.deepEqual([at(fallen, 'bandit'), get(fallen, 'bandit').moved], ['D3', 25]);
  assert.match(readableLog([...fight(['bandit C3'], ['wiz K9'], { from }).opening, ...events]), /Bandit is now Prone; .*stops at D3 on the way to D2/i);
  // Whoever keeps its feet goes on.
  assert.equal(at(applyOption(withDiceIn(from, state, [20, 20]), along('bandit', 'D3', 'D2')).state, 'bandit'), 'D2');
});

test('an enemy that Shocking Grasp keeps from Opportunity Attacks is no reason for a detour', () => {
  const state = onTurnOf(fight(['bandit D5'], ['berserker D3']), 'bandit', (copy) => {
    copy.encounter.marks.push({
      kind: 'no_opportunity_attacks', label: 'Shocking Grasp', by: 'bandit', on: 'berserker',
      ends: { at: 'start', of: 'berserker', count: 1, skip_current: false }, damage: null,
    });
  });
  const direct = pick(state, 'move:D1');
  assert.deepEqual([direct.feet, direct.provokes], [20, undefined]);
});

test("a grapple made with an Unarmed Strike ends beyond 5 feet, whatever the grappler's weapon reaches (pages 182 and 190)", () => {
  const long = Object.values(content.catalog.monsters).find((m) => m.size === 'Medium' && m.actions.some(({ attack: a }) => a?.kind === 'melee' && a.reach === 10));
  const start = onTurnOf(fight([`${long.id} C3`, 'berserker C4'], ['zombie D3']), long.id);
  const held = applyOption(withDice(start, [20, 1]), pick(start, 'attack:grapple:zombie')).state;
  assert.ok(get(held, 'zombie').conditions.includes('grappled'));
  const state = onTurnOf(held, 'berserker');
  const pushed = applyOption(withDice(state, [20, 1]), pick(state, 'attack:push:zombie')).state;
  assert.equal(at(pushed, 'zombie'), 'E2');
  assert.ok(!get(pushed, 'zombie').conditions.includes('grappled'));
});

// --- what the SRD leaves open ------------------------------------------------------------------------

test('D67: Thorn Whip pulls someone up onto higher ground, and a push still stops there', () => {
  const map = { ...content.maps.get('open-field-20x12'), id: 'ridge', squares: { raised: { D3: 5, E3: 5, F3: 5 } } };
  const from = { ...content, maps: new Map([...content.maps, ['ridge', map]]) };
  const on = (left, right, who, grid = {}) => onTurnOf(fight(left, right, { map: 'ridge', from, changes: grid }), who, () => {}, from);
  const whipped = (grid) => {
    const state = on(['ailsa-kit D3'], ['bandit G3'], 'ailsa-kit', grid);
    return at(applyOption(withDiceIn(from, state, [20, 19]), legalOptions(state).find((o) => o.action.spell === 'thorn-whip')).state, 'bandit');
  };
  assert.equal(whipped(), 'E3');
  assert.equal(whipped({ 'pull.uphill': 'blocked' }), 'G3');
  const pushes = on(['bandit H3'], ['zombie G3'], 'bandit');
  assert.equal(at(applyOption(withDiceIn(from, pushes, [20, 1]), pick(pushes, 'attack:push:zombie')).state, 'zombie'), 'G3');
});

test('Q43: a Dash with a Fly Speed gives that much extra movement of any kind, or only for flying', () => {
  const goes = (changes) => {
    const state = take(onTurnOf(fight(['hawk C3'], ['zombie K9'], { changes }), 'hawk'), 'action:dash:fly').state;
    const lying = take(state, 'move:lie').state;
    // 60 and 60 feet in the air, and crawling 5 feet costs 10.
    return [has(state, 'move:T12:5-up'), has(lying, 'move:J3'), has(lying, 'move:E3'), has(lying, 'move:F3')];
  };
  assert.deepEqual(goes({}), [true, true, true, true]);
  assert.deepEqual(goes({ 'dash.special': 'own' }), [true, false, true, false]);
});

test('Q44: an Opportunity Attack for leaving the longest reach only, or also the 5 feet within it', () => {
  const long = Object.values(content.catalog.monsters).find((m) => m.size === 'Medium' && m.actions.some(({ attack: a }) => a?.kind === 'melee' && a.reach === 10));
  const steps = (changes, ...path) => whoDecides(applyOption(onTurnOf(fight([`${long.id} C3`], ['bandit D3'], { changes }), 'bandit'), along('bandit', ...path)).state);
  const each = { 'opportunity.reach': 'each' };
  assert.equal(steps({}, 'E3'), 'bandit');
  assert.equal(steps({}, 'E3', 'F3'), long.id);
  assert.equal(steps(each, 'E3'), long.id);
  const { provokes } = pick(onTurnOf(fight([`${long.id} C3`], ['bandit D3'], { changes: each }), 'bandit'), 'move:E3');
  assert.deepEqual(provokes, [long.id]);
});
