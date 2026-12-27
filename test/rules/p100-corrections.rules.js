// What Antigravity's review of pull request 100 found (27 December 2026), one test or more for each
// problem: teleports while Blinded, damage that takes nobody to 0 Hit Points, and spellcasting abilities.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { attackWith, dice, feetApart, fight, find as member, from, taking, turnOf, yes } from './dummies.js';
import { content } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, has, later, only, scene, take, tough } from './spell-scenes.js';

const HIT = [20, 19];
const all = (...changes) => (copy, get) => { for (const change of changes) change(copy, get); };
const away = (_, get) => { get('crann').position = { x: 0, y: 11 }; };
const using = (name, seen = []) => (option, { encounter: { pending } }) => {
  if (!pending?.about?.feature?.startsWith(name) || option.id !== 'use:reaction') return false;
  seen.push(pending.about.total);
  return true;
};

// --- 1 and 5. teleports while Blinded -----------------------------------------------------------------

const { lich, 'mummy-lord': lord } = from.catalog.monsters;
const senses = 'Blindsight 10 ft., Darkvision 60 ft.; Passive Perception 19';
from.catalog.monsters['bat-lich'] = { ...structuredClone(lich), id: 'bat-lich', name: 'Bat Lich', senses };
from.catalog.monsters['bat-lord'] = { ...structuredClone(lord), id: 'bat-lord', name: 'Bat Lord', senses };

/** A bandit strikes this mummy lord, which answers yes to everything. */
const whirl = (id, blinded = true) => {
  const start = turnOf(fight(['bandit A1', 'strong L1'], [`${id} B1`]), 'bandit', (_, get) => { if (blinded) get(id).conditions.push('blinded'); });
  const { name, attack } = from.catalog.monsters.bandit.actions.find((x) => x.attack?.reach);
  const face = Math.min(19, viewOf(start, id).armor_class - attack.bonus);
  const squares = [];
  const { state, events } = taking(dice(start, [20, face], [20, face]), attackWith('bandit', name, id), (answers) => {
    if (answers[0].moment?.kind === 'whirls') squares.push(...answers.map(({ to }) => to).filter(Boolean));
    return yes(answers);
  });
  return { start, state, events, squares };
};

test('Whirlwind of Sand while Blinded: it answers the hit, and has no space to go to', () => {
  const { start, state, events, squares } = whirl('mummy-lord');
  assert.deepEqual(squares, []);
  assert.ok(member(state, 'mummy-lord').used.reaction);
  assert.deepEqual(member(state, 'mummy-lord').position, member(start, 'mummy-lord').position);
  assert.equal(only(events, 'attack')[0].hit, false, 'its AC still goes up');
  assert.ok(whirl('mummy-lord', false).squares.length > 100);
});

test('Blindsight, page 177: "even if you have the Blinded condition", within its range', () => {
  const { state, squares } = whirl('bat-lord');
  assert.ok(squares.length > 0 && squares.length <= 10, squares.join());
  const far = feetApart(state, 'bat-lord', 'bandit');
  assert.ok(far > 0 && far <= 10, `${far} feet`);
});

// --- 4. Straw Double ------------------------------------------------------------------------------------

test('Straw Double while Blinded: no damage and Invisible, but "to an unoccupied space she can see" is nowhere', () => {
  const who = hero('witch', 17, { wanted: ['straw-double'], name: 'straw' });
  const start = (...conditions) => scene([`${who} C3`], ['tough D3'], 'tough', all(away, (copy) => { copy.characters[who].state.conditions.push(...conditions); }));
  const hit = (state) => take(state, `attack:Mace:${who}`, { dice: [HIT], yes: (o, s) => s.encounter.pending?.kind === 'returns' || using('Straw Double')(o, s) }).state;
  const blind = start('blinded');
  const after = hit(blind);
  assert.deepEqual(at(after, who).position, at(blind, who).position);
  assert.equal(viewOf(after, who).hp, viewOf(blind, who).hp);
  assert.ok(has(after, who, 'invisible'));
  assert.notDeepEqual(at(hit(start()), who).position, at(blind, who).position);
});

// --- 2. Rekindling goes by the damage that gets through --------------------------------------------------

const ember = () => hero('witch', 17, { wanted: ['rekindling', 'evil-eye'], name: 'ember' });

test('Rekindling at 0 Hit Points: not for damage that a ward takes', () => {
  const who = ember();
  const clock = hero('sorcerer', 6, { name: 'clock', wanted: ['clockwork-sorcery'] });
  const start = scene([`${who} C3`, `${clock} B3`], ['tough D3'], clock, all(away, (copy) => { copy.characters[who].state.hp.current = 3; }));
  const ward = legalOptions(start).find(({ id }) => id.includes('bastion-of-law'));
  const warded = take(start, ward, { change: { amount: 5, target: who } }).state;
  const next = scene([`${who} C3`, `${clock} B3`], ['tough D3'], 'tough', all(away, (copy) => {
    copy.characters[who].state.hp.current = 3;
    copy.encounter.marks = structuredClone(warded.encounter.marks);
  }));
  const seen = [];
  const strike = (dies) => take(next, `attack:Mace:${who}`, {
    dice: [HIT, [6, 1], [8, 8]],
    yes: (o, s) => (s.encounter.pending?.about?.feature?.startsWith('Bastion') ? o.id === dies : using('Rekindling', seen)(o, s)),
  });
  const { state, events } = strike('use:dice:5');
  assert.deepEqual(seen, []);
  assert.equal(viewOf(state, who).hp, 3, JSON.stringify(only(events, 'damage')));
  // Without the ward's dice she is asked, and told how much it is.
  strike('decline');
  assert.equal(seen.length, 1);
});

test('Rekindling at 0 Hit Points: also when Overcome Defenses, page 88, gets past her Resistance', () => {
  const who = ember();
  hero('bard', 19, { wanted: ['boon-of-irresistible-offense'] });
  mage(19, 'spike-growth');
  const set = scene([`${who} C3`], ['mage H8'], 'mage', all(away, (copy) => {
    copy.characters[who].state.inventory.push({ id: 'plate', item: 'armor-of-invulnerability', qty: 1, equipped: true, attuned: true, base: 'plate-armor', variant: null, charges_spent: 0, notes: '' });
  }));
  assert.ok(viewOf(set, who).defenses.resistances.includes('piercing'));
  assert.ok(viewOf(set, 'mage').rules.includes('overcome_defenses'));
  const spikes = legalOptions(set).find(({ id }) => id.startsWith('spell:spike-growth'));
  const grown = take(set, spikes, { change: { area: { ...spikes.action.area, point: { x: 3, y: 2 } } } }).state;
  const start = later(grown, who, (copy) => { copy.characters[who].state.hp.current = 5; });
  const seen = [];
  const step = legalOptions(start).find(({ kind, to }) => kind === 'move' && to === 'D3');
  const { state } = take(start, step, { dice: [[4, 4], [4, 4]], yes: using('Rekindling', seen) });
  assert.deepEqual(seen, [8]);
  assert.equal(viewOf(state, who).hp, viewOf(state, who).max_hp);
});

// --- 3. spellcasting abilities ----------------------------------------------------------------------------

const lineOf = (state, who, ability) => viewOf(state, who).spellcasting.find((x) => x.ability === ability);

test('Weird Words use Wisdom, also with a Magic Initiate whose list has Charm Person', () => {
  const who = hero('monk', 6, { wanted: ['warrior-of-the-weird-sisterhood', 'int'], background: 'sage', bonus: { con: 1, int: 1, wis: 1 }, name: 'sage-sister' });
  const start = scene([`${who} C3`], ['bandit E3'], who);
  const [own, feat] = [lineOf(start, who, 'wis'), lineOf(start, who, 'int')];
  assert.ok(own.save_dc > feat.save_dc);
  for (const id of ['charm-person', 'hold-person']) {
    const option = legalOptions(start).find((o) => o.action.spell === id && o.action.free);
    assert.equal(only(take(start, option, { dice: [FAIL] }).events, 'save')[0].dc, own.save_dc, id);
  }
});

test('a lineage\'s spells use the ability chosen for the species', () => {
  const lineages = [
    ['tiefling', 'abyssal', ['poison-spray', 'ray-of-sickness', 'hold-person']],
    ['elf', 'high', ['prestidigitation', 'detect-magic', 'misty-step']],
    ['gnome', 'forest', ['minor-illusion', 'speak-with-animals']],
  ];
  for (const [species, lineage, spells] of lineages) {
    const option = content.catalog.species[species].grants.choices.find(({ id }) => ['legacy', 'lineage'].includes(id)).options.find(({ id }) => id.startsWith(lineage));
    const who = hero('fighter', 5, { species, wanted: [option.id, 'cha', 'int'], background: 'sage', bonus: { con: 1, int: 1, wis: 1 }, name: `sage-${species}` });
    const start = scene([`${who} C3`], ['ogre H3'], who, tough('ogre'));
    const line = viewOf(start, who).spellcasting.find((x) => x.source !== 'Magic Initiate');
    for (const id of spells) assert.ok(line.spells.includes(id), `${species}: ${id}, not only ${line.spells}`);
  }
});
