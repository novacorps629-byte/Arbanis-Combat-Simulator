// A fight made up by hand, with a witch in it, so that every number a report needs can be
// checked against ones worked out on paper. It needs neither the rules engine nor the witch.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { tallyFight } from '../../src/run/tally.js';
import { addTally, createTotals } from '../../src/run/totals.js';

const plain = (d20, bonus, more = {}) => ({ dice: [d20], d20, mods: [{ source: 'bonus', value: bonus }], total: d20 + bonus, ...more });

/** Numbers the events and gives each one the round and the turn it was in. */
export function numbered(events) {
  let round = 0;
  let turn = null;
  return events.map((event, i) => {
    if (event.type === 'turn') ({ round, who: turn } = event);
    return { n: i + 1, turn, ...event, round };
  });
}

export const creatures = [
  { id: 'ailsa', name: 'Ailsa', side: 'party', at: 'C7', ac: 12, hp: 20, max: 20, has: {
    'uses:hagstone': { name: 'Hagstone', max: 1, left: 1 },
    'item:healing-draught': { name: 'Healing Draught', max: 2, left: 2 },
  } },
  { id: 'crann', name: 'Crann', side: 'party', at: 'D7', ac: 13, hp: 5, max: 5, owner: 'ailsa', has: {} },
  { id: 'halvard', name: 'Halvard', side: 'party', at: 'E6', ac: 17, hp: 30, max: 30, has: {} },
  { id: 'tough-1', name: 'Tough 1', side: 'enemies', at: 'O4', ac: 12, hp: 32, max: 32, has: {} },
  { id: 'tough-2', name: 'Tough 2', side: 'enemies', at: 'O6', ac: 12, hp: 32, max: 32, has: {} },
];

/** Five rounds in which the witch does each of the things that have to be counted. */
export const witchFight = () => numbered([
  { type: 'fight', setup: 'made-up', map: 'field', seed: 1, rules: { srd: '1' }, creatures: structuredClone(creatures) },
  { type: 'order', order: ['ailsa', 'halvard', 'tough-1', 'tough-2'] },

  // Round 1. The Knotted Cord holds Tough 1, which loses its turn.
  { type: 'turn', round: 1, who: 'ailsa' },
  { type: 'action', who: 'ailsa', does: 'Knotted Cord', target: 'tough-1' },
  { type: 'save', who: 'tough-1', ability: 'str', ...plain(5, 2), dc: 13, success: false, cause: 'Knotted Cord' },
  { type: 'condition', who: 'tough-1', condition: 'Paralyzed', gained: true, cause: 'Knotted Cord', by: 'ailsa' },
  { type: 'attack', who: 'crann', target: 'tough-2', with: 'Beak', ...plain(15, 4), ac: 12, hit: true },
  { type: 'damage', who: 'crann', cause: 'Beak', parts: [], total: 3 },
  { type: 'hp', who: 'tough-2', change: 'damage', from: 32, to: 29, max: 32, cause: 'Beak' },
  { type: 'turn', round: 1, who: 'halvard' },
  { type: 'attack', who: 'halvard', target: 'tough-1', with: 'Greatsword', ...plain(12, 5), ac: 12, hit: true },
  { type: 'damage', who: 'halvard', cause: 'Greatsword', parts: [], total: 10 },
  { type: 'hp', who: 'tough-1', change: 'damage', from: 32, to: 22, max: 32, cause: 'Greatsword' },
  { type: 'turn', round: 1, who: 'tough-1' },
  // Tough 2 would have hit with its 17. Hagstone makes it roll again.
  { type: 'turn', round: 1, who: 'tough-2' },
  { type: 'choice', who: 'ailsa', kind: 'roll_reaction', question: 'Hagstone?' },
  { type: 'answer', who: 'ailsa', kind: 'roll_reaction', use: true },
  { type: 'resource', who: 'ailsa', resource: 'uses:hagstone', from: 0, to: 1 },
  { type: 'attack', who: 'tough-2', target: 'halvard', with: 'Mace', dice: [17, 4], d20: 4, mods: [{ source: 'bonus', value: 4 }], total: 8, ac: 17, hit: false, reroll: { cause: 'Hagstone', from: 17, again: 4 } },

  // Round 2. A Smoke Pot, and a miss that it made and one that would have missed anyway.
  { type: 'turn', round: 2, who: 'ailsa' },
  { type: 'action', who: 'ailsa', does: 'Smoke Pot' },
  { type: 'zone-added', zone: 'zone-1', label: 'Smoke Pot', by: 'ailsa', obscures: 'heavy' },
  { type: 'turn', round: 2, who: 'halvard' },
  { type: 'action', who: 'halvard', does: 'Dodge' },
  { type: 'turn', round: 2, who: 'tough-1' },
  { type: 'condition', who: 'tough-1', condition: 'Paralyzed', gained: false },
  { type: 'attack', who: 'tough-1', target: 'halvard', with: 'Mace', dice: [16, 3], mode: 'disadvantage', why: ["Disadvantage: Tough 1 can't see Halvard"], d20: 3, mods: [{ source: 'bonus', value: 4 }], total: 7, ac: 17, hit: false },
  { type: 'turn', round: 2, who: 'tough-2' },
  { type: 'attack', who: 'tough-2', target: 'halvard', with: 'Mace', dice: [2, 9], mode: 'disadvantage', why: ["Disadvantage: Tough 2 can't see Halvard"], d20: 2, mods: [{ source: 'bonus', value: 4 }], total: 6, ac: 17, hit: false },

  // Round 3. Two brews, an omen that turns a hit into a miss, and a hit on Halvard.
  { type: 'turn', round: 3, who: 'ailsa' },
  { type: 'zone-ended', zone: 'zone-1' },
  { type: 'action', who: 'ailsa', does: 'Dash' },
  { type: 'turn', round: 3, who: 'halvard' },
  { type: 'action', who: 'halvard', does: 'Dodge' },
  { type: 'turn', round: 3, who: 'tough-1' },
  { type: 'attack', who: 'tough-1', target: 'halvard', with: 'Mace', ...plain(18, 4), ac: 17, hit: true },
  { type: 'damage', who: 'tough-1', cause: 'Mace', parts: [], total: 40 },
  { type: 'hp', who: 'halvard', change: 'damage', from: 30, to: 0, max: 30, cause: 'Mace' },
  { type: 'status', who: 'halvard', status: 'down', cause: 'Mace' },
  { type: 'condition', who: 'halvard', condition: 'Unconscious', gained: true, cause: 'Mace', by: 'tough-1' },
  { type: 'turn', round: 3, who: 'tough-2' },
  { type: 'attack', who: 'tough-2', target: 'ailsa', with: 'Mace', dice: [10], d20: 10, mods: [{ source: 'bonus', value: 4 }, { source: 'Ill Omen', value: -3, dice: [3], who: 'ailsa' }], total: 11, ac: 12, hit: false },

  { type: 'turn', round: 4, who: 'ailsa' },
  { type: 'action', who: 'ailsa', does: 'Healing Draught', target: 'halvard' },
  { type: 'roll', who: 'ailsa', cause: 'Healing Draught', dice: [4, 4], total: 10 },
  { type: 'hp', who: 'halvard', change: 'healing', from: 0, to: 10, max: 30, cause: 'Healing Draught' },
  { type: 'condition', who: 'halvard', condition: 'Unconscious', gained: false },
  { type: 'turn', round: 4, who: 'halvard' },
  { type: 'action', who: 'halvard', does: 'Second Wind' },
  { type: 'hp', who: 'halvard', change: 'healing', from: 10, to: 15, max: 30, cause: 'Second Wind' },
  { type: 'attack', who: 'halvard', target: 'tough-1', with: 'Greatsword', ...plain(12, 5), ac: 12, hit: true },
  { type: 'damage', who: 'halvard', cause: 'Greatsword', parts: [], total: 30 },
  { type: 'hp', who: 'tough-1', change: 'damage', from: 22, to: 0, max: 32, cause: 'Greatsword' },
  { type: 'status', who: 'tough-1', status: 'dead', cause: 'Greatsword' },
  { type: 'turn', round: 4, who: 'tough-2' },
  { type: 'action', who: 'tough-2', does: 'Dash' },

  { type: 'turn', round: 5, who: 'ailsa' },
  { type: 'action', who: 'ailsa', does: 'Healing Draught', target: 'halvard' },
  { type: 'roll', who: 'ailsa', cause: 'Healing Draught', dice: [4, 4], total: 10 },
  { type: 'hp', who: 'halvard', change: 'healing', from: 15, to: 25, max: 30, cause: 'Healing Draught' },
  { type: 'end', winner: 'party', reason: 'fled', rounds: 5 },
]);

/** Saves fights as a finished result, the way a batch does. */
export function saveResult(root, name, fights, change = {}) {
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  const totals = createTotals('party');
  fights.forEach((events) => addTally(totals, tallyFight(events)));
  const summary = {
    format: 1, simulator: '1.0.0', kind: 'fight', seed: 1, fights: fights.length, rules: { srd: '1' }, side: 'party',
    plan: { id: 'made-up', name: 'The made-up fight', sayAs: ['fight nine'], kind: 'fight', parts: [], changes: [] },
    tactics: { wanted: 'fast', used: 'fast' }, totals, ...change,
  };
  writeFileSync(join(folder, 'summary.json'), JSON.stringify(summary));
  writeFileSync(join(folder, 'events.jsonl.gz'), gzipSync(fights.flatMap((events, i) => events.map((e) => `${JSON.stringify({ fight: i + 1, ...e })}\n`)).join('')));
  return folder;
}
export const newFolder = () => mkdtempSync(join(tmpdir(), 'arbanis-results-'));
