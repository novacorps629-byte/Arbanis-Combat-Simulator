// P49: pasting a stat block on its screen, through the server that the page uses. Needs the engine.
// Only made-up creatures and SRD ones.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../../src/run/check.js';
import { loadContent } from '../../src/run/content.js';
import { serve } from '../../src/run/serve.js';
import { newFolder } from './made-up.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
/** A copy of the content, so that nothing is saved among the real creatures. */
const contentRoot = newFolder();
for (const folder of ['content', 'setups', 'profiles']) cpSync(join(home, folder), join(contentRoot, folder), { recursive: true });
const { url, server } = await serve({ results: join(contentRoot, 'results'), contentRoot, port: 47240 });
// The full check of the content keeps this thread busy for longer than the 5 seconds after which the
// server closes a connection that nothing uses. fetch would then ask again on one that is being closed.
server.keepAliveTimeout = 60_000;
after(() => {
  server.close();
  server.closeAllConnections();
  rmSync(contentRoot, { recursive: true, force: true });
});

async function post(path, body, status = 200) {
  const response = await fetch(new URL(path, url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json();
  assert.equal(response.status, status, answer.problem);
  return answer;
}
const get = async (path) => (await fetch(new URL(path, url))).json();
const file = (id) => join(contentRoot, `content/arbanis/monsters/${id}.json`);
const abilities = ({ sections }) => Object.fromEntries(sections.flatMap(({ entries }) => entries).map((x) => [x.name, x]));

const lantern = (size = 'Medium', more = '') => `Lantern Eel
${size} Beast, Unaligned
AC 14 Initiative +3 (13)
HP 33 (6d8 + 6)
Speed 30 ft., Swim 40 ft.
Str 14 +2 +2 Dex 16 +3 +5 Con 12 +1 +1
Int 3 -4 -4 Wis 10 +0 +0 Cha 5 -3 -3
Resistances Lightning
Senses Darkvision 60 ft.; Passive Perception 10
Languages None
CR 2 (XP 450; PB +2)
Traits
Evasion. If the eel is subjected to an effect that allows it to make a Dexterity saving throw to take only half damage, the eel instead takes no damage if it succeeds on the save and only half damage if it fails.
Tide Song. The eel hums, and the tide answers.
Actions
Multiattack. The eel makes two Bite attacks.
Bite. Melee Attack Roll: +5, reach 5 ft. Hit: 7 (1d8 + 3) Piercing damage. If the target is a Large or smaller creature, it has the Prone condition, and its lamp goes out.
Flash (Recharge 5–6). Constitution Saving Throw: DC 12, each creature in a 15-foot Cone. Failure: 10 (3d6) Radiant damage. Success: Half damage.${more}
`;

test('the start page and the fight screen lead to the page', async () => {
  const page = async (path) => (await fetch(new URL(path, url))).text();
  assert.match(await page('creature'), /<h1>Paste a stat block<\/h1>/);
  assert.match(await page(''), /location\.href = '\/creature'/);
  assert.match(await page('fight'), /<a href="\/creature" target="_blank">/);
});

test('the text is read back with its numbers, and each ability says what works of it, without saving', async () => {
  const read = await post('api/creature', { text: lantern() });
  assert.equal(read.canSave, true);
  assert.equal(read.name, 'Lantern Eel');
  const numbers = Object.fromEntries(read.numbers.map(({ name, value }) => [name, value]));
  assert.equal(numbers['Armor Class'], '14');
  assert.equal(numbers.Speed, '30 feet, Swim 40 feet');
  assert.equal(numbers.Resistances, 'Lightning');
  assert.deepEqual(read.abilities[1], { name: 'Dexterity', score: 16, modifier: '+3', save: '+5' });
  const found = abilities(read);
  assert.equal(found['Tide Song'].works, 'none');
  assert.equal(found.Evasion.works, 'all');
  assert.equal(found.Bite.works, 'part');
  assert.match(found.Bite.left.join(' '), /lamp goes out/);
  assert.deepEqual(found.Bite.does, ['Melee attack, +5 to hit, reach 5 feet.', 'Hit: 1d8 + 3 Piercing damage.', 'Then: Prone, if it is Large or smaller.']);
  assert.equal(found.Flash.works, 'all');
  assert.equal(found.Flash.often, 'Recharge 5–6');
  assert.deepEqual(found.Flash.does, ['Constitution save, DC 12, for a 15-foot Cone.', '3d6 Radiant damage, half on a success.']);
  assert.ok(!existsSync(file('lantern-eel')));
});

test('a saved creature joins a fight, which names what does not work of it, and runs', async () => {
  assert.deepEqual(await post('api/creature/save', { text: lantern() }), { id: 'lantern-eel', name: 'Lantern Eel' });
  assert.ok((await check(contentRoot)).ok);
  assert.ok((await get('api/parts')).monsters.some(({ id }) => id === 'lantern-eel'));
  let now = await get('api/fight');
  for (const step of [{ do: 'add', side: 0, who: { use: 'halvard' } }, { do: 'add', side: 1, who: { use: 'lantern-eel' } }]) now = await post('api/fight', { setup: now.setup, step });
  assert.deepEqual(now.missing, [{ who: 'the Lantern Eel', what: 'Tide Song and part of Bite' }]);
  const { id } = await post('api/fight/save', { setup: now.setup, name: 'Eel hunt' });
  await post('api/run', { setup: id, fights: 1 });
  let job;
  do {
    await new Promise((resolve) => setTimeout(resolve, 50));
    job = await get('api/run');
  } while (job.state === 'running');
  assert.equal(job.state, 'done', job.problem);
  assert.match([job.sentence, ...job.lines].join('\n'), /Tide Song/);
});

test('only a creature that was pasted before is replaced, and only when that is asked for', async () => {
  const again = await post('api/creature', { text: lantern() });
  assert.deepEqual(again.replaces, { usedBy: ['Eel hunt'] });
  const text = lantern().replace('AC 14', 'AC 15');
  assert.match((await post('api/creature/save', { text }, 400)).problem, /saved a creature called "Lantern Eel" before/);
  assert.equal(JSON.parse(readFileSync(file('lantern-eel'), 'utf8')).armor_class, 14);
  await post('api/creature/save', { text, replace: true });
  assert.equal(JSON.parse(readFileSync(file('lantern-eel'), 'utf8')).armor_class, 15);

  for (const [name, words] of [['Ogre', /SRD's own Ogre/], ['Halvard', /character called "Halvard"/], ['Bandit Captain Hand Crossbow', /came with the simulator/], ['Con', /Windows can't save/], ['x'.repeat(81), /too long/]]) {
    const read = await post('api/creature', { text, name });
    assert.equal(read.canSave, false, name);
    assert.match(read.clash, words);
    assert.match((await post('api/creature/save', { text, name, replace: true }, 400)).problem, words);
  }
  await post('api/creature/save', { text, name: '  Pale   Eel ' });
  assert.equal(JSON.parse(readFileSync(file('pale-eel'), 'utf8')).name, 'Pale Eel');
});

test('a creature that no longer fits a saved fight is not replaced', async () => {
  const { setup } = await get('api/fight/eel-hunt');
  // The last column has room for one square and no more.
  setup.sides[1].members[0].at = 'T12';
  await post('api/fight/save', { setup, name: 'Eel hunt', from: 'eel-hunt' });
  const before = readFileSync(file('lantern-eel'), 'utf8');
  assert.match((await post('api/creature/save', { text: lantern('Huge'), replace: true }, 400)).problem, /saved fight "Eel hunt" wouldn't work any more/);
  assert.equal(readFileSync(file('lantern-eel'), 'utf8'), before);
  assert.ok((await check(contentRoot)).ok);
});

test('text that is no stat block, or only half of one, says what is missing', async () => {
  assert.match((await post('api/creature', { text: ' ' }, 400)).problem, /Paste the text/);
  assert.match((await post('api/creature', { text: 'a'.repeat(60_001) }, 400)).problem, /too long/);
  assert.match((await post('api/creature', {}, 400)).problem, /Paste the text/);
  const half = await post('api/creature', { text: 'Lantern Eel\nAC 14' });
  assert.equal(half.isRead, false);
  assert.equal(half.canSave, false);
  assert.match(half.doubtful.join('\n'), /Hit Points/);
  assert.match((await post('api/creature/save', { text: 'Lantern Eel\nAC 14' }, 400)).problem, /can't be saved yet/);
});

test('missing numbers can be filled in, and go into the text', async () => {
  const text = lantern().replace('Speed 30 ft., Swim 40 ft.\n', '').replace('CR 2 (XP 450; PB +2)\n', '');
  const half = await post('api/creature', { text });
  assert.deepEqual(half.missing.map((x) => x.name), ['Speed', 'Challenge Rating']);
  assert.match((await post('api/creature/save', { text }, 400)).problem, /Speed is missing/);
  assert.match((await post('api/creature/fill', { text, fill: { speed: ' ' } }, 400)).problem, /at least one/);
  for (const [id, value] of [['armor_class', '-5'], ['armor_class', 'ninety'], ['hit_points', '0'], ['hit_points', '-5 (bad dice)']]) {
    assert.match((await post('api/creature/fill', { text, fill: { [id]: value } }, 400)).problem, /^(?:Armor Class|Hit Points) has to start with a whole number, 1 or more/, value);
  }
  const filled = await post('api/creature/fill', { text, fill: { speed: '30', cr: '2' } });
  assert.match(filled.text, /^Speed 30 ft\.$/m);
  const whole = await post('api/creature', { text: filled.text });
  assert.equal(whole.canSave, true, whole.faults.join());
  assert.equal(whole.numbers.find((x) => x.name === 'Speed').value, '30 feet');
  // Every one of them, starting from nothing but the abilities.
  const bare = `Marsh Thing\n${lantern().slice(lantern().indexOf('Traits'))}`;
  const { missing } = await post('api/creature', { text: bare });
  const given = await post('api/creature/fill', { text: bare, fill: Object.fromEntries(missing.map((x) => [x.id, x.example])) });
  const made = await post('api/creature', { text: given.text });
  assert.equal(made.isRead, true, JSON.stringify(made.missing));
  assert.equal(made.name, 'Marsh Thing');
});

test('an ability that takes too long for a fight is said to be left out on purpose', async () => {
  const more = '\nLong Grip. Wisdom Saving Throw: DC 12, one Incapacitated creature the eel has touched for 1 minute. Failure: The target follows it home.\nOne eel is a Moderate fight for four 3rd-level characters.';
  const read = await post('api/creature', { text: lantern('Medium', more) });
  const grip = abilities(read)['Long Grip'];
  assert.equal(grip.works, 'outside');
  assert.match(grip.does.join(), /takes 1 minute.*on purpose/);
  assert.deepEqual(read.notes, ['One eel is a Moderate fight for four 3rd-level characters.']);
});

test('every SRD monster can be shown, and pasted under another name it has the same numbers', async () => {
  const { catalog } = await loadContent();
  const blocks = readFileSync(join(home, 'test/content/srd-monsters.txt'), 'utf8').split(/^== /m).slice(1);
  let shown = 0;
  for (const block of blocks) {
    const [heading, ...lines] = block.trim().split('\n');
    const name = heading.split(', page ')[0];
    if (name === 'Young White Dragon') continue; // Misprinted in the SRD: one save has no minus sign.
    const read = await post('api/creature', { text: `${name}\n${lines.join('\n')}`, name: `${name} of mine` });
    assert.equal(read.canSave, true, `${name}: ${[...read.faults, read.clash]}`);
    const words = JSON.stringify(read.sections.map(({ entries }) => entries.map(({ does }) => does)));
    assert.doesNotMatch(words, /undefined|NaN|\[object|null/, name);
    const srd = Object.values(catalog.monsters).find((x) => x.name === name.replaceAll('’', "'"));
    assert.equal(read.numbers.find((x) => x.name === 'Armor Class').value, String(srd.armor_class));
    assert.ok(read.numbers.find((x) => x.name === 'Hit Points').value.startsWith(`${srd.hit_points} (`));
    shown += 1;
  }
  assert.equal(shown, 329);
});

// --- changing a Beast (P38) -------------------------------------------------------------------------

test('a Beast can be changed on the page, looked at, saved, and used in a fight', async () => {
  assert.match(await (await fetch(new URL('creature', url))).text(), /Or change a Beast/);
  const { templates, marks } = await get('api/creature/templates');
  assert.deepEqual(templates.map(({ id }) => id), ['changed', 'flower-marked']);
  assert.equal(marks.length, 10);
  const has = (i, id) => templates[i].beasts.some((x) => x.id === id);
  assert.deepEqual([has(0, 'wolf'), has(0, 'ogre'), has(1, 'mirror-jaguar')], [true, false, true]);

  const make = { template: 'changed', beast: 'wolf', mark: 'stutter' };
  const found = await post('api/creature', { make });
  assert.ok(found.isRead && found.canSave);
  assert.equal(found.name, 'Changed Wolf (Stutter)');
  assert.deepEqual(Object.values(abilities(found)).filter(({ works }) => works === 'none' || works === 'part'), []);
  const { id } = await post('api/creature/save', { make, name: 'Stuttering Wolf' });
  assert.equal(id, 'stuttering-wolf');
  assert.equal(JSON.parse(readFileSync(file(id), 'utf8')).made_from, 'wolf');
  assert.equal((await check(contentRoot)).ok, true);
  assert.ok((await loadContent(contentRoot)).catalog.monsters[id]);
  assert.ok(!(await get('api/creature/templates')).templates[1].beasts.some((x) => x.id === id), 'what was made is not made again');

  assert.match((await post('api/creature', { make: { ...make, beast: 'ogre' } }, 400)).problem, /isn't a Beast/);
  assert.match((await post('api/creature', { make: 'wolf' }, 400)).problem, /Choose a Beast/);
});
