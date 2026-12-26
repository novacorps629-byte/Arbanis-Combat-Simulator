// An animal that can charge uses its own attack (SRD 5.2.1, such as the Boar's Gore), not a mere
// Unarmed Strike.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playOut, scene } from './tactics.js';

test('a Boar gores, and does not just butt', () => {
  const ids = [];
  playOut(scene(['boar C5'], ['ogre F5'], { profiles: [{}, {}], seed: 1 }), (_, { who, id }) => { if (who === 'boar') ids.push(id); });
  assert.ok(ids.some((id) => id.startsWith('attack:Gore')) && !ids.some((id) => id.includes('Unarmed')), ids.join());
});
