// Real batches: the same on any number of cores, a day that carries everything over, and one-off
// changes that leave the saved files alone. Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBatch } from '../../src/run/batch.js';
import { runCommand } from '../../src/run/commands.js';
import { loadContent } from '../../src/run/content.js';
import { preparePlan, tacticsFor } from '../../src/run/fight.js';
import { members, sumOf } from '../../src/run/report.js';
import { createFight } from '../../src/rules/fight.js';
import { afterFight, shortRest } from '../../src/rules/rest.js';
import { findResult, readFights } from '../../src/run/results.js';
import { tallyFight } from '../../src/run/tally.js';
import { newFolder } from './made-up.js';

const root = newFolder();
after(() => rmSync(root, { recursive: true, force: true }));
const content = await loadContent();
const home = fileURLToPath(new URL('../../', import.meta.url));
const saved = () => ['setups', 'profiles'].map((folder) => readdirSync(join(home, folder)).map((file) => readFileSync(join(home, folder, file), 'utf8')));

test('the same seed gives the same files on one core and on four', async () => {
  // Two rounds are enough to show it, and they keep this quick.
  const plan = preparePlan(content, 'fight one', { set: ['limits.maxRounds=2'] });
  const runs = [];
  for (const cores of [1, 4]) runs.push(await runBatch(plan, { fights: 20, seed: 7, cores, root, name: `on-${cores}` }));
  assert.deepEqual(runs.map(({ cores }) => cores), [1, 4]);
  for (const file of ['summary.json', 'events.jsonl.gz']) {
    assert.ok(readFileSync(join(runs[0].folder, file)).equals(readFileSync(join(runs[1].folder, file))), file);
  }
  const other = await runBatch(plan, { fights: 20, seed: 8, root, name: 'other-seed' });
  assert.ok(!readFileSync(join(runs[0].folder, 'events.jsonl.gz')).equals(readFileSync(join(other.folder, 'events.jsonl.gz'))));
});

test('the long day: three fights with short rests, and everything carries over as playtest_fights.md says', async () => {
  const plan = preparePlan(content, 'the long day');
  assert.deepEqual(plan.parts.map(({ setup, rest }) => setup?.id ?? rest), ['the-crowd', 'short', 'empty-armor', 'short', 'two-blades']);
  const suits = plan.parts[2].setup.sides.find(({ name }) => name === 'enemies').members;
  assert.equal(suits.length, 3);
  assert.ok(!suits.some(({ at }) => at === 'J7'));
  const [first] = plan.parts;
  assert.deepEqual(first.setup.sides[0].members.map(({ use }) => use), ['halvard', 'karzith', 'thalion', 'ailsa-kit']);
  assert.equal(plan.profiles.crann?.id, 'crann', "a familiar's tactics come along");

  await runBatch(plan, { fights: 10, seed: 1, root, name: 'days' });
  let rests = 0;
  for await (const { parts } of readFights(findResult('days', root))) {
    for (let i = 1; i + 1 < parts.length; i += 2) {
      const [before, rest, next] = [parts[i - 1], parts[i], parts[i + 1]].map(tallyFight);
      const start = parts[i + 1][0].creatures.filter(({ side }) => side === 'party');
      const old = parts[i - 1][0].creatures;
      for (const { id, owner } of old.filter(({ side }) => side === 'party')) {
        const now = start.find((c) => c.id === id);
        if (owner) {
          // Crann is called back unhurt, but what he has cast stays spent until a Long Rest.
          if (!now) assert.ok(!start.some((c) => c.id === owner), 'only a witch who is gone has no familiar');
          else assert.equal(now.has['daily:Conduit Spells#inflict-wounds'].left, before.creatures[id].left['Inflict Wounds']);
          continue;
        }
        const { died } = before.creatures[id];
        if (died || rest.creatures[id]?.died) {
          assert.equal(now, undefined, `${id} is dead and can't fight again`);
          continue;
        }
        rests++;
        const healed = parts[i].filter(({ type, who }) => type === 'hp' && who === id).reduce((sum, { from, to }) => sum + to - from, 0);
        assert.equal(now.hp, before.creatures[id].hp + healed, `${id}'s Hit Points`);
        const cast = parts[i].filter(({ type, who, level }) => type === 'action' && who === id && level).map(({ level }) => level);
        const kits = parts[i].filter(({ type, who, does }) => type === 'action' && who === id && does === "Healer's Kit").length;
        const dice = parts[i].filter(({ type, who }) => type === 'hit-dice' && who === id).reduce((sum, e) => sum + e.dice.length, 0);
        for (const [key, { name, max, left }] of Object.entries(now.has)) {
          let expected = before.creatures[id].left[name];
          if (['War Priest', 'Action Surge', 'Curse Points'].includes(name)) expected = max;
          else if (['Second Wind', 'Channel Divinity'].includes(name)) expected = Math.min(max, expected + 1);
          else if (key.startsWith('spell_slot:')) expected -= cast.filter((level) => key === `spell_slot:${level}`).length;
          else if (key.startsWith('hit_dice:')) expected -= dice;
          else if (name === "Healer's Kit") expected -= kits;
          assert.equal(left, expected, `${id}'s ${name} after the rest`);
        }
        assert.ok(next.creatures[id]);
      }
    }
  }
  assert.ok(rests >= 10, `only ${rests} characters rested`);
});

test('a comparison character takes the seat with its own tactics and gear, and rests as its class does', async () => {
  const day = (who) => preparePlan(content, 'the-long-day', { set: [`ailsa-kit.use=${who}`] });
  const plan = day('comparison-wizard');
  const seat = plan.parts[0].setup.sides[0].members[3];
  assert.deepEqual([seat.use, seat.profile, seat.carry], ['comparison-wizard', 'careful-comparison-wizard', undefined]);

  // A Wizard who has spent both kinds of slot gets one level 2 slot back, once (SRD, Arcane Recovery).
  const rest = (who, spend, hp) => {
    const { setup } = day(who).parts[0];
    const party = afterFight(createFight(setup, content, 1), 'party');
    const spent = structuredClone(party);
    spent[who].state.spell_slots_spent = spend;
    if (hp) Object.assign(spent.halvard.state, { hp: { ...spent.halvard.state.hp, current: hp }, hit_dice_spent: { 10: 3 } });
    return (once) => shortRest(once ?? spent, content.catalog, 5, { healers: [who] });
  };
  const wizard = rest('comparison-wizard', [2, 1]);
  const first = wizard();
  assert.deepEqual(first.party['comparison-wizard'].state.spell_slots_spent, [2]);
  assert.deepEqual(wizard(first.party).party['comparison-wizard'].state.spell_slots_spent, [2], 'only once a day');

  // Disciple of Life: a level 1 Cure Wounds is 2d8 + 3, and 3 more.
  const hurt = rest('comparison-cleric', [], 1)();
  const roll = hurt.events.find(({ type, cause }) => type === 'roll' && cause === 'Cure Wounds');
  assert.ok(roll, 'the Cleric heals Halvard');
  assert.equal(roll.total, roll.dice.reduce((sum, die) => sum + die, 0) + 3 + 3);
});

test('the numbers of a real batch add up', async () => {
  const { summary: { totals }, folder } = findResult('days', root);
  const all = Object.values(totals.creatures);
  const sum = (key) => all.reduce((total, c) => total + (typeof c[key] === 'object' ? sumOf(c[key]) : c[key]), 0);
  // Every point of damage was dealt by somebody, and every point healed was given by somebody.
  assert.equal(sum('damage') + sum('friendlyFire'), sum('taken'));
  assert.equal(sum('healing'), sum('restored'));
  assert.equal(totals.won + totals.lost + totals.draws, totals.fights);
  assert.ok(members(totals).every(([id]) => id !== 'crann'), "Crann's Hit Points aren't the party's (D49)");
  let kinds = new Set();
  for await (const { parts } of readFights({ folder })) for (const { type } of parts.flat()) kinds.add(type);
  assert.ok(!kinds.has('unexplained-dice'));
});

test('--set changes one run and never the saved files, and the first sentence says so', async () => {
  const before = saved();
  const { sentence, data } = await runCommand('run', ['the-crowd', '--fights', '2', '--seed', '3', '--set', 'halvard.profile=eager-raiders', '--set', 'limits.maxRounds=1', '--set', 'karzith.aggression=0.9', '--results', root, '--name', 'changed']);
  assert.match(sentence, /fights of The crowd, .* with Halvard's tactics set to Eager raiders, with limits\.maxRounds set to 1 and with Karzith's aggression set to 0\.9\./);
  assert.deepEqual(saved(), before);
  assert.deepEqual(data.summary.plan.changes.map(({ change }) => change), ['halvard.profile=eager-raiders', 'limits.maxRounds=1', 'karzith.aggression=0.9']);
  assert.deepEqual(preparePlan(content, 'the-crowd').changes, []);
  assert.notEqual(preparePlan(content, 'the-crowd').parts[0].setup.sides[0].members[0].profile, 'eager-raiders');
});

test('D9: up to 100 fights look ahead and more are fast, unless the command or a setting says otherwise', async () => {
  assert.equal(tacticsFor(1).used, 'full');
  assert.equal(tacticsFor(100).used, 'full');
  assert.equal(tacticsFor(101).used, 'fast');
  assert.equal(tacticsFor(1000, 'full').used, 'full');
  assert.equal(tacticsFor(10, undefined, { 'tactics.fullUpTo': 5 }).used, 'fast');

  const run = async (name, ...more) => {
    const { lines } = await runCommand('run', ['two-blades', '--fights', '2', '--set', 'limits.maxRounds=1', ...more, '--results', root, '--name', name]);
    const decisions = [];
    for await (const { parts } of readFights(findResult(name, root))) decisions.push(...parts.flat().filter(({ type }) => type === 'decision'));
    return { line: lines.find((text) => text.startsWith('Tactics:')), ahead: decisions.some(({ why }) => /looking ahead/.test(why)), used: findResult(name, root).summary.tactics.used };
  };
  const small = await run('small');
  assert.deepEqual([small.used, small.ahead], ['full', true]);
  assert.match(small.line, /the full tactics, which look ahead/);
  const asked = await run('asked', '--tactics', 'fast');
  assert.deepEqual([asked.used, asked.ahead], ['fast', false]);
  assert.match(asked.line, /the fast tactics.*The command asked for them/);
  const set = await run('set', '--set', 'tactics.fullUpTo=1');
  assert.deepEqual([set.used, set.ahead], ['fast', false]);
});

test('members can be added, left out and moved for one run', () => {
  const plan = preparePlan(content, 'the-crowd', { without: ['P3'], add: ['enemies:tough@Q6'], set: ['halvard.at=F6', 'halvard.preferredRange=5-30'] });
  const [party, enemies] = plan.parts[0].setup.sides;
  assert.equal(party.members[0].at, 'F6');
  assert.deepEqual(plan.profiles[party.members[0].profile].preferredRange, [5, 30]);
  assert.equal(enemies.members.length, 9);
  assert.ok(!enemies.members.some(({ at }) => at === 'P3'));
  assert.ok(enemies.members.some(({ use, at }) => use === 'tough' && at === 'Q6'));
});

test('what a run cannot do is refused in plain words before anything is played', async () => {
  const refuse = (args, message) => assert.rejects(runCommand('run', [...args, '--results', root]), message);
  await refuse(['the-dragon'], /There is no saved fight called "the-dragon"/);
  await refuse(['the-crowd', '--fights', 'many'], /has to be a whole number/);
  await refuse(['the-crowd', '--tactics', 'clever'], /has to be fast or full/);
  await refuse(['the-crowd', '--set', 'gandalf.profile=eager-raiders'], /nothing called "gandalf"/);
  await refuse(['the-crowd', '--set', 'halvard.profile=dancers'], /There is no tactics profile called "dancers"/);
  await refuse(['the-crowd', '--set', 'halvard.aggression=7'], /can't be done/);
  await refuse(['the-crowd', '--set', 'halvard.at=E8'], /can't be run like this/);
  await refuse(['the-crowd', '--without', 'gandalf'], /Nobody called "gandalf"/);
  await assert.rejects(runCommand('day', ['the-crowd', '--results', root]), /There is no saved day called "the-crowd"/);
});

test('sim list names every saved fight and day', async () => {
  const { sentence, data } = await runCommand('list', ['setups']);
  assert.equal(sentence, `There are ${content.setups.size + content.days.size} saved fights and days.`);
  assert.ok(data.entries.some(({ id }) => id === 'the-long-day'));
  for (const what of ['creatures', 'spells', 'profiles', 'maps']) assert.ok((await runCommand('list', [what])).data.entries.length > 0);
});
