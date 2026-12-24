// Every number in "What to record", worked out from a fight made up by hand (made-up.js), and
// the questions and comparisons that use them.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readableLog, readableRest } from '../../src/log/readable.js';
import { checkDay } from '../../src/run/formats.js';
import { compareResults } from '../../src/run/compare.js';
import { findNamed, plainly } from '../../src/run/names.js';
import { askResult, TOPICS } from '../../src/run/query.js';
import { percent } from '../../src/run/report.js';
import { findResult } from '../../src/run/results.js';
import { tallyFight } from '../../src/run/tally.js';
import { marginOf } from '../../src/run/totals.js';
import { creatures, newFolder, numbered, saveResult, witchFight } from './made-up.js';

const root = newFolder();
after(() => rmSync(root, { recursive: true, force: true }));
saveResult(root, 'forty', Array.from({ length: 40 }, witchFight));
const tally = tallyFight(witchFight());
const ask = (question, name = 'forty') => askResult(name, { ...question, root });
const uses = (ability) => tally.uses.filter((use) => use.ability === ability);

test('rounds, Hit Points left, who fell and who died', () => {
  assert.equal(tally.rounds, 5);
  assert.deepEqual([tally.creatures.halvard.hp, tally.creatures.halvard.dropped, tally.creatures.halvard.died], [25, 1, 0]);
  assert.deepEqual([tally.creatures['tough-1'].hp, tally.creatures['tough-1'].died], [0, 1]);
  assert.equal(tally.creatures.ailsa.dropped, 0);
});

test('enemy turns lost completely to the witch', () => {
  assert.deepEqual(tally.lost, [{ round: 1, who: 'tough-1', by: 'ailsa', cause: 'Knotted Cord' }]);
  assert.equal(tally.creatures['tough-1'].turns, 3);
  assert.equal(tally.creatures['tough-1'].lost, 1);
});

test('enemy attacks that missed because of her, and not the ones that would have missed anyway', () => {
  assert.deepEqual(tally.missed.map(({ round, who, by, cause }) => [round, who, by, cause]), [
    [1, 'tough-2', 'ailsa', 'Hagstone'],
    [2, 'tough-1', 'ailsa', 'Smoke Pot'],
    [3, 'tough-2', 'ailsa', 'Ill Omen'],
  ]);
});

test('damage counts only Hit Points really lost, and healing goes to whoever gave it', () => {
  assert.deepEqual(tally.creatures.halvard.damage, { Greatsword: 32 });
  assert.deepEqual(tally.creatures.crann.damage, { Beak: 3 });
  assert.deepEqual(tally.creatures['tough-1'].damage, { Mace: 30 });
  assert.deepEqual(tally.creatures.ailsa.healing, { 'Healing Draught': 20 });
  assert.deepEqual(tally.creatures.halvard.healing, { 'Second Wind': 5 });
});

test('the round each resource ran out', () => {
  assert.deepEqual(tally.ranOut, [{ who: 'ailsa', what: 'Hagstone', round: 1 }, { who: 'ailsa', what: 'Healing Draught', round: 5 }]);
});

test('turns with nothing worth doing, and two of them in a row', () => {
  assert.deepEqual([tally.creatures.halvard.empty, tally.creatures.halvard.emptyInARow], [2, 2]);
  assert.deepEqual([tally.creatures.ailsa.empty, tally.creatures.ailsa.emptyInARow], [1, 1]);
});

test('every use of Hagstone, the Knotted Cord, the Smoke Pot and an omen, and whether it changed the result', () => {
  for (const ability of ['hagstone', 'knotted-cord', 'smoke-pot', 'ill-omen']) {
    assert.deepEqual(uses(ability).map(({ who, changed }) => [who, changed]), [['ailsa', true]], ability);
  }
  const wasted = witchFight().map((e) => (e.reroll ? { ...e, dice: [17, 16], d20: 16, total: 20, hit: true, reroll: { ...e.reroll, again: 16 } } : e));
  assert.equal(tallyFight(wasted).uses.find(({ ability }) => ability === 'hagstone').changed, false);
});

test('a Reaction that the log tells twice is one use, and catching an ally is told apart', () => {
  const save = (who, success) => ({ type: 'save', who, ability: 'str', dice: [9], d20: 9, mods: [], total: 9, dc: 13, success, cause: 'Knotted Cord' });
  const { uses: [use, ...others] } = tallyFight(numbered([
    { type: 'fight', creatures: structuredClone(creatures) },
    { type: 'turn', round: 1, who: 'tough-1' },
    { type: 'reaction', who: 'ailsa', moment: 'leaves_reach', used: 'knotted-cord-out:reaction', label: 'Knotted Cord on Tough 1' },
    { type: 'action', who: 'ailsa', does: 'Knotted Cord', target: 'tough-1' },
    save('tough-1', false),
    save('halvard', false),
    { type: 'end', winner: null, reason: 'rounds', rounds: 1 },
  ]));
  assert.deepEqual(others, []);
  assert.deepEqual([use.name, use.target, use.changed, use.did], ['Knotted Cord', 'tough-1', true, { failed: 1, ownFailed: 1 }]);
});

test('every topic answers with a sentence that can be read aloud', async () => {
  const sentences = {
    rounds: 'A fight lasted 5 rounds on average.',
    hp: 'The party had 91 percent of all Hit Points left at the end of a fight on average.',
    dropped: 'Halvard fell most often, in 100 percent of the fights. Nobody died.',
    'turns-lost': 'Enemies lost 14 percent of their turns to the party.',
    missed: '120 enemy attacks missed because of the party, about 3 in each fight.',
    damage: "Halvard dealt the most damage, 32 in each fight, 91 percent of the party's.",
    healing: 'The party healed 25 Hit Points in each fight, 80 percent of it with brews.',
    resources: 'Ailsa ran out of Hagstone most often, in 100 percent of the fights, in round 1 on average.',
    'empty-turns': 'Halvard had nothing worth doing on 50 percent of their turns, the most of anyone.',
  };
  for (const [about, sentence] of Object.entries(sentences)) assert.equal((await ask({ about })).sentence, sentence);
  for (const about of Object.keys(TOPICS)) {
    const { sentence } = await ask({ about });
    assert.match(sentence, /^[A-Z0-9][A-Za-z0-9 ,.'-]+\.$/, about);
  }
});

test("a familiar's damage counts with its owner, and is also shown apart", async () => {
  const { sentence, lines } = await ask({ about: 'damage', who: 'ailsa' });
  assert.equal(sentence, "Ailsa dealt 3 damage in each fight, 9 percent of the party's.");
  assert.ok(lines.includes('  of which Crann: 3'));
});

test('counting an ability, with and without conditions', async () => {
  assert.equal((await ask({ count: 'hagstone' })).sentence, 'Hagstone was used 40 times in 40 fights, and changed the result 100 percent of the time.');
  const changed = await ask({ count: 'hagstone', where: ['changed-result'] });
  assert.equal(changed.sentence, 'Hagstone changed the result in 40 of 40 uses, 100 percent.');
  assert.deepEqual([changed.data.count, changed.data.of], [40, 40]);
  assert.equal((await ask({ count: 'healing-draught', where: ['round=4'] })).data.count, 40);
  assert.equal((await ask({ count: 'attack', where: ['hit=false', 'who=enemies'] })).data.count, 160);
  assert.equal((await ask({ count: 'attack', who: 'tough-1' })).data.count, 80);
  assert.equal((await ask({ count: 'hagstone', where: ['won=no'] })).data.count, 0);
  assert.match((await ask({ count: 'fireball' })).sentence, /^Nothing called fireball happened/);
});

test('an answer from fewer than 30 cases says so', async () => {
  saveResult(root, 'five', Array.from({ length: 5 }, witchFight));
  assert.match((await ask({ about: 'rounds' }, 'five')).sentence, /That is only 5 fights, too few to rely on\.$/);
  assert.match((await ask({ count: 'hagstone' }, 'five')).sentence, /That is only 5 uses, too few to rely on\.$/);
  assert.match((await ask({}, 'five')).sentence, /only 5 fights/);
});

test('questions that make no sense are refused in plain words', async () => {
  await assert.rejects(ask({ about: 'weather' }), /"weather" isn't something that can be asked about/);
  await assert.rejects(ask({ about: 'damage', who: 'gandalf' }), /Nobody called "gandalf"/);
  await assert.rejects(ask({ count: 'hagstone', where: ['often'] }), /isn't clear/);
  await assert.rejects(ask({ part: 2 }), /It is a single fight/);
  await assert.rejects(ask({}, 'nothing'), /There is no result called "nothing"/);
});

test('a result is found by its name, by "latest" and by the spoken name of its fight', () => {
  for (const said of ['forty', 'latest', 'The made-up fight', 'fight 9']) assert.ok(findResult(said, root).name, said);
});

test('comparing says whether the difference could be chance, and warns about different rules first', () => {
  const lost = () => witchFight().map((e) => (e.type === 'end' ? { ...e, winner: 'enemies' } : e));
  const mixed = (won) => Array.from({ length: 100 }, (_, i) => (i < won ? witchFight() : lost()));
  saveResult(root, 'half', mixed(50));
  saveResult(root, 'bit-more', mixed(55));
  saveResult(root, 'most', mixed(90), { rules: { srd: '2' } });
  const close = compareResults('half', 'bit-more', root);
  assert.equal(close.sentence, 'The second was won more often, 55 percent against 50 percent, but that could be chance.');
  assert.equal(close.clear, false);
  const far = compareResults('half', 'most', root);
  assert.equal(far.clear, true);
  assert.match(far.sentence, /^These two used different versions of the rules, so be careful comparing them\. The second was won more often, 90 percent against 50 percent, and that is more than chance\.$/);
  assert.ok(Math.abs(far.difference - 0.4) < 1e-9);
  assert.throws(() => compareResults('half', 'half', root), /same result/);
});

test('the margin of error is right, and never nothing', () => {
  // Wilson's limits for 50 of 100 are 40.4 and 59.6 percent.
  assert.ok(Math.abs(marginOf(50, 100) - 0.0962) < 0.0005);
  assert.ok(marginOf(0, 100) > 0.03);
  assert.deepEqual([percent(1, 1000), percent(999, 1000), percent(1, 2)], ['less than 1 percent', 'more than 99 percent', '50 percent']);
});

test('names are found the way they are spoken', () => {
  const entries = new Map([['the-crowd', { id: 'the-crowd', name: 'The crowd', sayAs: ['fight one'] }], ['two-blades', { id: 'two-blades' }]]);
  for (const said of ['the-crowd', 'Crowd', 'THE CROWD', 'fight 1', 'Fight one']) assert.equal(findNamed(entries, said, 'saved fight').id, 'the-crowd');
  assert.throws(() => findNamed(entries, 'three blades', 'saved fight'), /Did you mean two-blades\?/);
  assert.equal(plainly("Halvard's  Day!"), 'halvards day');
});

test('a day is checked: its fights, rests, healers and who is left out', () => {
  const setups = new Map([['a', { id: 'a', sides: [{ name: 'party', members: [{ use: 'halvard', at: 'A1' }] }, { name: 'enemies', members: [{ use: 'tough', at: 'C1' }] }] }]]);
  const characters = new Map([['halvard', {}]]);
  const day = (change = {}) => ({ id: 'd', name: 'D', type: 'day', parts: [{ fight: 'a' }, { rest: 'short' }, { fight: 'a' }], ...change });
  assert.deepEqual(checkDay(day(), { setups, characters }), []);
  assert.notDeepEqual(checkDay(day({ parts: [{ fight: 'b' }] }), { setups, characters }), []);
  assert.notDeepEqual(checkDay(day({ parts: [{ fight: 'a' }, { rest: 'nap' }] }), { setups, characters }), []);
  assert.notDeepEqual(checkDay(day({ healers: ['gandalf'] }), { setups, characters }), []);
});

test('a rest can be read: first aid, Hit Dice and what came back', () => {
  const names = new Map(creatures.map(({ id, name }) => [id, name]));
  const text = readableRest(numbered([
    { type: 'rest', rest: 'short' },
    { type: 'check', who: 'ailsa', ability: 'wis', skill: 'medicine', ...plain(9, 3, 'medicine'), dc: 10, success: true, cause: 'First aid' },
    { type: 'wait', who: 'halvard', dice: [3], hours: 3 },
    { type: 'hit-dice', who: 'halvard', dice: [9, 8], sides: 10, each: 3 },
    { type: 'hp', who: 'halvard', change: 'healing', from: 1, to: 24, max: 30, cause: 'Hit Dice', by: 'halvard' },
    { type: 'resource', who: 'halvard', resource: 'uses:fighter:action-surge', from: 1, to: 0 },
  ]), names);
  assert.equal(text, `# Short Rest

- Ailsa Wisdom (medicine) check, 9 + 3 = 12 against DC 10, succeeds.
- Halvard comes round after 3 hours.
- Halvard spends 2 Hit Dice, d10 (9, 8) with 3 added to each.
- Halvard heals 23, 24/30 (Hit Dice).
- Halvard gets back 1 of action surge.
`);
});
function plain(d20, value, source) {
  return { dice: [d20], d20, mods: [{ source, value }], total: d20 + value };
}

test('the commands ask, replay and compare work on saved results, and --json gives the same as data', () => {
  const sim = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../../bin/sim.js', import.meta.url)), ...args, '--results', root], { encoding: 'utf8' });
  const asked = sim('ask', 'forty', '--count', 'hagstone', '--where', 'changed-result');
  assert.equal(asked.stderr, '');
  assert.equal(asked.stdout.split('\n')[0], 'Hagstone changed the result in 40 of 40 uses, 100 percent.');
  assert.equal(JSON.parse(sim('ask', 'forty', '--count', 'hagstone', '--where', 'changed-result', '--json').stdout).count, 40);
  const replayed = sim('replay', 'forty', '--fight', '12');
  assert.match(replayed.stdout, /^This is fight 12 of 40 of The made-up fight, which the party won\.\n/);
  assert.ok(replayed.stdout.includes(readableLog(witchFight()).trimEnd()));
  assert.match(sim('compare', 'five', 'forty').stdout, /^Both were won equally often, 100 percent of the time\. At least one of them has fewer than 30/);
  const wrong = sim('replay', 'forty', '--fight', '41');
  assert.equal(wrong.status, 1);
  assert.equal(wrong.stderr, 'forty has 40 fights, so there is no number 41.\n');
  assert.match(sim('ask', 'forty', '--abuot', 'hp').stderr, /has no --abuot/);
});
