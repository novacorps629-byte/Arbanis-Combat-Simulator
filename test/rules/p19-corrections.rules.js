// Corrections to P19 after an independent review (24 December 2026): the Ready action, jumping and
// what a character holds. Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSquare, squareName } from '../../src/core/grid.js';
import { applyOption, legalOptions, whoDecides, whyNot } from '../../src/rules/fight.js';
import { calmly, changed, content, endTurn, fight, onTurnOf, withDice, withDiceIn } from './arena.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const at = (state, id) => squareName(get(state, id).position);
const only = (events, type) => events.filter((e) => e.type === type);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const find = (state, id) => legalOptions(state).find((o) => o.id === id);
const take = (state, id) => {
  if (!find(state, id)) throw new Error(`"${id}" isn't an option: ${ids(state).join(', ')}`);
  return applyOption(state, find(state, id));
};
const why = (state, option) => whyNot(state, option).join(' ');
/** A path by names. "F3!" is reached in a leap. */
const along = (id, squares) => ({
  action: { type: 'move', id, path: squares.map((name) => ({ ...parseSquare(name.replace('!', '')), ...(name.endsWith('!') ? { jump: true } : {}) })) },
});
/** Content with one more map: the open field with these squares marked. */
const withGround = (squares) => ({
  ...content,
  maps: new Map([...content.maps, ['marked', { ...content.maps.get('open-field-20x12'), id: 'marked', squares }]]),
});
const on = (from, left, right, who, setup = {}) => onTurnOf(fight(left, right, { map: 'marked', from, ...setup }), who, () => {}, from);
const cleric = 'comparison-cleric';

test('a readied spell uses the one spell slot of the turn, in both directions (pages 105 and 187)', () => {
  const start = onTurnOf(fight([`${cleric} C3`, 'fighter D3'], ['berserker H3']), cleric, (copy) => { copy.characters.fighter.state.hp.current = 10; });
  const heal = (state) => legalOptions(state).find(({ action }) => action.spell === 'healing-word' && action.targets?.includes('fighter'));
  const guiding = legalOptions(start).find(({ id }) => id.startsWith('ready:guiding-bolt'));
  assert.ok(guiding && heal(start));

  const healed = applyOption(start, heal(start)).state;
  assert.match(why(healed, guiding), /spell slot/);
  assert.ok(!legalOptions(healed).some(({ id }) => id.startsWith('ready:guiding-bolt')));
  assert.ok(ids(healed).some((id) => id.startsWith('ready:sacred-flame')), 'a cantrip needs no slot');

  const waiting = applyOption(start, guiding).state;
  assert.equal(heal(waiting), undefined);
  assert.deepEqual(waiting.characters[cleric].state.spell_slots_spent.filter(Boolean), [1]);
  // It has its slots again on its next turn.
  assert.ok(heal(onTurnOf(endTurn(waiting).state, cleric, (_, find_) => { find_(cleric).cast_this_turn = { slot: false, leveled: false, quickened: false }; find_(cleric).used.action = false; })));
});

test('a weapon that needs both hands, or a free hand to load, can\'t be readied with a Shield (pages 89 and 90)', () => {
  const holding = (...items) => changed(onTurnOf(fight(['fighter C3'], ['ogre H3']), 'fighter'), (copy) => {
    const { state } = copy.characters.fighter;
    const [first] = state.inventory;
    state.inventory = [
      ...state.inventory.filter(({ item }) => !content.catalog.weapons[item] && item !== 'shield'),
      ...items.map((item, i) => ({ ...first, id: `test-${i}`, item, qty: 1, equipped: true })),
    ];
  });
  const readied = (state) => ids(state).filter((id) => /^ready:(Greatsword|Hand Crossbow|Longsword)/.test(id)).sort();
  assert.deepEqual(readied(holding('greatsword', 'hand-crossbow', 'longsword', 'shield')), ['ready:Longsword']);
  assert.deepEqual(readied(holding('greatsword', 'hand-crossbow', 'longsword')), ['ready:Greatsword', 'ready:Hand Crossbow', 'ready:Longsword', 'ready:Longsword:two_handed']);
});

test('a Long Jump passes over Grease, and enters it only where it lands (pages 137 and 184)', () => {
  const wizard = structuredClone(content.characters.get('comparison-wizard'));
  wizard.choices['class:wizard#prepared'] = ['grease', 'magic-missile', 'shield', 'mage-armor', 'shatter', 'sleep'];
  const from = { ...content, characters: new Map([...content.characters, ['greaser', wizard]]) };
  const start = onTurnOf(fight(['berserker C3'], ['greaser N3'], { from }), 'greaser', (_, find_) => { find_('greaser').position = parseSquare('J3'); }, from);
  // It covers F3 to G4.
  const grease = { action: { type: 'cast', id: 'greaser', spell: 'grease', area: { point: parseSquare('F3') } } };
  const turn = onTurnOf(calmly(start, grease).state, 'berserker', () => {}, from);
  const jump = (squares, ...dice) => calmly(withDiceIn(from, turn, ...dice), along('berserker', squares));

  const over = jump(['D3', 'E3', 'F3!', 'G3!', 'H3!'], [20, 1]);
  assert.equal(at(over.state, 'berserker'), 'H3');
  assert.deepEqual([only(over.events, 'save').length, get(over.state, 'berserker').conditions], [0, []]);

  const into = jump(['D3', 'E3', 'F3!', 'G3!'], [20, 19], [20, 1]);
  assert.equal(only(into.events, 'save').length, 1, 'once, in G3');
  assert.deepEqual([at(into.state, 'berserker'), get(into.state, 'berserker').conditions], ['G3', ['prone']]);

  // Walking on through it after landing: the save comes where it lands, before the next step.
  const onward = jump(['D3', 'E3', 'F3!', 'G3'], [20, 19], [20, 1]);
  assert.deepEqual([at(onward.state, 'berserker'), get(onward.state, 'berserker').conditions], ['F3', ['prone']]);
});

test('a readied move is over once it is taken (page 186)', () => {
  const start = onTurnOf(fight(['bandit C3'], ['fighter H3']), 'bandit');
  const asked = take(onTurnOf(take(start, 'ready:move').state, 'fighter'), 'move:D3').state;
  assert.equal(whoDecides(asked), 'bandit');
  const gone = calmly(asked, find(asked, 'ready:C9')).state;
  assert.equal(at(gone, 'bandit'), 'C9');
  assert.equal(get(gone, 'bandit').readied, null);
});

test('a Long Jump goes straight, unless the setting lets it turn (Q51)', () => {
  const from = withGround({ difficult: ['F3', 'F4', 'E4'] });
  const scene = (changes) => on(from, ['berserker C3'], ['zombie P9'], 'berserker', { changes });
  const bent = along('berserker', ['D3', 'E3', 'F3!', 'F4!', 'E4!']);
  assert.match(why(scene(), bent), /turn in the middle/);
  assert.equal(why(scene({ 'jump.path': 'any' }), bent), '');
  // A little to the side is still straight ahead on a grid.
  assert.equal(why(scene(), along('berserker', ['D3', 'E3', 'F3!', 'G4!', 'H4!'])), '');
});

test('swimming is a run-up for a Long Jump, and not for a High Jump, which wants 10 feet on foot (pages 183 and 184)', () => {
  const up = { ...parseSquare('E3'), altitude: 5, jump: true };
  const high = { action: { type: 'move', id: 'berserker', path: [parseSquare('D3'), parseSquare('E3'), up] } };
  const scene = (squares) => on(withGround(squares), ['berserker C3'], ['zombie P9'], 'berserker');
  const wet = { water: ['C3', 'D3', 'E3'] };
  assert.equal(why(scene({}), high), '');
  assert.match(why(scene(wet), high), /can jump 3 feet up/);
  assert.equal(why(scene(wet), along('berserker', ['D3', 'E3', 'F3!'])), '');
});

test('someone who falls into water can use a Reaction to halve the damage, with a DC 15 check (page 182)', () => {
  const ridge = { C3: 20, D3: 20, E3: 20 };
  const jump = along('berserker', ['D3', 'E3', 'F3!']);
  const scene = (squares) => {
    const from = withGround(squares);
    return [from, on(from, ['berserker C3'], ['zombie P9'], 'berserker')];
  };
  const [from, start] = scene({ raised: ridge, water: ['F3'] });
  const asked = applyOption(withDiceIn(from, start, [20, 19], [6, 5], [6, 4]), jump).state;
  assert.equal(whoDecides(asked), 'berserker');
  const [yes, no] = [legalOptions(asked)[0], legalOptions(asked).at(-1)];
  const dive = applyOption(asked, yes);
  assert.deepEqual(only(dive.events, 'check').map(({ skill, dc, success }) => [skill, dc, success]), [['athletics', 15, true]]);
  assert.equal(get(start, 'berserker').hp - get(dive.state, 'berserker').hp, 4, 'half of 5 + 4');
  assert.equal(get(dive.state, 'berserker').used.reaction, true);
  assert.equal(get(applyOption(asked, no).state, 'berserker').used.reaction, false);

  const failed = applyOption(withDiceIn(from, start, [20, 2], [6, 5], [6, 4]), jump).state;
  assert.equal(get(start, 'berserker').hp - get(applyOption(failed, legalOptions(failed)[0]).state, 'berserker').hp, 9);

  const [, dry] = scene({ raised: ridge });
  assert.equal(whoDecides(applyOption(dry, jump).state), 'berserker');
  assert.equal(applyOption(dry, jump).state.encounter.pending, null, 'on hard ground nobody is asked');
});

test('a Grapple ends at 10 feet, even for someone with a Pike in hand (pages 182 and 190)', () => {
  const start = changed(onTurnOf(fight(['fighter C3'], ['bandit D3']), 'fighter'), (copy) => {
    const { state } = copy.characters.fighter;
    state.inventory = [...state.inventory, { ...state.inventory[0], id: 'test-pike', item: 'pike', qty: 1, equipped: true }];
  });
  const held = applyOption(withDice(start, [20, 1]), find(start, 'attack:grapple:bandit')).state;
  assert.ok(get(held, 'bandit').conditions.includes('grappled'));
  assert.ok(!get(calmly(held, find(held, 'move:B3')).state, 'bandit').conditions.includes('grappled'));
});
