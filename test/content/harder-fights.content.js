// The harder versions of the playtest fights: the same party on the same map against the same
// enemies and more, worth more than a Moderate fight and no more than a High one (SRD page 202).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadContent } from '../../src/run/content.js';

const { setups, catalog } = await loadContent();
/** XP for each character of level 3. */
const MODERATE = 225;
const HIGH = 400;
const worth = ({ members }) => members.reduce((sum, { use }) => sum + catalog.monsters[use].xp, 0);

for (const id of ['the-crowd', 'two-blades', 'empty-armor', 'they-want-the-witch', 'the-forest-road']) {
  test(`${id} has a harder version within the High budget`, () => {
    const [easy, hard] = [setups.get(id), setups.get(`${id}-harder`)];
    const [party, enemies] = hard.sides;
    assert.equal(hard.map, easy.map);
    assert.deepEqual(party, easy.sides[0]);
    assert.deepEqual(enemies.members.slice(0, easy.sides[1].members.length), easy.sides[1].members);
    assert.ok(worth(enemies) > MODERATE * party.members.length, `${worth(enemies)} XP`);
    assert.ok(worth(enemies) <= HIGH * party.members.length, `${worth(enemies)} XP`);
  });
}
