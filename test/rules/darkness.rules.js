// P19: seeing past ordinary darkness (D14). Darkness is a matter of whether the creature looked at
// stands in it (page 11), and not of what lies between. Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, observe } from '../../src/rules/fight.js';
import { attack, content, fight, onTurnOf, withDiceIn } from './arena.js';

// A dark field with one torch on the right: bright for 5 feet around it, and dim for 10 more.
const torch = { at: [16.5, 5.5], bright: 5, dim: 10 };

/** The Bandit in the dark at E6 shoots at a Commoner, who has no Darkvision either. */
function shoot(at, squares = {}) {
  const map = { ...content.maps.get('open-field-20x12'), id: 'night', light: 'dark', lights: [torch], squares };
  const from = { ...content, maps: new Map([...content.maps, ['night', map]]) };
  const state = onTurnOf(fight(['bandit E6'], [`commoner ${at}`], { map: 'night', from }), 'bandit', () => {}, from);
  const { events } = applyOption(withDiceIn(from, state, [20, 2], [20, 3]), attack(state, 'Light Crossbow', 'commoner'));
  const { mode, why } = events.find(({ type }) => type === 'attack');
  return { mode, why, seen: observe(state, 'left').creatures.find(({ id }) => id === 'commoner').seen };
}

test('someone standing in light is seen across a dark area, and has no Disadvantage against it', () => {
  // The Commoner can't see the Bandit in the dark, which gives the Bandit Advantage (page 14).
  const { seen, mode, why } = shoot('Q6');
  assert.equal(seen, true);
  assert.equal(mode, 'advantage', JSON.stringify(why));
});

test('someone standing in the dark is not seen, from any distance', () => {
  const near = shoot('H6');
  assert.equal(near.seen, false);
  assert.equal(near.mode, undefined, 'neither sees the other, so the two cancel out');
  assert.ok(near.why.length >= 2);
});

test('heavy smoke between them does hide someone in the light', () => {
  const smoke = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`J${i + 1}`, 'heavy']));
  assert.equal(shoot('Q6', { obscured: smoke }).seen, false);
});
