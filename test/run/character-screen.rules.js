// P48: making, changing, copying and saving characters on the character screen, through the server
// that web/character.html uses, and using them in encounter screen and quick fights. Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { folderFiles } from '../../bin/pack-windows.js';
import { viewCharacter } from '../../src/run/character-screen.js';
import { check } from '../../src/run/check.js';
import { loadContent } from '../../src/run/content.js';
import { classesOf } from '../../src/run/names.js';
import { makeFight } from '../../src/run/quick.js';
import { serve } from '../../src/run/serve.js';
import { newFolder } from './made-up.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
/** A copy of the content so nothing is written into the repository during tests. */
const contentRoot = newFolder();
for (const folder of ['content', 'setups', 'profiles']) cpSync(join(home, folder), join(contentRoot, folder), { recursive: true });
const { url, server } = await serve({ results: join(contentRoot, 'results'), contentRoot, port: 47260 });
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
  const response = await fetch(new URL(path, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  assert.equal(response.status, status, answer.problem);
  return answer;
}
const refused = async (path, body, words) => assert.match((await post(path, body, 400)).problem, words);

async function steps(from, ...all) {
  let now = from;
  for (const step of all) now = await post('api/character', { build: now.build, carry: now.carry, step });
  return now;
}

async function runSavedFight(setupId) {
  await post('api/run', { setup: setupId, fights: 1 });
  let job;
  do {
    await new Promise((resolve) => setTimeout(resolve, 40));
    job = await get('api/run');
  } while (job.state === 'running');
  assert.equal(job.state, 'done', job.problem);
  return job;
}

test('character screen is offline, linked from start page, packaged for Windows, and lists SRD + Arbanis options', async () => {
  const startHtml = await (await fetch(new URL('/', url))).text();
  assert.match(startHtml, /id="characters"/);
  assert.match(startHtml, /\/character/);

  const pageHtml = await (await fetch(new URL('character', url))).text();
  assert.match(pageHtml, /<h1 id="title">Make a character<\/h1>/);
  assert.doesNotMatch(pageHtml, /https?:\/\//i, 'character screen must stay 100% offline');

  const files = folderFiles();
  assert.ok(files.has('app/web/character.html'));
  assert.ok(files.has('app/src/run/character-screen.js'));

  const parts = await get('api/character-parts');
  // The twelve of the SRD, the witch and Witch 2.0.
  assert.equal(parts.classes.length, 14);
  assert.ok(parts.classes.some((c) => c.id === 'witch' && c.isArbanis));
  assert.ok(parts.classes.find((c) => c.id === 'monk').subclasses.some((s) => s.id === 'warrior-of-the-weird-sisterhood' && s.isArbanis));
  assert.ok(parts.classes.find((c) => c.id === 'cleric').subclasses.some((s) => s.id === 'war-domain' && s.isArbanis));
  assert.ok(parts.classes.find((c) => c.id === 'witch').subclasses.some((s) => s.id === 'seer' && s.isArbanis));
  assert.ok(parts.species.every((s) => Number.isInteger(s.speed) && s.speed >= 25));
  assert.deepEqual(parts.abilities.map((a) => a.name), ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma']);
  assert.ok(parts.items.weapons.length >= 30);
  assert.ok(parts.items.armor.length >= 10);
  assert.ok(parts.items.magicItems.length >= 200);
  assert.ok(parts.beasts.length >= 50);
  assert.ok(parts.characters.every((c) => c.isOwn === false));
});

test('martial character built step by step saves cleanly, carries gear into encounter screen and quick fights, and runs two fights', async () => {
  let now = await get('api/character');
  now = await steps(
    now,
    { do: 'class', value: 'fighter' },
    { do: 'level', value: 5 },
    { do: 'species', value: 'dwarf' },
    { do: 'background', value: 'soldier' },
    { do: 'abilityMethod', method: 'point_buy' },
    { do: 'baseScores', scores: { str: 15, dex: 12, con: 14, int: 8, wis: 13, cha: 10 } },
    { do: 'backgroundBonus', bonus: { str: 2, con: 1 } },
    { do: 'choice', key: 'class:fighter:3#subclass', values: ['champion'] },
    { do: 'choice', key: 'class:fighter#fighting_style', values: ['defense'] },
    { do: 'choice', key: 'class:fighter#skills', values: ['perception', 'survival'] },
    { do: 'choice', key: 'class:fighter:4#feat', values: ['ability-score-improvement'] },
    { do: 'choice', key: 'feat:ability-score-improvement@class:fighter:4#feat#increase', values: ['str', 'con'] },
    { do: 'gear', item: 'plate-armor', qty: 1 },
    { do: 'gear', item: 'flame-tongue:greatsword', qty: 1 },
    { do: 'gear', item: 'potion-of-healing', qty: 2 },
    { do: 'fillRest' },
  );

  assert.equal(now.canSave, true);
  assert.equal(now.sheet.scores.str, 18);
  assert.equal(now.sheet.scores.con, 16);
  assert.equal(now.sheet.ac, 19); // Plate 18 + Defense +1
  assert.ok(now.sheet.attacks.some((a) => a.name.includes('Flame Tongue')));
  // Dwarf traits are named in unlisted before saving
  assert.ok(now.unfinished.unlisted.some((u) => /Dwarf/i.test(u.what)));

  const saved = await post('api/character/save', { build: now.build, carry: now.carry, name: 'Bram Ironhelm' });
  assert.equal(saved.id, 'bram-ironhelm');
  assert.ok((await check(contentRoot)).ok);

  // Appears in encounter screen and brings carried gear + default tactics
  const fightParts = await get('api/parts');
  assert.ok(fightParts.characters.some((c) => c.id === 'bram-ironhelm' && c.level === 5 && c.class === 'Fighter'));

  const fight1 = await post('api/fight', {
    setup: (await get('api/fight')).setup,
    step: { do: 'add', side: 0, who: { use: 'bram-ironhelm' } },
  });
  assert.equal(fight1.setup.sides[0].members[0].carry['plate-armor'], 1);
  assert.equal(fight1.setup.sides[0].members[0].carry['flame-tongue:greatsword'], 1);
  assert.equal(fight1.creatures[0].ac, 19);

  const fight1Full = await post('api/fight', {
    setup: fight1.setup,
    step: { do: 'add', side: 1, who: { use: 'goblin-warrior' }, count: 2 },
  });
  await post('api/fight/save', { setup: fight1Full.setup, name: 'Bram vs Goblins' });
  await runSavedFight('bram-vs-goblins');

  // Also works in quick fight setup (sim fight / makeFight) with carried gear
  const content = await loadContent(contentRoot);
  const quick = makeFight('Bram Ironhelm against an ogre', content);
  assert.equal(quick.setup.sides[0].members[0].use, 'bram-ironhelm');
  assert.equal(quick.setup.sides[0].members[0].carry['flame-tongue:greatsword'], 1);

  const fight2 = await post('api/fight', {
    setup: fight1.setup,
    step: { do: 'add', side: 1, who: { use: 'ogre' }, count: 1 },
  });
  await post('api/fight/save', { setup: fight2.setup, name: 'Bram vs Ogre' });
  await runSavedFight('bram-vs-ogre');
});

test('changed gear reaches the next fight, also when the character is in a saved fight already', async () => {
  const added = async () => (await post('api/fight', { setup: (await get('api/fight')).setup, step: { do: 'add', side: 0, who: { use: 'una-changer' } } })).setup;
  const save = (now, from) => post('api/character/save', { build: now.build, carry: now.carry, name: 'Una Changer', from });
  let now = await steps(await get('api/character'), { do: 'class', value: 'fighter' }, { do: 'level', value: 5 }, { do: 'gear', item: 'plate-armor', qty: 1 }, { do: 'fillRest' });
  await save(now);
  const { setup } = await post('api/fight', { setup: await added(), step: { do: 'add', side: 1, who: { use: 'ogre' } } });
  assert.deepEqual(setup.sides[0].members[0].carry, { 'plate-armor': 1 });
  await post('api/fight/save', { setup, name: 'Una vs Ogre' });

  now = await steps(await get('api/character/una-changer'), { do: 'gear', item: 'plate-armor', qty: 0 }, { do: 'gear', item: 'flame-tongue:greatsword', qty: 1 });
  await save(now, 'una-changer');
  assert.deepEqual((await added()).sides[0].members[0].carry, { 'flame-tongue:greatsword': 1 });
  // The saved fight stays as it was saved.
  assert.deepEqual((await get('api/fight/una-vs-ogre')).setup.sides[0].members[0].carry, { 'plate-armor': 1 });

  now = await steps(await get('api/character/una-changer'), { do: 'gear', item: 'flame-tongue:greatsword', qty: 0 });
  await save(now, 'una-changer');
  assert.equal((await added()).sides[0].members[0].carry, undefined);
});

test('caster with unfinished spell/item warnings, Wild Shape, going back to earlier choices, and editing/copying', async () => {
  let now = await get('api/character');
  now = await steps(
    now,
    { do: 'class', value: 'druid' },
    { do: 'level', value: 4 },
    { do: 'fillRest' },
  );
  assert.equal(now.canSave, true);
  assert.equal(now.wildShape.selected.length, 6);
  // Flying beast disallowed at Druid level 4 with plain-English reason
  assert.match(now.wildShape.problems['giant-eagle'] ?? now.wildShape.problems['hawk'], /Fly speed|Druid level 8|Beast/i);
  await refused('api/character', { build: now.build, carry: now.carry, step: { do: 'forms', forms: ['hawk'] } }, /Fly speed/);

  // Going back: lower level to 2 trims CR 1/2 forms cleanly; switching class to wizard clears forms and keeps species/background
  const lower = await steps(now, { do: 'level', value: 2 });
  assert.ok(lower.wildShape.selected.length <= 4);
  assert.ok(lower.notes.some((n) => /trimmed/i.test(n)));

  let wiz = await steps(
    now,
    { do: 'class', value: 'wizard' },
    { do: 'level', value: 7 },
    { do: 'fillRest' },
  );
  assert.equal(wiz.build.forms, undefined);
  assert.equal(wiz.level, 7);
  // Add a magic item that works in a simpler way and confirm it is named before saving
  const parts = await get('api/character-parts');
  const simplerItem = parts.items.magicItems.find((m) => m.coverage === 'simplified' && !m.variants.length && !m.bases.length);
  assert.ok(simplerItem);
  wiz = await steps(wiz, { do: 'gear', item: simplerItem.id, qty: 1 });
  assert.ok(wiz.unfinished.simplified.some((x) => x.what === simplerItem.name));

  // Nothing in the SRD is missing now, so one is marked that way here
  const content = await loadContent(contentRoot);
  const marked = { ...content, coverage: { ...content.coverage, items: { ...content.coverage.items, [simplerItem.id]: { ...content.coverage.items[simplerItem.id], mark: 'missing' } } } };
  assert.ok(viewCharacter(wiz.build, wiz.carry, marked).unfinished.missing.some((x) => x.what === simplerItem.name));

  // Save, open, edit in place, and save as copy
  const saved = await post('api/character/save', { build: wiz.build, carry: wiz.carry, name: 'Lyra Starweaver' });
  assert.equal(saved.id, 'lyra-starweaver');
  assert.ok(saved.unfinished.simplified.some((x) => x.what === simplerItem.name));

  const opened = await get('api/character/lyra-starweaver');
  assert.equal(opened.isOwn, true);
  assert.equal(opened.carry[simplerItem.id], 1);

  const edited = await steps(opened, { do: 'gear', item: simplerItem.id, qty: 0 }, { do: 'level', value: 8 }, { do: 'fillRest' });
  const updated = await post('api/character/save', { build: edited.build, carry: edited.carry, name: 'Lyra Starweaver', from: 'lyra-starweaver' });
  assert.equal(updated.id, 'lyra-starweaver');
  assert.equal((await get('api/character/lyra-starweaver')).level, 8);

  const copied = await post('api/character/save', { build: edited.build, carry: edited.carry, name: 'Lyra High Level', from: 'lyra-starweaver', copy: true });
  assert.equal(copied.id, 'lyra-high-level');
  assert.ok(existsSync(join(contentRoot, 'content/arbanis/characters/lyra-starweaver.json')));
  assert.ok(existsSync(join(contentRoot, 'content/arbanis/characters/lyra-high-level.json')));
});

test('Arbanis class (Witch) and Arbanis subclass (Weird Sisterhood Monk) build, warn, save and fight', async () => {
  // Witch level 3
  let witch = await steps(
    await get('api/character'),
    { do: 'class', value: 'witch' },
    { do: 'level', value: 3 },
    { do: 'fillRest' },
  );
  assert.equal(witch.canSave, true);
  // What was made for Arbanis is tested by itself, so it isn't called unchecked (the screens review, U2).
  assert.ok(!witch.unfinished.unlisted.some((u) => /Witch/i.test(u.what)));
  const savedWitch = await post('api/character/save', { build: witch.build, carry: witch.carry, name: 'Morag of Glen' });
  assert.equal(savedWitch.id, 'morag-of-glen');

  // Warrior of the Weird Sisterhood Monk level 6
  let monk = await steps(
    await get('api/character'),
    { do: 'class', value: 'monk' },
    { do: 'level', value: 6 },
    { do: 'choice', key: 'class:monk:3#subclass', values: ['warrior-of-the-weird-sisterhood'] },
    { do: 'fillRest' },
  );
  assert.equal(monk.canSave, true);
  assert.ok(!monk.unfinished.unlisted.some((u) => /Weird Sisterhood/i.test(u.what)));
  const [first] = monk.sheet.features;
  assert.deepEqual([first.kind, first.source], ['subclass', 'Warrior of the Weird Sisterhood']);
  assert.ok(first.features.length && first.features.every(({ name, text, level }) => name && text && level <= 6));
  const savedMonk = await post('api/character/save', { build: monk.build, carry: monk.carry, name: 'Sister Niamh' });
  assert.equal(savedMonk.id, 'sister-niamh');
  assert.ok((await check(contentRoot)).ok);

  // Run a fight with the Arbanis Monk
  let f = await post('api/fight', { setup: (await get('api/fight')).setup, step: { do: 'add', side: 0, who: { use: 'sister-niamh' } } });
  f = await post('api/fight', { setup: f.setup, step: { do: 'add', side: 1, who: { use: 'bandit' }, count: 2 } });
  await post('api/fight/save', { setup: f.setup, name: 'Niamh vs Bandits' });
  await runSavedFight('niamh-vs-bandits');
});

test('built-in playtest characters, ready-made class names, monsters and illegal rules choices are protected and refused cleanly', async () => {
  // Open built-in character: marked isOwn: false, cannot be overwritten
  const halvardBefore = readFileSync(join(contentRoot, 'content/arbanis/characters/halvard.json'), 'utf8');
  const opened = await get('api/character/halvard');
  assert.equal(opened.isOwn, false);
  await refused('api/character/save', { build: opened.build, carry: opened.carry, name: 'Halvard', from: 'halvard' }, /came with the simulator/);
  await refused('api/character/save', { build: opened.build, carry: opened.carry, name: 'Ailsa Kit' }, /came with the simulator/);
  for (const name of ['Ailsa', 'ailsa']) await refused('api/character/save', { build: opened.build, carry: opened.carry, name }, /^"Ailsa" came with the simulator/);
  await refused('api/character/save', { build: opened.build, carry: opened.carry, name: 'Fighter' }, /ready-made class/);
  await refused('api/character/save', { build: opened.build, carry: opened.carry, name: 'Witch' }, /ready-made class/);
  await refused('api/character/save', { build: opened.build, carry: opened.carry, name: 'Troll' }, /creature in the rules/);
  await refused('api/character/save', { build: opened.build, carry: opened.carry, name: 'Con' }, /Windows/);
  await refused('api/character/save', { build: opened.build, carry: opened.carry, name: '   ' }, /Give the character a name/);
  assert.equal(readFileSync(join(contentRoot, 'content/arbanis/characters/halvard.json'), 'utf8'), halvardBefore);

  // A copy of Ailsa has what she carries in the playtest fights.
  assert.deepEqual((await get('api/character/ailsa-kit')).carry, { 'healing-draught': 2, 'smoke-pot': 1 });

  // Saving a copy of Halvard under a new name succeeds without touching Halvard
  const copy = await post('api/character/save', { build: opened.build, carry: opened.carry, name: 'Halvard Twin', from: 'halvard' });
  assert.equal(copy.id, 'halvard-twin');
  assert.equal(readFileSync(join(contentRoot, 'content/arbanis/characters/halvard.json'), 'utf8'), halvardBefore);

  // Rules refusals with clear reasons
  let draft = await steps(await get('api/character'), { do: 'class', value: 'fighter' }, { do: 'background', value: 'soldier' });
  await refused('api/character', { build: draft.build, carry: draft.carry, step: { do: 'backgroundBonus', bonus: { int: 2, cha: 1 } } }, /Intelligence|Charisma|Soldier|background/i);
  draft = await steps(draft, { do: 'abilityMethod', method: 'point_buy' });
  await refused('api/character', { build: draft.build, carry: draft.carry, step: { do: 'baseScores', scores: { str: 15, dex: 15, con: 15, int: 15, wis: 15, cha: 15 } } }, /27|points|budget/i);
  await refused('api/character', { build: draft.build, carry: draft.carry, step: { do: 'gear', item: 'not-a-real-item', qty: 1 } }, /no item called/i);
  await refused('api/character/save', { build: draft.build, carry: draft.carry, name: 'Incomplete Hero' }, /isn't ready to save yet/);
});

test('every class of a multiclass character is named, on this screen and on the fight screen', async () => {
  const { catalog } = await loadContent(contentRoot);
  const level = (id) => ({ class_id: id, hp: null });
  const build = { class_id: 'fighter', levels: [level('fighter'), level('fighter'), level('rogue'), level('rogue')], choices: { x: ['champion'] } };
  assert.equal(classesOf(build, catalog), 'Fighter 3 (Champion) / Rogue 2');
  assert.equal(classesOf({ ...build, levels: build.levels.slice(0, 2) }, catalog), 'Fighter (Champion)');
  const { characters } = await get('api/character-parts');
  assert.equal(characters.find(({ id }) => id === 'halvard').classNames, 'Fighter (Champion)');
  const opened = await get('api/character/halvard');
  assert.equal(opened.classNames, 'Fighter (Champion)');
  assert.equal((await get('api/parts')).characters.find(({ id }) => id === 'halvard').classes, 'Fighter (Champion)');
});

test('the six Arbanis spells of 29 December 2026 can be picked here, or come with their subclass', async () => {
  const picks = [['catchy-tune', 'bard', 3], ['roots-reclaiming', 'bard', 5], ['roots-reclaiming', 'druid', 5], ['stillsong', 'cleric', 5], ['pins-and-needles', 'witch', 5], ['compound-interest', 'warlock', 5]];
  for (const [spell, value, level] of picks) {
    let now = await steps(await get('api/character'), { do: 'class', value }, { do: 'level', value: level }, { do: 'fillRest' });
    const choice = now.choices.find((c) => c.kind === 'spell' && !c.isReplace && c.options.some((o) => o.id === spell && !o.unavailable));
    assert.ok(choice, `${value}: ${spell}`);
    if (!choice.selected.includes(spell)) now = await steps(now, { do: 'choice', key: choice.key, values: [...choice.selected.slice(1), spell] });
    assert.ok(now.canSave && now.sheet.spells.some(({ id }) => id === spell), `${value}: ${spell}`);
  }
  for (const [spell, value, subclass] of [['witchs-vigil', 'witch', 'cauldron-witch'], ['compound-interest', 'warlock', 'ledger-keeper-patron']]) {
    let now = await steps(await get('api/character'), { do: 'class', value }, { do: 'level', value: 5 });
    const { key } = now.choices.find(({ kind }) => kind === 'subclass');
    now = await steps(now, { do: 'choice', key, values: [subclass] }, { do: 'fillRest' });
    assert.ok(now.sheet.spells.some(({ id }) => id === spell), `${subclass}: ${spell}`);
  }
});
