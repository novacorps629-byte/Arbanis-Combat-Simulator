// P02 engine trial: Hagstone, the known hit and save chances, and the same fight on every system.
//
//   npm run trial

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  applyEncounterAction,
  castSpell,
  combatantFromCharacter,
  combatantFromMonster,
  computePlaySheet,
  createState,
  makeAttack,
  scriptedRng,
} from '../../engine/dist/node.js';
import { catalog, character, engineRng, Fight, logText, PARTY, runFight1 } from './fight.js';

const BANDIT = combatantFromMonster(catalog.monsters.bandit);
const VETERAN = combatantFromMonster(catalog.monsters['warrior-veteran']);
const FIGHTER = combatantFromCharacter(PARTY.fighter, createState(PARTY.fighter, catalog), catalog);
const ROLLS = 100_000;
const CHARGES = computePlaySheet(PARTY.wizard, createState(PARTY.wizard, catalog), catalog).play.uses
  .find((u) => u.name === 'Charm Charges').key;

// --- known numbers ----------------------------------------------------------------------------

/** How often `attempt` succeeds, given our seeded dice. */
function share(seed, attempt) {
  const rng = engineRng(seed);
  let wins = 0;
  for (let i = 0; i < ROLLS; i++) if (attempt(rng)) wins++;
  return wins / ROLLS;
}

/** Within four standard errors of the true chance: a correct engine fails this 1 time in 15,000. */
function assertShare(actual, expected) {
  const margin = 4 * Math.sqrt((expected * (1 - expected)) / ROLLS);
  assert.ok(Math.abs(actual - expected) <= margin, `${actual} is not ${expected} within ${margin}`);
}

const banditHits = (rng, mode) =>
  makeAttack(BANDIT, 'Scimitar', FIGHTER, { mode, within_5ft: true, rng }).hit;

test('a Bandit hits AC 17 on 7 of the 20 faces: 35 percent', (t) => {
  assert.equal(FIGHTER.armor_class, 17);
  let hits = 0;
  for (let d20 = 1; d20 <= 20; d20++) if (banditHits(scriptedRng([d20, 3, 3]), 'normal')) hits++;
  assert.equal(hits, 7);
  const rolled = share(1, (rng) => banditHits(rng, 'normal'));
  t.diagnostic(`rolled ${ROLLS} times: ${(rolled * 100).toFixed(2)} percent`);
  assertShare(rolled, 0.35);
});

test('with Advantage it hits on 231 of the 400 pairs: 57.75 percent', (t) => {
  let hits = 0;
  for (let a = 1; a <= 20; a++) {
    for (let b = 1; b <= 20; b++) if (banditHits(scriptedRng([a, b, 3, 3]), 'advantage')) hits++;
  }
  assert.equal(hits, 231);
  const rolled = share(2, (rng) => banditHits(rng, 'advantage'));
  t.diagnostic(`rolled ${ROLLS} times: ${(rolled * 100).toFixed(2)} percent`);
  assertShare(rolled, 0.5775);
});

test('Hold Person at DC 14 paralyzes the Veteran on 13 of the 20 faces: 65 percent', (t) => {
  // Wisdom 18, like Karzith: 8 + 2 + 4 = 14.
  const scores = { str: 14, dex: 8, con: 13, int: 10, wis: 16, cha: 12 };
  const build = character('Cleric', 'cleric', 'acolyte', { wis: 2, cha: 1 }, ['hold-person'], scores);
  const cleric = combatantFromCharacter(build, createState(build, catalog), catalog);
  const paralyzes = (rng) => {
    const cast = castSpell(cleric, catalog.spells['hold-person'], [VETERAN], { rng });
    assert.equal(cast.targets[0].save.dc, 14);
    return cast.targets[0].conditions.includes('paralyzed');
  };
  let held = 0;
  for (let d20 = 1; d20 <= 20; d20++) if (paralyzes(scriptedRng([d20]))) held++;
  assert.equal(held, 13);
  const rolled = share(3, paralyzes);
  t.diagnostic(`rolled ${ROLLS} times: ${(rolled * 100).toFixed(2)} percent`);
  assertShare(rolled, 0.65);
});

// --- Hagstone ---------------------------------------------------------------------------------

/**
 * The Wizard and the Fighter against two Bandits, on the Bandits' turns. `wizardFeet` is how far
 * the Wizard stands from the Fighter, who has a Bandit on either side.
 */
function ambush({ wizardFeet = 10, settings } = {}) {
  const fight = new Fight({ wizard: PARTY.wizard, fighter: PARTY.fighter }, scriptedRng([]), settings);
  const roll = (dice, action) => {
    fight.rng = scriptedRng(dice);
    return fight.act(action);
  };
  roll([], { type: 'add_character', character: 'wizard', side: 'party' });
  roll([], { type: 'add_character', character: 'fighter', side: 'party' });
  for (let i = 0; i < 2; i++) roll([], { type: 'add_monster', monster: 'bandit', side: 'enemies' });
  const places = { fighter: [20, 5], bandit: [21, 5], 'bandit-2': [19, 5], wizard: [20 - wizardFeet / 5, 6] };
  for (const [id, [x, y]] of Object.entries(places)) roll([], { type: 'place', id, x, y });
  ['bandit', 'bandit-2', 'wizard', 'fighter'].forEach((id, i) =>
    roll([], { type: 'set_initiative', id, value: 20 - i }));
  roll([], { type: 'start' });
  return {
    fight,
    roll,
    swing: (dice, id = 'bandit', target = 'fighter') =>
      roll(dice, { type: 'attack', id, target, attack: 'Scimitar' }),
    charges: () => 3 - (fight.states.wizard.uses_spent[CHARGES] ?? 0),
    reactionUsed: () => fight.get('wizard').used.reaction,
  };
}

test('Hagstone rerolls a hit, keeps the lower die, and spends a charge and her Reaction', () => {
  const s = ambush();
  const { result, notes } = s.swing([15, 4]); // 15 + 3 hits AC 17; 4 + 3 misses
  assert.equal(result.hit, false);
  assert.equal(result.total, 7);
  assert.equal(result.damage, null);
  assert.deepEqual([result.reroll.from, result.reroll.again, result.reroll.d20], [15, 4, 4]);
  assert.ok(notes.includes('Wizard uses Hagstone: the d20 is rolled again, 15 then 4, and the lower counts.'));
  assert.equal(s.charges(), 2);
  assert.equal(s.reactionUsed(), true);
});

test('a higher reroll changes nothing, and the charge and Reaction are still spent', () => {
  const s = ambush();
  const { result } = s.swing([15, 18, 3]);
  assert.equal(result.hit, true);
  assert.equal(result.total, 18);
  assert.equal(s.charges(), 2);
  assert.equal(s.reactionUsed(), true);
});

test('Hagstone can cancel a Critical Hit: into a miss, or into a normal hit', () => {
  const missed = ambush().swing([20, 2]).result;
  assert.deepEqual([missed.hit, missed.critical_hit], [false, false]);
  const normal = ambush().swing([20, 16, 3]).result; // one damage die, not two
  assert.deepEqual([normal.hit, normal.critical_hit, normal.total], [true, false, 19]);
  const still = ambush().swing([20, 20, 3, 4]).result;
  assert.deepEqual([still.hit, still.critical_hit], [true, true]);
});

test('Hagstone replaces the die that counted when the attack had Advantage', () => {
  const s = ambush();
  const { result } = s.roll([9, 17, 12], {
    type: 'attack', id: 'bandit', target: 'fighter', attack: 'Scimitar', mode: 'advantage',
  });
  assert.deepEqual([result.reroll.from, result.reroll.d20, result.hit], [17, 12, false]);
});

test('Hagstone protects the Wizard too', () => {
  const s = ambush({ wizardFeet: 10 });
  s.roll([], { type: 'place', id: 'wizard', x: 21, y: 6 });
  assert.equal(s.swing([12, 1], 'bandit', 'wizard').result.critical_miss, true);
  assert.equal(s.charges(), 2);
});

test('Hagstone works at 60 feet and is refused beyond it', () => {
  const near = ambush({ wizardFeet: 60 });
  assert.equal(near.swing([15, 4]).result.hit, false);
  const far = ambush({ wizardFeet: 65 });
  const { result } = far.swing([15, 3]);
  assert.equal(result.hit, true);
  assert.equal(result.reroll, undefined);
  assert.equal(far.charges(), 3);
  assert.equal(far.reactionUsed(), false);
});

test('Hagstone is refused with no Reaction left, and comes back on her next turn', () => {
  const s = ambush();
  assert.equal(s.swing([15, 4]).result.hit, false);
  s.roll([], { type: 'next_turn' });
  assert.equal(s.swing([15, 3], 'bandit-2').result.hit, true);
  assert.equal(s.charges(), 2);
  for (let i = 0; i < 3; i++) s.roll([], { type: 'next_turn' }); // the Wizard, the Fighter, the Bandit
  assert.equal(s.swing([15, 4]).result.hit, false);
  assert.equal(s.charges(), 1);
});

test('Hagstone is refused with no charges left', () => {
  const s = ambush();
  for (let use = 1; use <= 3; use++) {
    assert.equal(s.swing([15, 4]).result.hit, false);
    for (let i = 0; i < 4; i++) s.roll([], { type: 'next_turn' });
  }
  assert.equal(s.charges(), 0);
  assert.equal(s.reactionUsed(), false);
  assert.equal(s.swing([15, 3]).result.hit, true);
});

test('Hagstone is offered only for a hit on her side', () => {
  const s = ambush();
  assert.equal(s.swing([5]).result.hit, false); // a miss
  s.roll([], { type: 'next_turn' });
  s.roll([], { type: 'next_turn' });
  s.roll([], { type: 'next_turn' });
  const ally = s.roll([15, 3, 3], { type: 'attack', id: 'fighter', target: 'bandit', attack: 'Greatsword' });
  assert.equal(ally.result.hit, true);
  assert.equal(s.charges(), 3);
  assert.equal(s.reactionUsed(), false);
});

test('Hagstone also rerolls a spell attack', () => {
  const enemyWizard = { ...PARTY.wizard, name: 'Enemy' };
  const fight = new Fight({ wizard: PARTY.wizard, fighter: PARTY.fighter, enemy: enemyWizard }, scriptedRng([]));
  for (const [id, side] of [['wizard', 'party'], ['fighter', 'party'], ['enemy', 'enemies']]) {
    fight.act({ type: 'add_character', character: id, side });
    fight.act({ type: 'set_initiative', id, value: id === 'enemy' ? 20 : 10 });
  }
  fight.act({ type: 'start' });
  // The last die is damage: an Evoker's cantrip deals half on a miss (Potent Cantrip).
  fight.rng = scriptedRng([19, 2, 6]);
  const { result } = fight.act({ type: 'cast', id: 'enemy', spell: 'fire-bolt', targets: ['fighter'] });
  assert.deepEqual([result.targets[0].attack.hit, result.targets[0].attack.reroll.d20], [false, 2]);
});

test('Hagstone can wait for an answer, and saying no lets the hit stand', () => {
  for (const [use, dice, hit, charges] of [[true, [4], false, 2], [false, [3], true, 3]]) {
    const s = ambush({ settings: { decisions_by: { wizard: 'ask' } } });
    const { pending } = s.swing([15]);
    assert.equal(pending.question, "Wizard: use Hagstone on Bandit's attack roll with Scimitar (18 vs 17)?");
    assert.equal(s.roll(dice, { type: 'decide', use }).result.hit, hit);
    assert.equal(s.charges(), charges);
  }
});

// --- the same fight everywhere ----------------------------------------------------------------

test('seeds 1 to 10 give the same Fight 1, die for die, as the saved fingerprints', () => {
  const saved = JSON.parse(readFileSync(new URL('./fight-1-fingerprints.json', import.meta.url), 'utf8'));
  const now = {};
  for (let seed = 1; seed <= 10; seed++) {
    now[seed] = createHash('sha256').update(logText(seed, runFight1(seed).log)).digest('hex');
  }
  assert.deepEqual(now, saved);
});

test('trying an action out leaves the fight as it was', () => {
  const s = ambush();
  const before = JSON.stringify([s.fight.encounter, s.fight.states]);
  applyEncounterAction(
    s.fight.encounter,
    { type: 'attack', id: 'bandit', target: 'fighter', attack: 'Scimitar' },
    { ...s.fight.context(), rng: scriptedRng([15, 4]) },
  );
  assert.equal(JSON.stringify([s.fight.encounter, s.fight.states]), before);
});
