// P47: making fights and tactics on the fight screen, through the server that the page uses. Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../../src/run/check.js';
import { serve } from '../../src/run/serve.js';
import { newFolder } from './made-up.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
/** A copy of the content, so that nothing is saved among the real fights. */
const contentRoot = newFolder();
for (const folder of ['content', 'setups', 'profiles']) cpSync(join(home, folder), join(contentRoot, folder), { recursive: true });
const { url, server } = await serve({ results: join(contentRoot, 'results'), contentRoot, port: 47220 });
// The full check of the content keeps this thread busy for longer than the 5 seconds after which the
// server closes a connection that nothing uses. fetch would then ask again on one that is being closed.
server.keepAliveTimeout = 60_000;
after(() => {
  server.close();
  server.closeAllConnections();
  rmSync(contentRoot, { recursive: true, force: true });
});

const get = async (path) => (await fetch(new URL(path, url))).json();
async function post(path, body, status = 200) {
  const response = await fetch(new URL(path, url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json();
  assert.equal(response.status, status, answer.problem);
  return answer;
}
const refused = async (path, body, words) => assert.match((await post(path, body, 400)).problem, words);
const file = (path) => readFileSync(join(contentRoot, path), 'utf8');
const saved = (path) => JSON.parse(file(path));

/** Goes on from a fight with one step after another. */
async function steps(from, ...all) {
  let now = from;
  for (const step of all) now = await post('api/fight', { setup: now.setup, step });
  return now;
}
const start = () => get('api/fight');
const party = { do: 'add', side: 0, who: { party: true } };
const trolls = { do: 'add', side: 1, who: { use: 'troll' }, count: 2 };

test('the page has its code in it and everything there is to choose from', async () => {
  const page = await (await fetch(new URL('fight', url))).text();
  assert.match(page, /<h1 id="title">Make a fight<\/h1>/);
  assert.match(page, /function boardOf\(map\)/);
  assert.doesNotMatch(page, /SHARED|^(?:import|export) /m);
  const parts = await get('api/parts');
  assert.equal(parts.classes.length, 13);
  assert.ok(parts.monsters.length >= 330);
  assert.deepEqual(parts.party, ['halvard', 'karzith', 'thalion', 'ailsa-kit']);
  assert.ok(parts.maps.some(({ id }) => id === 'open-field-20x12'));
  assert.ok(parts.strategies.find(({ id }) => id === 'veteran-duelist').usedBy.includes('Two blades'));
});

test('a fight is made step by step, saved, run and changed again', async () => {
  let now = await steps(await start(), party, { do: 'add', side: 0, who: { class: 'cleric', level: 5, subclass: 'war-domain' } }, trolls);
  assert.equal(now.called, 'Halvard, Karzith, Thalion, Ailsa and a level 5 Cleric against two Trolls');
  assert.equal(now.creatures.length, 8); // Crann too.
  assert.equal(now.setup.characters.cleric.subclass, 'war-domain');
  assert.equal(now.setup.sides[0].members[3].carry['healing-draught'], 2);
  // What doesn't work yet is named before anything is run, whatever that is by now.
  assert.deepEqual(now.missing.map(({ who }) => who), now.notes.some((x) => /^Doesn't work yet/.test(x)) ? ['the Troll'] : []);

  now.setup.sides[1].members[0].at = 'R2';
  now = await steps(now, { do: 'hero', at: [0, 4], field: 'level', value: 7 }, { do: 'carry', at: [0, 3], item: 'smoke-pot', count: 0 });
  assert.equal(now.creatures.find(({ id }) => id === 'troll-1').at, 'R2');
  assert.equal(now.setup.characters.cleric.build.levels.length, 6);
  assert.deepEqual(now.setup.sides[0].members[3].carry, { 'healing-draught': 2 });

  assert.deepEqual(await post('api/fight/save', { setup: now.setup, name: 'Troll  bridge' }), { id: 'troll-bridge', name: 'Troll bridge' });
  assert.ok((await check(contentRoot)).ok);
  assert.equal((await get('api/start')).setups.find(({ id }) => id === 'troll-bridge').name, 'Troll bridge');

  await post('api/run', { setup: 'troll-bridge', fights: 1 });
  let job;
  do {
    await new Promise((resolve) => setTimeout(resolve, 50));
    job = await get('api/run');
  } while (job.state === 'running');
  assert.equal(job.state, 'done', job.problem);
  assert.equal(job.setup, 'troll-bridge');
  assert.match(job.sentence, /Troll bridge.*provisional/);
  assert.match(await (await fetch(new URL(`replay/${job.result}`, url))).text(), /Troll bridge/);

  // The same name changes it, and another one saves a second fight.
  const again = await get('api/fight/troll-bridge');
  assert.ok(again.isOwn);
  again.setup.sides[1].members.pop();
  assert.equal((await post('api/fight/save', { setup: again.setup, name: 'Troll bridge', from: 'troll-bridge' })).id, 'troll-bridge');
  assert.equal(saved('setups/troll-bridge.json').sides[1].members.length, 1);
  assert.equal((await post('api/fight/save', { setup: again.setup, name: 'One troll', from: 'troll-bridge' })).id, 'one-troll');
  await refused('api/fight/save', { setup: again.setup, name: 'One troll' }, /already a saved fight called "One troll"/);
});

test('a dragon can be in its lair, and a troll has no such choice', async () => {
  const { monsters } = await get('api/parts');
  // 27 in the SRD, and the Deep Mother (P38).
  assert.equal(monsters.filter(({ lair }) => lair).length, 30);
  const now = await steps(await start(), party, { do: 'add', side: 1, who: { use: 'adult-red-dragon', lair: true } }, { do: 'add', side: 1, who: { use: 'troll', lair: true } });
  assert.deepEqual(now.setup.sides[1].members.map(({ lair }) => lair), [true, undefined]);
  assert.match(now.called, /an Adult Red Dragon in its lair and a Troll/);
});

test('without a name, a fight is called after who is in it, and never takes the place of another', async () => {
  const { setup } = await steps(await start(), { do: 'add', side: 0, who: { use: 'halvard' } }, { do: 'add', side: 1, who: { use: 'cat' } });
  assert.deepEqual(await post('api/fight/save', { setup }), { id: 'halvard-against-a-cat', name: 'Halvard against a Cat' });
  assert.equal((await post('api/fight/save', { setup })).id, 'halvard-against-a-cat-2');
  const more = await steps({ setup }, { do: 'add', side: 1, who: { use: 'cat' } });
  assert.deepEqual(await post('api/fight/save', { setup: more.setup, from: 'halvard-against-a-cat' }), { id: 'halvard-against-a-cat', name: 'Halvard against two Cats' });
});

test('every playtest fight opens with its places and tactics, and is never written over', async () => {
  for (const id of ['the-crowd', 'two-blades', 'empty-armor', 'they-want-the-witch', 'the-forest-road']) {
    const before = file(`setups/${id}.json`);
    const { setup, creatures, isOwn } = await get(`api/fight/${id}`);
    const old = JSON.parse(before);
    assert.equal(isOwn, false);
    assert.deepEqual(setup.sides.map(({ members }) => members.map(({ use, at }) => [use, at])), old.sides.map(({ members }) => members.map(({ use, at }) => [use, at])));
    assert.ok(setup.sides.every(({ members }) => members.every(({ profile }) => profile)));
    assert.ok(creatures.some(({ isFamiliar, member }) => isFamiliar && setup.sides[member[0]].members[member[1]].use === 'ailsa-kit'));
    await refused('api/fight/save', { setup, name: old.name, from: id }, /already a saved fight/);
    await post('api/fight/save', { setup, name: `My ${id}`, from: id });
    assert.equal(file(`setups/${id}.json`), before);
  }
  await refused('api/fight/save', { setup: (await get('api/fight/the-crowd')).setup, name: 'The long day' }, /already a saved fight/);
  assert.match((await get('api/fight/the-long-day')).problem, /several fights/);
  assert.ok((await check(contentRoot)).ok);
});

test('what the rules or the map do not allow is refused in plain words', async () => {
  const full = await steps(await start(), party, trolls);
  const { setup } = full;
  const placed = (at) => {
    const copy = structuredClone(setup);
    copy.sides[0].members[0].at = at;
    return copy;
  };
  await refused('api/fight', { setup: placed(setup.sides[0].members[1].at) }, /same place/);
  await refused('api/fight', { setup: placed('Z40') }, /off the map/);
  for (const [step, words] of [
    [{ do: 'add', side: 0, who: { use: 'halvard' } }, /only one Halvard/],
    [party, /in this fight already/],
    [{ do: 'add', side: 1, who: { use: 'nobody' } }, /no such creature/],
    [{ do: 'add', side: 1, who: { use: 'cat' }, count: 61 }, /60 creatures/],
    [{ do: 'add', side: 1, who: { use: 'cat' }, count: 1.5 }, /whole number/],
    [{ do: 'add', side: 0, who: { class: 'wizard', level: 21 } }, /from 1 to 20/],
    [{ do: 'hero', at: [0, 0], field: 'level', value: 5 }, /Only ready-made/],
    [{ do: 'hero', at: [0, 9], field: 'level', value: 5 }, /Nobody is there/],
    [{ do: 'map', map: 'nowhere' }, /map is not there/],
    [{ do: 'constructor' }, /no such change/],
  ]) await refused('api/fight', { setup, step }, words);
  await refused('api/fight', {}, /can't be read/);
  await refused('api/fight/save', { setup: (await steps(await start(), party)).setup, name: 'Alone' }, /side of the enemies/);
  await refused('api/fight/save', { setup, name: '../..' }, /at least one letter/);
  await refused('api/fight/save', { setup, name: 'Con' }, /Windows/);
  assert.equal((await fetch(new URL('map-picture/open-field-20x12', url))).status, 404);
  assert.ok(!existsSync(join(contentRoot, 'setups/con.json')));
});

test('with only one side there, two creatures still cannot share a place', async () => {
  const { setup } = await steps(await start(), party);
  setup.sides[0].members[1].at = setup.sides[0].members[0].at;
  assert.ok((await post('api/fight', { setup }, 400)).problem);
});

test('a witch\'s familiar can be another animal with its own name, and both are saved', async () => {
  const now = await steps(await start(), party, trolls);
  const familiarOf = ({ creatures }) => creatures.find(({ isFamiliar }) => isFamiliar);
  const crann = familiarOf(now);
  assert.deepEqual([crann.name, crann.form], ['Crann', 'crann']);
  assert.deepEqual(crann.forms.map(({ name }) => name), ['Crann', 'Raven', 'Cat', 'Crab', 'Frog', 'Rat', 'Spider']);
  now.setup.sides[crann.member[0]].members[crann.member[1]].familiar = { form: 'cat', called: 'Pip' };
  const next = await post('api/fight', { setup: now.setup });
  const { id, name, form, member } = familiarOf(next);
  assert.deepEqual([id, name, form, member], ['familiar-cat', 'Pip', 'cat', crann.member]);
  const { id: fight } = await post('api/fight/save', { setup: next.setup, name: 'Pip and the trolls' });
  assert.equal(familiarOf(await get(`api/fight/${fight}`)).name, 'Pip');
  next.setup.sides[member[0]].members[member[1]].familiar.form = 'owl';
  await refused('api/fight', { setup: next.setup }, /can't be a "owl"/);
});

test('another map gives everyone another place, and Crann goes along', async () => {
  const before = await get('api/fight/the-crowd');
  const { setup, creatures } = await steps(before, { do: 'map', map: 'forest-road-12x8' });
  assert.equal(setup.map, 'forest-road-12x8');
  assert.equal(setup.sides[0].members.find(({ use }) => use === 'ailsa-kit').familiar?.at, undefined);
  for (const { at } of creatures) assert.match(at, /^[A-L][1-8]$/);
});

test('a strategy is saved under a name of its own, and the ready ones stay as they are', async () => {
  const before = file('profiles/eager-raiders.json');
  const { usedBy, isOwn, ...raiders } = (await get('api/parts')).strategies.find(({ id }) => id === 'eager-raiders');
  assert.equal(isOwn, false);
  assert.deepEqual(await post('api/strategy/save', { profile: { ...raiders, aggression: 0.2, target: ['halvard'] }, name: 'Sneaky raiders' }), { id: 'sneaky-raiders' });
  const own = saved('profiles/sneaky-raiders.json');
  assert.deepEqual([own.aggression, own.target, own.spending, own.sayAs], [0.2, ['halvard'], raiders.spending, undefined]);
  await refused('api/strategy/save', { profile: raiders, name: 'Eager raiders' }, /already a strategy/);
  await refused('api/strategy/save', { profile: raiders, name: 'Sneaky raiders' }, /already a strategy/);
  await refused('api/strategy/save', { profile: { ...raiders, aggression: 2 }, name: 'Wild' }, /"aggression" should be a number from 0 to 1/);
  await refused('api/strategy/save', { profile: { ...raiders, target: ['the moon'] }, name: 'Wild' }, /target/);
  await refused('api/strategy/save', { profile: raiders, name: ' ' }, /Give the strategy a name/);
  assert.equal(file('profiles/eager-raiders.json'), before);
  assert.ok(!readdirSync(join(contentRoot, 'profiles')).includes('wild.json'));

  await post('api/strategy/save', { profile: { ...own, aggression: 0.4 }, name: 'Sneaky raiders' });
  assert.equal(saved('profiles/sneaky-raiders.json').aggression, 0.4);

  const { setup } = await steps(await start(), party, { ...trolls, profile: 'sneaky-raiders' });
  assert.ok(setup.sides[1].members.every(({ profile }) => profile === 'sneaky-raiders'));
  await post('api/fight/save', { setup, name: 'Sneaky trolls' });
  assert.deepEqual((await get('api/parts')).strategies.find(({ id }) => id === 'sneaky-raiders').usedBy, ['Sneaky trolls']);
  assert.ok((await check(contentRoot)).ok);
});

test("the picture of a map is shown, and a broken file is named instead of being hidden", async () => {
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  writeFileSync(join(contentRoot, 'content/maps/yard.png'), picture);
  writeFileSync(join(contentRoot, 'content/maps/yard.json'), JSON.stringify({ id: 'yard', name: 'Yard', size: [8, 8], light: 'bright', picture: { file: 'yard.png', pixelsPerSquare: 1, offset: [0, 0] } }));
  assert.equal((await get('api/parts')).maps.find(({ id }) => id === 'yard').picture.data, '/map-picture/yard');
  const answer = await fetch(new URL('map-picture/yard', url));
  assert.equal(answer.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await answer.arrayBuffer()), picture);

  writeFileSync(join(contentRoot, 'setups/broken.json'), '{');
  assert.match((await get('api/parts')).problem, /setups\/broken\.json/);
  rmSync(join(contentRoot, 'setups/broken.json'));
});

test('two monsters of the same name can be told apart in the list', async () => {
  const { monsters } = await (await fetch(new URL('api/parts', url))).json();
  assert.deepEqual(monsters.filter(({ name }) => name.startsWith('Bandit Captain')).map(({ id, name }) => [id, name]),
    [['bandit-captain', 'Bandit Captain'], ['bandit-captain-hand-crossbow', 'Bandit Captain (hand crossbow)']]);
  assert.equal(new Set(monsters.map(({ name }) => name)).size, monsters.length);
});

/** A Bard of the College of the Cant, a Fighter and a Rogue against two Mages. It knows Fireball already from level 10, so it lifts another. */
const cantFight = async (level) => steps(await start(), { do: 'add', side: 0, who: { class: 'bard', level, subclass: 'college-of-the-cant' } },
  { do: 'add', side: 0, who: { class: 'fighter', level } }, { do: 'add', side: 0, who: { class: 'rogue', level } }, { do: 'add', side: 1, who: { use: 'mage' }, count: 2 });
const cantStep = (what) => ({ do: 'cant', at: [0, 0], ...what });
const bardOf = ({ setup }) => setup.sides[0].members[0];

test('planted verses, lifted spells and an Earworm are chosen on the fight screen, saved and played', async () => {
  let now = await cantFight(14);
  const [auto] = now.cants;
  assert.equal(auto.isOwn, false);
  assert.ok(auto.verses.length > 0); // What the computer picks is shown.
  assert.equal(bardOf(now).verses, undefined);
  assert.deepEqual(auto.carriers, ['fighter', 'rogue']);
  assert.deepEqual(auto.worm.targets, ['mage-1', 'mage-2']);
  assert.ok(auto.lines.some(({ id }) => id === 'lightning-bolt') && !auto.lines.some(({ id }) => ['cure-wounds', 'detect-magic', 'hellish-rebuke'].includes(id)));

  now = await steps(now, cantStep({ lifted: ['lightning-bolt'] }), cantStep({ verses: [{ to: 'rogue', spell: 'lightning-bolt', level: 3 }] }), cantStep({ earworm: { to: 'mage-2', spell: 'shatter', level: 2 } }));
  const [own] = now.cants;
  assert.ok(own.isOwn && own.spells.some(({ id }) => id === 'lightning-bolt'));
  // The slots are those before anything is planted.
  assert.deepEqual(own.slots, auto.slots);
  await post('api/fight/save', { setup: now.setup, name: 'Verses' });
  const bard = saved('setups/verses.json').sides[0].members[0];
  assert.deepEqual([bard.lifted, bard.verses, bard.earworm], [['lightning-bolt'], [{ to: 'rogue', spell: 'lightning-bolt', level: 3 }], { to: 'mage-2', spell: 'shatter', level: 2 }]);
  assert.deepEqual((await get('api/fight/verses')).cants[0].verses, own.verses);
  await post('api/run', { setup: 'verses', fights: 1 });
  let job;
  do { await new Promise((resolve) => setTimeout(resolve, 40)); job = await get('api/run'); } while (job.state === 'running');
  assert.equal(job.state, 'done', job.problem);

  assert.equal(bardOf(await steps(now, cantStep({ verses: null }))).verses, undefined);
});

test('a verse that the rules do not allow is refused with the reason', async () => {
  const now = await cantFight(5);
  const no = (verses, words) => refused('api/fight', { setup: now.setup, step: cantStep({ verses }) }, words);
  await no([{ to: 'fighter', spell: 'fireball', level: 3 }], /nor one it has lifted/);
  await no([{ to: 'fighter', spell: 'healing-word', level: 1 }, { to: 'fighter', spell: 'healing-word', level: 1 }], /only one verse/);
  await no([{ to: 'mage-1', spell: 'healing-word', level: 1 }], /can't carry it/);
  const [cant] = now.cants;
  assert.equal(cant.lines, null);
  assert.equal(cant.worm, null);
});

test('verses follow their carriers, and those that no longer fit are taken out and named', async () => {
  let now = await steps(await cantFight(14), cantStep({ lifted: ['lightning-bolt'] }), cantStep({ verses: [{ to: 'fighter', spell: 'healing-word', level: 1 }, { to: 'rogue', spell: 'lightning-bolt', level: 3 }] }), cantStep({ earworm: { to: 'mage-2', spell: 'shatter', level: 2 } }));
  // The other Mage has gone, so this one has no number any more.
  now = await steps(now, { do: 'remove', at: [1, 0] });
  assert.equal(bardOf(now).earworm.to, 'mage');
  now = await steps(now, { do: 'add', side: 1, who: { use: 'mage' } });
  assert.equal(bardOf(now).earworm.to, 'mage-1');
  assert.deepEqual(now.gone, []);

  const without = await steps(now, { do: 'remove', at: [0, 1] });
  assert.deepEqual([bardOf(without).verses, without.gone], [[{ to: 'rogue', spell: 'lightning-bolt', level: 3 }], ['Healing Word']]);
  const forgot = await steps(now, cantStep({ lifted: [] }));
  assert.deepEqual([bardOf(forgot).verses.map(({ spell }) => spell), forgot.gone], [['healing-word'], ['Lightning Bolt']]);
  const younger = await steps(now, { do: 'hero', at: [0, 0], field: 'level', value: 5 });
  assert.deepEqual([bardOf(younger).lifted, bardOf(younger).earworm], [undefined, undefined]);
  assert.ok(younger.gone.includes('Lightning Bolt') && younger.gone.includes('Shatter'));
  const other = await steps(now, { do: 'hero', at: [0, 0], field: 'subclass', value: 'college-of-lore' });
  assert.deepEqual([other.cants, bardOf(other).verses, bardOf(other).lifted, bardOf(other).earworm], [[], undefined, undefined, undefined]);
});
