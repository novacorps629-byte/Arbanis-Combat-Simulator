// Three mistakes that stopped a fight in the comparisons of whole parties (30 December 2026).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whyNot } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, hp, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const wise = hero('fighter', 10, { wanted: ['spellwise', 'greatsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, scores: { str: 15, int: 14, con: 13, dex: 12, wis: 10, cha: 8 }, name: 'wise-10' });
const barbarian = hero('barbarian', 11, { wanted: ['berserker', 'greataxe'] });
content.characters.set('wizard', caster('Wizard', 'wizard', 9, ['slow', 'haste', 'hold-person', 'counterspell']));

const modifier = (label, by, on, how) => ({
  kind: 'modifier', label, by, on, ends: null, damage: null, concentration: false,
  modifier: { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0, ...how },
});

test('Relentless Rage has no limit: the eleventh use since a rest is asked for and rolled as well', () => {
  const before = duel([`${barbarian} C3`], ['ogre D3'], {
    turn: 'ogre',
    change: (copy) => {
      const { state } = copy.characters[barbarian];
      state.active = ['barbarian:rage'];
      state.hp.current = 2;
      state.uses_spent = { 'barbarian:relentless-rage': 10 };
    },
  });
  const { state, asked } = take(before, `attack:Greatclub:${barbarian}`, { dice: [[20, 19]], answers: { 'Relentless Rage': 'use' } });
  assert.ok(asked.some((text) => /DC 60.*Relentless Rage/.test(text)));
  assert.equal(hp(state, barbarian), 0, 'nobody makes that save');
  assert.equal(sheet(state, barbarian).play.uses.find(({ key }) => key.endsWith(':relentless-rage')).spent, 10);
});

test('whoever falls while a spell is cast at them is no target any more, and the slot is spent', () => {
  // The wizard casts Slow at both. The mage answers with Counterspell, and falls to an Interrupting Strike.
  const slow = (more) => {
    const before = duel(['wizard C6', `${wise} C3`], ['mage D3', ...more], {
      turn: 'wizard',
      change: (copy, find) => {
        copy.encounter.marks.push({ kind: 'studied', label: 'Study Opponent', by: wise, on: 'mage', ends: null, damage: null });
        find('mage').hp = 3;
      },
    });
    return { before, ...take(before, 'spell:slow', {
      change: { area: { point: { x: 2, y: 2 } }, unaffected: ['wizard', wise] },
      dice: [[20, 15], [6, 3], [6, 3], [6, 3], [6, 3], ...more.map(() => [20, 2])],
      answers: { Counterspell: 'use', 'use Reaction': 'strike:Greatsword' },
    }) };
  };
  for (const more of [['ogre E3'], []]) {
    const { state, events } = slow(more);
    assert.equal(get(state, 'mage').defeated, true);
    assert.deepEqual(only(events, 'save').map(({ who, cause }) => [who, cause]), more.map(() => ['ogre', 'Slow']));
    assert.equal(sheet(state, 'wizard').play.spell_slots.find(({ level }) => level === 3).spent, 1);
    assert.equal(get(state, 'wizard').used.action, true);
  }
});

test("Sanctuary doesn't hide that a target has Total Cover", () => {
  const around = modifier('Resilient Sphere', 'ogre', 'ogre', { enclosed: true });
  // A DC that is never made, and one that always is.
  for (const sanctuary of [40, 1]) {
    const ward = modifier('Sanctuary', 'wizard', 'wizard', { sanctuary });
    const at = (...marks) => duel(['wizard C3'], ['ogre D3'], { turn: 'ogre', change: (copy) => copy.encounter.marks.push(...marks) });
    const hit = { action: { type: 'attack', id: 'ogre', attack: 'Greatclub', target: 'wizard' } };
    assert.match(whyNot(at(ward, around), hit).join(), /Total Cover/, `DC ${sanctuary}`);
    assert.deepEqual(whyNot(at(ward), hit), [], `DC ${sanctuary}`);
  }
});
