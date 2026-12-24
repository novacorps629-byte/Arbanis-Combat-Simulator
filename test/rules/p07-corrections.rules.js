// Corrections to P07 after an independent review (24 December 2026): what the party's features and
// spells do. Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSquare, squareName } from '../../src/core/grid.js';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { attack, calmly, content, endTurn, fight, onTurnOf, strike, withDice, withDiceIn } from './arena.js';
import { character } from '../engine-trial/fight.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const at = (state, id) => squareName(get(state, id).position);
const only = (events, type) => events.filter((event) => event.type === type);
const pick = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  if (!found) throw new Error(`"${id}" isn't an option. The options are: ${legalOptions(state).map((o) => o.id).join(', ')}`);
  return found;
};
const moveTo = (state, to) => legalOptions(state).find((o) => o.to === to);
const formulas = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula} ${type}`));
const smoke = (copy, ...names) => {
  const squares = names.map(parseSquare).map(({ x, y }) => `${x},${y}`);
  copy.map.clouds = [{ squares, level: 'heavy', magical: false }];
};
/** A fight on someone's turn, where nobody has Heroic Inspiration. */
const scene = (left, right, who, change = () => {}, from = content) =>
  onTurnOf(fight(left, right, { from }), who, (copy, c) => {
    for (const { state } of Object.values(copy.characters)) state.heroic_inspiration = false;
    change(copy, c);
  }, from);
const withCharacter = (id, build) => ({ ...content, characters: new Map([...content.characters, [id, build]]) });

// --- Turn Undead (page 37) ------------------------------------------------------------------------

/** The Zombie comes right after `last`, whose turn it is. */
const turned = (left, right, last) => {
  const start = scene(left, right, 'karzith');
  const { state } = applyOption(withDice(start, [20, 1]), pick(start, 'feature:cleric:turn-undead'));
  assert.deepEqual([...viewOf(state, 'zombie').conditions].sort(), ['frightened', 'incapacitated']);
  return onTurnOf(state, last, (copy, c) => {
    copy.encounter.order = [last, 'zombie', ...copy.encounter.order.filter((id) => ![last, 'zombie'].includes(id))];
    copy.encounter.turn = 0;
    for (const id of copy.encounter.order) c(id).used.reaction = false;
  });
};

test('a turned creature spends its turn moving as far from the Cleric as it can', () => {
  const { state, events } = calmly(turned(['karzith C3', 'halvard A9'], ['zombie D3'], 'halvard'), { action: { type: 'next_turn' } });
  // 20 feet in a straight line, and no Dash, because it is Incapacitated.
  assert.equal(at(state, 'zombie')[0], 'H');
  assert.ok(events.some(({ who, cause }) => who === 'zombie' && cause === 'Turn Undead'));
  assert.notEqual(state.encounter.order[state.encounter.turn], 'zombie', 'its turn is over');
});

test('damage on the way frees it, and it stops with the rest of its turn to itself', () => {
  // Halvard stands beside it, and hits it as it leaves his reach.
  let { state } = endTurn(turned(['karzith C3', 'halvard D4', 'cleric A9'], ['zombie D3'], 'cleric'));
  // Karzith is asked first, and lets it go.
  state = applyOption(state, pick(state, 'decline')).state;
  state = applyOption(withDice(state, [20, 15], [6, 1], [6, 1]), pick(state, 'opportunity:Greatsword')).state;
  while (state.asking.length) state = applyOption(state, legalOptions(state).at(-1)).state;
  assert.deepEqual(viewOf(state, 'zombie').conditions, []);
  assert.equal(state.encounter.order[state.encounter.turn], 'zombie');
  assert.ok(legalOptions(state).some(({ kind }) => kind === 'attack'), 'it can attack again');
});

// --- once a turn, on anyone's turn (page 61) --------------------------------------------------------

test("Colossus Slayer's 1d8 comes with an Opportunity Attack on someone hurt, and only then", () => {
  const leaving = (hurt) => {
    const start = scene(['thalion C3'], ['ogre D3'], 'ogre', (_, c) => { c('ogre').hp -= hurt; });
    const { state } = applyOption(start, moveTo(start, 'F3'));
    return formulas(applyOption(withDice(state, [20, 18]), pick(state, 'opportunity:Shortsword')).events);
  };
  assert.deepEqual(leaving(20), ['1d6 piercing', '1d8 piercing']);
  assert.deepEqual(leaving(0), ['1d6 piercing']);
});

test('Colossus Slayer comes with a readied attack too', () => {
  const start = scene(['thalion C3'], ['ogre J3'], 'thalion', (_, c) => { c('ogre').hp -= 20; });
  const ready = legalOptions(start).find(({ id }) => id.startsWith('ready:Shortsword'));
  const waiting = onTurnOf(applyOption(start, ready).state, 'ogre');
  const { state } = applyOption(waiting, moveTo(waiting, 'D3'));
  const release = legalOptions(state).find(({ label }) => label.startsWith('Readied: Shortsword'));
  assert.deepEqual(formulas(applyOption(withDice(state, [20, 18]), release).events), ['1d6 piercing', '1d8 piercing']);
});

// --- Divine Spark (page 37) and Action Surge (page 48) ----------------------------------------------

test('Divine Spark needs to see its target, to harm and to heal', () => {
  const sparks = (...clouds) => {
    const state = scene(['karzith C3', 'halvard C4'], ['zombie D3'], 'karzith', (copy) => {
      smoke(copy, ...clouds);
      copy.characters.halvard.state.hp.current = 10;
    });
    const spark = (feature, target, more) => whyNot(state, { action: { type: 'feature', id: 'karzith', feature, target, ...more } }).length;
    return [spark('cleric:divine-spark', 'zombie', { damage_type: 'radiant' }), spark('cleric:divine-spark-heal', 'halvard')];
  };
  assert.deepEqual(sparks(), [0, 0]);
  assert.deepEqual(sparks('D3', 'C4'), [1, 1]);
});

test("the action of Action Surge can't be a Magic action taken through a feature", () => {
  const from = withCharacter('acolyte', character('Acolyte', 'fighter', 'acolyte', { wis: 2, cha: 1 }, ['defense', 'greatsword']));
  const start = scene(['acolyte C3'], ['zombie D3'], 'acolyte', () => {}, from);
  const magic = (state) => legalOptions(state).some(({ id }) => id.includes('magic-initiate'));
  assert.ok(magic(start));
  const struck = applyOption(withDiceIn(from, start, [20, 2]), attack(start, 'Greatsword', 'zombie')).state;
  const surged = applyOption(struck, pick(struck, 'feature:fighter:action-surge')).state;
  assert.ok(!magic(surged));
  assert.ok(legalOptions(surged).some(({ kind }) => kind === 'attack'));
});

// --- Ensnaring Strike (page 128) ------------------------------------------------------------------

test('Ensnaring Strike follows a hit with a weapon at once, and no Unarmed Strike', () => {
  const start = scene(['thalion C3'], ['bandit D3', 'zombie T12'], 'thalion', (_, c) => { c('bandit').hp = 60; });
  const snares = (state) => legalOptions(state).some(({ action }) => action.spell === 'ensnaring-strike');
  const hit = strike(withDice(start, [20, 18]), 'Shortsword', 'bandit').state;
  assert.ok(snares(hit));
  assert.ok(!snares(calmly(hit, moveTo(hit, 'A3')).state), 'after moving away');
  assert.ok(!snares(strike(withDice(start, [20, 18]), 'Unarmed Strike', 'bandit').state));
});

test("a hit with an Opportunity Attack doesn't count on the turn after", () => {
  const start = scene(['thalion C3'], ['bandit D3'], 'bandit', (_, c) => { c('bandit').hp = 60; });
  const { state } = applyOption(start, moveTo(start, 'F3'));
  const struck = applyOption(withDice(state, [20, 18]), pick(state, 'opportunity:Shortsword')).state;
  const { state: next } = endTurn(struck);
  assert.equal(next.encounter.order[next.encounter.turn], 'thalion');
  assert.ok(!legalOptions(next).some(({ action }) => action.spell === 'ensnaring-strike'));
});

// --- Hunter's Mark (page 141) ---------------------------------------------------------------------

test("Hunter's Mark adds its 1d6 to a hit with a spell attack, doubled on a Critical Hit, and not to a miss", () => {
  const build = structuredClone(content.characters.get('thalion'));
  Object.assign(build, { background_id: 'sage', background_bonus: { con: 1, wis: 2 } });
  Object.assign(build.base_scores, { dex: 17, con: 15, wis: 17 });
  const magic = 'feat:magic-initiate@background:sage';
  Object.assign(build.choices, {
    [`${magic}#spellcasting_ability`]: ['wis'], [`${magic}#cantrips`]: ['fire-bolt', 'light'], [`${magic}#spell`]: ['shield'], 'background:sage#equipment': ['b'],
  });
  delete build.choices['background:soldier#tool'];
  delete build.choices['background:soldier#equipment'];
  const from = withCharacter('marker', build);
  const start = scene(['marker C3'], ['ogre H3'], 'marker', () => {}, from);
  const marked = applyOption(start, pick(start, 'feature:ranger:hunters-mark:ogre')).state;
  const bolt = (state, face) => {
    const option = legalOptions(state).find(({ action }) => action.spell === 'fire-bolt');
    return only(applyOption(withDiceIn(from, state, [20, face]), option).events, 'damage')
      .flatMap(({ parts }) => parts.map(({ dice, type }) => `${dice.length} ${type}`));
  };
  assert.deepEqual(bolt(marked, 18), ['1 fire', '1 force']);
  assert.deepEqual(bolt(marked, 20), ['2 fire', '2 force']);
  assert.deepEqual(bolt(marked, 2), []);
  assert.deepEqual(bolt(start, 18), ['1 fire']);
});

// --- Magic Weapon (pages 146 and 147) ---------------------------------------------------------------

test('Magic Weapon on one of eight Javelins counts until that one is thrown', () => {
  const start = scene(['karzith C3', 'halvard C4'], ['ogre D4'], 'karzith');
  const magic = { action: { type: 'cast', id: 'karzith', spell: 'magic-weapon', targets: ['halvard'], weapon: 'Javelin' } };
  assert.deepEqual(whyNot(start, magic), []);
  const { state } = applyOption(start, magic);
  const bonus = (now) => viewOf(now, 'halvard').attacks.find(({ name }) => name === 'Javelin').attack_bonus;
  assert.equal(bonus(state), bonus(start) + 1);

  const throwing = onTurnOf(state, 'halvard');
  const javelins = (thrown) => legalOptions(throwing).find(({ action }) => action.attack === 'Javelin' && Boolean(action.thrown) === thrown);
  const stabbed = calmly(withDice(throwing, [20, 15]), javelins(false)).state;
  assert.equal(bonus(stabbed), bonus(start) + 1);
  const thrown = calmly(withDice(throwing, [20, 15]), javelins(true)).state;
  assert.equal(bonus(thrown), bonus(start));
});
