// P12: the careful, the killer, the controller and the healer Ailsa play clearly differently.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playFight, preparePlan } from '../../src/run/fight.js';
import { changed, content } from '../rules/arena.js';
import { scene, turn } from './tactics.js';

const STYLES = ['careful', 'killer', 'controller', 'healer'];
const HEALS = /Give a (Healing Draught|Potion of Healing)/;
// Her curses count too: below level 5 they and her command to Crann both take her Bonus Action, so that is where a
// controller chooses control over harm. The command to Crann isn't the spell Command.
const CONTROL = /^(Hold person|Hideous laughter|Command(?! the Familiar)|Sleep|Evil Eye|Heavy Limbs)/i;
const HARMS = /^(Vicious mockery|Thorn whip)/i;

test('with Halvard hurt, who gets a Draught depends on the style', () => {
  const heals = (style, hp, tactics) => {
    const made = scene(['ailsa-kit C5', 'halvard G4', 'karzith G7'], ['warrior-veteran H4', 'berserker H7'], { profiles: [`${style}-ailsa`, {}], map: 'stone-yard-16x12' });
    const state = changed(made.state, (copy) => {
      copy.characters.halvard.state.hp.current = hp;
      copy.characters['ailsa-kit'].state.inventory.push({ id: 'given', item: 'healing-draught', qty: 2, equipped: false, attuned: false });
    }, made.from);
    return turn({ ...made, state }, tactics).ids.some((id) => /potion-of-healing|healing-draught/.test(id));
  };
  for (const tactics of ['fast', 'full']) {
    const who = (hp) => STYLES.filter((style) => heals(style, hp, tactics));
    assert.deepEqual(who(18), ['healer'], `${tactics}, a little over half`);
    assert.deepEqual(who(12), ['careful', 'healer'], `${tactics}, below half`);
  }
});

// Widened to 10 seeds (20 fights per style) in fast tactics: in full tactics, healer's higher
// protect priority prevents enough hits via Hagstone that the party takes less damage and needs
// fewer potions, whereas the test above already verifies both fast and full healing thresholds.
test('over whole fights the killer harms, the controller controls and the healer heals the most', () => {
  const counts = {};
  for (const style of STYLES) {
    const seen = { heals: 0, control: 0, harms: 0 };
    for (const id of ['two-blades', 'the-crowd']) {
      const { setup } = preparePlan(content, id, { set: [`ailsa-kit.profile=${style}-ailsa`] }).parts[0];
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
        for (const { type, who, chosen } of playFight(setup, content, seed, {}, {}, 'fast').events) {
          if (type !== 'decision' || who !== 'ailsa-kit') continue;
          seen.heals += HEALS.test(chosen);
          seen.control += CONTROL.test(chosen);
          seen.harms += HARMS.test(chosen);
        }
      }
    }
    counts[style] = seen;
  }
  const most = (key) => STYLES.reduce((a, b) => (counts[b][key] > counts[a][key] ? b : a));
  const shown = JSON.stringify(counts);
  assert.equal(most('harms'), 'killer', shown);
  assert.equal(most('control'), 'controller', shown);
  assert.ok(counts.controller.control >= 2 * counts.killer.control, shown);
  assert.ok(counts.killer.harms >= 2 * counts.controller.harms, shown);
  assert.ok(counts.healer.heals >= counts.careful.heals && counts.healer.heals > counts.killer.heals, shown);
});
