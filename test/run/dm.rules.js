// The commands of a dungeon master (P44): "sim dm", with its files in a game folder.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { runCommand } from '../../src/run/commands.js';
import { DM_PARTS } from '../../src/run/dm-commands.js';
import { HOME } from '../../src/run/quick.js';

const root = mkdtempSync(join(tmpdir(), 'sim-dm-'));
after(() => rmSync(root, { recursive: true, force: true }));
let games = 0;
/** Whether Playwright and a browser for it are on this machine. */
const hasBrowser = async () => {
  try {
    await (await createRequire(import.meta.url)('playwright').chromium.launch()).close();
    return true;
  } catch {
    return false;
  }
};

/** A new game folder, with the cellar in it, and a way to run commands there. */
function newGame() {
  const folder = join(root, `game-${++games}`);
  mkdirSync(join(folder, 'maps'), { recursive: true });
  const scene = JSON.parse(readFileSync(new URL('dm/cellar.json', import.meta.url), 'utf8'));
  writeFileSync(join(folder, 'maps', 'flooded-cellar.json'), JSON.stringify(scene));
  const file = (name, data) => {
    writeFileSync(join(folder, name), typeof data === 'string' ? data : JSON.stringify(data));
    return join(folder, name);
  };
  const run = (...words) => runCommand('dm', [...words, '--game', folder]);
  return { folder, file, run, start: (plan) => run('start', file('plan.json', plan)) };
}
const duel = {
  name: 'Duel in the meadow', map: 'open-field-20x12', seed: 'duel',
  party: [{ what: 'knight', called: 'Sir Aldo', at: 'D6', playedBy: 'player' }],
  enemies: [{ what: 'ogre', at: 'J6' }],
};

test('a whole fight with the commands, from a file each time', async () => {
  const { folder, run, start } = newGame();
  const begun = await start(duel);
  assert.match(begun.sentence, /^Duel in the meadow has begun\. /);
  for (let i = 0; i < 200; i++) {
    const { data: { over, asks } } = await run('status');
    if (over) break;
    assert.equal(asks.who, 'knight-1');
    if (asks.kind !== 'turn') {
      await run('do', 'no');
      continue;
    }
    // It goes to the ogre and hits it, as far as it can. What can't be done is said, and nothing more happens.
    const words = ['move next to ogre', 'attack:Greatsword:ogre-1', 'attack:Greatsword:ogre-1', 'end turn'];
    const { data: { groups } } = await run('options');
    const canHit = groups.some(({ id }) => id === 'attack:Greatsword');
    try {
      await run('do', ...(canHit ? words.slice(1) : words), '--sure');
    } catch {
      await run('do', 'end turn');
    }
  }
  const done = await run('finish');
  assert.match(done.sentence, /is over after \d+ rounds?\. The (party has|enemies have) won\./);
  const log = readFileSync(join(folder, 'fights', 'duel-in-the-meadow.md'), 'utf8');
  assert.match(log, /Sir Aldo \(D6, AC 18/);
  assert.match(log, /Ogre \(J6, AC 11/);
  assert.match(log, /## Result/);
  await assert.rejects(run('do', 'end turn'), /No fight is going on/);
  await assert.rejects(run('finish', '--fight', 'duel in the meadow'), /finished already/);
});

test('what is for the players has no numbers, and comes apart from what is only for the dungeon master', async () => {
  const { run, start } = newGame();
  await start(duel);
  const { lines, data } = await run('auto', '--rounds', '2');
  assert.ok(data.players.length > 2);
  for (const line of data.players) assert.doesNotMatch(line.replace(/\b[A-Z]{1,2}\d{1,2}\b|Round \d+/g, ''), /\d|AC|HP|Hit Point/, line);
  assert.ok(lines.indexOf('FOR THE PLAYERS') < lines.indexOf('ONLY FOR YOU'));
  assert.ok(lines.slice(lines.indexOf('ONLY FOR YOU')).some((line) => /\d+\/\d+ HP, AC \d+/.test(line)));
  // What was told isn't told again.
  assert.deepEqual((await run('status')).data.players, []);
});

test('the marks of a map say where everyone starts, and the rest get a place', async () => {
  const { start } = newGame();
  const { data, lines } = await start({
    name: 'Marks', map: 'Flooded cellar', seed: 1,
    party: [{ what: 'guard', count: 4, at: 'A', playedBy: 'player' }], enemies: [{ what: 'shrieker-fungus', count: 2, at: 'G' }, { what: 'shrieker-fungus', at: ['K6'] }],
  });
  const at = (id) => data.creatures.find((c) => c.id === id).at;
  assert.deepEqual([at('shrieker-fungus-1'), at('shrieker-fungus-2'), at('shrieker-fungus-3')], ['M3', 'M4', 'K6']);
  assert.match(lines[0], /^The simulator chose a place for guard-4 \([A-Z]\d+\)\.$/);
});

const bettany = (more = {}) => ({
  name: 'Bettany', species: 'human', background: 'sage', class: 'witch', level: 1,
  scores: { str: 8, dex: 14, con: 14, int: 12, wis: 16, cha: 10 }, ...more,
});
const wood = { name: 'Wood', map: 'open-field-20x12', seed: 'wood', party: [{ who: 'Bettany', at: 'D6' }], enemies: [{ what: 'tough', at: 'P6' }] };

test('a witch\'s familiar has the form and the name from her sheet, also in commands and pictures', async () => {
  const { file, folder, run, start } = newGame();
  await run('character', file('bettany.json', bettany({ familiar: { form: 'Cat', called: 'Pip' } })));
  const { lines, data } = await start(wood);
  assert.deepEqual(data.creatures.filter(({ id }) => /familiar|crann/.test(id)).map(({ id, name }) => [id, name]), [['familiar-cat', 'Pip']]);
  assert.doesNotMatch(lines.join('\n'), /Crann/);
  const { data: { files = [] }, lines: drawn } = await run('picture');
  const all = [...drawn, ...readdirSync(folder, { recursive: true }).filter((name) => /\.(?:html|svg)$/.test(name)).map((name) => readFileSync(join(folder, name), 'utf8')), ...files].join('\n');
  assert.match(all, /Pip/);
  assert.doesNotMatch(all, /Crann/);
  await run('rule', 'Pip', '--damage', '1', '--why', 'a test');
  assert.match((await run('status')).lines.join('\n'), /Pip/);
  await run('finish', '--why', 'a test');
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'characters', 'bettany.json'), 'utf8')).familiar, { form: 'Cat', called: 'Pip' });
});

test('a familiar that nobody described is a raven, a plan can change it, and a wrong one is refused', async () => {
  const pet = async (sheet, familiar) => {
    const { file, run, start } = newGame();
    await run('character', file('bettany.json', bettany(sheet)));
    const { data } = await start({ ...wood, party: [{ ...wood.party[0], ...(familiar ? { familiar } : {}) }] });
    return data.creatures.find(({ id }) => id.startsWith('familiar-')).name;
  };
  assert.equal(await pet({}), 'Raven');
  assert.equal(await pet({ familiar: { called: 'Soot' } }), 'Soot');
  assert.equal(await pet({ familiar: { form: 'cat', called: 'Pip' } }, { called: 'Pipkin' }), 'Pipkin');
  await assert.rejects(pet({ familiar: { form: 'owl' } }), /can't be a "owl"\. It can be/);
  await assert.rejects(pet({ familiar: { colour: 'black' } }), /colour/);
  await assert.rejects(pet({ familiar: { called: 7 } }), /"called" of the familiar must be some text/);
});

test('a plan that can\'t be played says why', async () => {
  const { start, run } = newGame();
  await assert.rejects(start({ ...duel, weather: 'rain' }), /"weather" isn't part of a fight/);
  await assert.rejects(start({ name: 'Empty' }), /needs "map"[^]*needs "party"[^]*needs "enemies"/);
  await assert.rejects(start({ ...duel, party: [{ who: 'Nobody' }] }), /no character called "Nobody" in this game\. +Make one with/);
  await assert.rejects(start({ ...duel, enemies: [{ what: 'zzz' }] }), /no creature called "zzz"/);
  await assert.rejects(start({ ...duel, enemies: [{ what: 'ogre', at: 'Q' }] }), /no mark "Q"/);
  await assert.rejects(start({ ...duel, enemies: [{ what: 'ogre', at: 'D6' }] }), /can't start like this/);
  await assert.rejects(start({ ...duel, enemies: [{ what: 'ogre', playedBy: 'player' }] }), /played by the simulator/);
  await assert.rejects(start({ ...duel, surprised: ['the moon'] }), /can't be surprised/);
  await start(duel);
  await assert.rejects(start(duel), /already a fight called/);
  await assert.rejects(run('status', '--fight', 'other'), /no fight called "other"/);
});

test('several things in one command stop at the first that can\'t be done', async () => {
  const { run, start } = newGame();
  await start(duel);
  const { data: { asks } } = await run('status');
  assert.equal(asks.kind, 'turn');
  const { lines, data } = await run('do', 'move E6', 'juggle', 'end turn');
  assert.match(lines[0], /^NOT DONE: "juggle" and "end turn", because Sir Aldo can't do "juggle" now/);
  assert.equal(data.creatures.find(({ id }) => id === 'knight-1').at, 'E6');
  await run('back');
  assert.equal((await run('status')).data.creatures.find(({ id }) => id === 'knight-1').at, 'D6');
});

test('a whole round goes in one command, each thing with its own settings', async () => {
  const { file, run, start } = newGame();
  await run('character', file('wren.json', {
    name: 'Wren', class: 'Wizard', level: 3, species: 'Human', background: 'Sage', scores: { str: 8, dex: 14, con: 14, int: 17, wis: 13, cha: 10 },
    prepared: ['Magic Missile', 'Shatter'],
  }));
  // Enemies that can't move or strike, so that nothing comes between the turns. One is far from the other, so the fight goes on.
  const { data: { asks: first } } = await start({ ...duel, party: [{ who: 'Wren', at: 'C6' }, ...duel.party], enemies: [{ what: 'shrieker-fungus', count: 2, at: ['J6', 'S6'] }] });
  const isWren = first.who === 'wren';
  const wren = [`${isWren ? '' : 'Wren: '}spell:shatter --at J6 --level 2`, 'move C7', 'end turn'];
  const aldo = [`${isWren ? 'Aldo: ' : ''}move E6`, 'end turn'];
  const { lines, data } = await run('do', ...(isWren ? [...wren, ...aldo] : [...aldo, ...wren]));
  assert.ok(!lines.some((line) => /^NOT DONE/.test(line)), lines.join('\n'));
  const at = (id) => data.creatures.find((c) => c.id === id)?.at;
  assert.deepEqual([at('wren'), at('knight-1')], ['C7', 'E6']);
  assert.ok(data.players.some((line) => /Shatter/.test(line)));
});

test('the only spell slot there is can be named', async () => {
  const { file, run, start } = newGame();
  await run('character', file('cor.json', { name: 'Cor', class: 'Cleric', level: 1, species: 'Human', background: 'Sage', scores: { str: 14, dex: 10, con: 15, int: 10, wis: 17, cha: 8 }, prepared: ['Healing Word', 'Bless'], now: { hp: 3 } }));
  const { data: { asks } } = await start({ ...duel, party: [{ who: 'Cor', at: 'C6' }], enemies: [{ what: 'shrieker-fungus', at: 'J6' }] });
  assert.equal(asks.who, 'cor');
  await assert.rejects(run('do', 'spell:healing-word:cor --level 2'), /can't be chosen|no level 2/);
  const { data } = await run('do', 'spell:healing-word:cor --level 1');
  assert.ok(data.creatures.find(({ id }) => id === 'cor').hp > 3);
});

test('the whole name of an option can be said, also one with a colon in it', async () => {
  const { run, start } = newGame();
  await start({ ...duel, enemies: [{ what: 'shrieker-fungus', at: 'J6' }] });
  const { data: { ready } } = await run('options');
  const { label } = ready.find((x) => /^Ready: .*sword/i.test(x.label));
  const { lines } = await run('do', label);
  assert.ok(!lines.some((line) => /^NOT DONE/.test(line)), lines.join('\n'));
  await run('back');
  await run('do', `Sir Aldo: ${label}`);
  await run('back');
  await assert.rejects(run('do', 'Nobody: end turn'), /Nobody here is called "Nobody"/);
});

test('an order never goes to someone it wasn\'t meant for', async () => {
  const { run, start } = newGame();
  const guards = [{ what: 'guard', called: 'Ann', at: 'C5', playedBy: 'player' }, { what: 'guard', called: 'Bea', at: 'C7', playedBy: 'player' }];
  const { data: { asks } } = await start({ ...duel, party: guards, enemies: [{ what: 'shrieker-fungus', at: 'J6' }] });
  const other = asks.name === 'Ann' ? 'Bea' : 'Ann';
  await assert.rejects(run('do', `${other}: end turn`), new RegExp(`it is ${asks.name}'s turn`));
  const { lines, data } = await run('do', 'end turn', 'end turn');
  assert.match(lines[0], new RegExp(`^NOT DONE: "end turn", because it is ${other}'s turn now\\. Write what ${other} does as "${other}: `));
  assert.equal(data.asks.name, other);
});

test('settings that aren\'t known or don\'t fit are refused before anything happens', async () => {
  const { run, start } = newGame();
  await start(duel);
  for (let i = 0; i < 10 && (await run('status')).data.asks.kind !== 'turn'; i++) await run('do', 'no');
  await assert.rejects(run('do', 'move E6', 'end turn --bogus 3'), /"--bogus 3" that isn't known/);
  await assert.rejects(run('do', 'move E6 --at'), /"--at" in [^]*needs a value/);
  await assert.rejects(run('do', 'move E6 --sure yes'), /takes no value/);
  await assert.rejects(run('do', 'move E6', 'end turn', '--at', 'E6'), /inside its quotes/);
  assert.equal((await run('status')).data.creatures.find(({ id }) => id === 'knight-1').at, 'D6');
});

test('every report says what can be done now', async () => {
  const { run, start } = newGame();
  await start({ ...duel, enemies: [{ what: 'ogre', at: 'E6' }] });
  for (let i = 0; i < 10 && (await run('status')).data.asks.kind !== 'turn'; i++) await run('do', 'no');
  const { lines } = await run('status');
  assert.ok(lines.some((line) => /^ {2}attack:Greatsword:<ogre-1>/.test(line)));
  assert.ok(lines.some((line) => /^ {2}Also: .*action:dodge.*end-turn/.test(line)));
});

test('a Rogue has its Sneak Attack without being asked, and without a bow it fights up close', async () => {
  const { folder, file, run, start } = newGame();
  const sly = { name: 'Sly', class: 'Rogue', level: 1, species: 'Human', background: 'Criminal', scores: { str: 8, dex: 17, con: 14, int: 13, wis: 12, cha: 10 } };
  const profiles = () => JSON.parse(readFileSync(join(folder, 'fights', `${duel.name.toLowerCase().replaceAll(' ', '-')}.json`), 'utf8')).state.profiles;
  await run('character', file('sly.json', { ...sly, items: [{ item: 'Shortsword', worn: true }] }));
  await start({ ...duel, party: [{ who: 'Sly', at: 'E5' }, { what: 'guard', at: 'G5', playedBy: 'player' }], enemies: [{ what: 'shrieker-fungus', at: 'F6' }] });
  assert.equal(profiles().sly, 'front-line');
  const told = [];
  for (let i = 0; i < 12; i++) {
    const { data: { asks, over } } = await run('status');
    if (over) break;
    if (asks.who === 'sly') told.push(...(await run('do', 'attack:Shortsword:shrieker-fungus-1')).data.numbers);
    if ((await run('status')).data.over) break;
    await run('do', 'end turn');
  }
  const hits = told.filter((line) => /piercing/.test(line));
  assert.ok(hits.length, told.join('\n'));
  // The guard is beside the enemy, so every hit has it: once a turn.
  for (const line of hits) assert.match(line, /plus \d+d6/);

  const again = newGame();
  await again.run('character', file('sly.json', { ...sly, items: [{ item: 'Shortbow', worn: true }, { item: 'Arrows', count: 20 }] }));
  await again.start({ ...duel, party: [{ who: 'Sly', at: 'E5' }] });
  const saved = JSON.parse(readFileSync(join(again.folder, 'fights', 'duel-in-the-meadow.json'), 'utf8'));
  assert.equal(saved.state.profiles.sly, 'archer');
});

test('a move that lets an enemy strike needs a second yes', async () => {
  const { run, start } = newGame();
  await start({ ...duel, enemies: [{ what: 'ogre', at: 'E6' }] });
  for (let i = 0; i < 10 && (await run('status')).data.asks.kind !== 'turn'; i++) await run('do', 'no');
  const { data } = await run('options');
  const risky = data.moves.find(({ provokes }) => provokes?.length);
  assert.ok(risky);
  await assert.rejects(run('do', risky.id), /Opportunity Attack[^]*--sure[^]*Nothing has happened yet/);
  assert.ok((await run('do', risky.id, '--sure')).data);
});

test('a stat block for this game alone, and rulings', async () => {
  const { folder, file, run, start } = newGame();
  const made = await run('monster', file('hound.txt', `Ash Hound
Medium Monstrosity, Unaligned
AC 13  Initiative +2 (12)
HP 22 (4d8 + 4)
Speed 40 ft.
Str 14 +2 +2 Dex 15 +2 +2 Con 13 +1 +1 Int 3 -4 -4 Wis 12 +1 +1 Cha 6 -2 -2
Senses Darkvision 60 ft.; Passive Perception 11
Languages None
CR 1 (XP 200; PB +2)
Actions
Bite. Melee Attack Roll: +4, reach 5 ft. Hit: 7 (1d10 + 2) Piercing damage.`));
  assert.equal(made.data.id, 'ash-hound');
  assert.ok(existsSync(join(folder, 'monsters', 'ash-hound.json')));
  assert.ok(!existsSync(join(HOME, 'content/arbanis/monsters/ash-hound.json')));
  await start({ ...duel, enemies: [{ what: 'Ash Hound', at: 'J6' }] });
  await assert.rejects(run('rule', 'hound', '--damage', '5'), /Say why/);
  for (let i = 0; i < 10 && (await run('status')).data.asks.kind !== 'turn'; i++) await run('do', 'no');
  const before = (await run('status')).data.creatures.find(({ id }) => id === 'ash-hound-1');
  const { data } = await run('rule', 'hound', '--damage', '5', '--type', 'cold', '--condition', 'prone', '--why', 'an icicle falls');
  const hound = data.creatures.find(({ id }) => id === 'ash-hound-1');
  assert.deepEqual([hound.hp, hound.conditions.includes('prone')], [before.hp - 5, true]);
  assert.ok(data.players.includes('An icicle falls.'));
  await assert.rejects(run('finish'), /isn't over/);
  assert.match((await run('finish', '--why', 'the hound runs home')).sentence, /is over after \d+ rounds?\.$/);
});

test('nothing of a game can be kept in the repository', async () => {
  await assert.rejects(runCommand('dm', ['list', '--game', join(HOME, 'results', 'game')]), /has to be outside the simulator/);
  // Nor through a link that leads there.
  symlinkSync(HOME, join(root, 'link'), 'junction');
  await assert.rejects(runCommand('dm', ['list', '--game', join(root, 'link')]), /has to be outside the simulator/);
  await assert.rejects(runCommand('dm', ['list']), /Say which folder/);
});

test('every part says how it is written', async () => {
  const { run } = newGame();
  for (const [part, { usage, words }] of Object.entries(DM_PARTS)) {
    assert.match(usage, new RegExp(`^sim dm ${part}`));
    if (words[0]) await assert.rejects(run(part), /Write it like/);
  }
  await assert.rejects(run('dance'), /There is no "sim dm dance"/);
  await assert.rejects(run('list', '--why', 'x'), /has no --why/);
});

test('a sheet and a drawing become a fight, and what changed goes back to the sheet', async () => {
  const { folder, file, run, start } = newGame();
  const example = (name) => readFileSync(new URL(`dm/${name}`, import.meta.url), 'utf8');
  const drawn = await run('map', file('cellar.txt', example('cellar.txt')));
  const [map] = readdirSync(join(folder, 'maps')).filter((name) => name === 'flooded-cellar.json');
  assert.ok(map, 'the map is kept in the game');
  assert.ok(drawn.lines.length > 3, 'the map is told back');

  const sheet = JSON.parse(example('tamsin.json'));
  await run('character', file('tamsin.json', sheet));
  const { sentence } = await start({
    name: 'Cellar', map: 'flooded-cellar', seed: 'cellar',
    party: [{ who: 'Tamsin', at: 'A', playedBy: 'simulator' }, { what: 'knight', at: 'A', playedBy: 'simulator' }],
    enemies: [{ what: 'goblin-warrior', at: 'G' }],
  });
  assert.match(sentence, /^Cellar has begun\. /);
  const saved = JSON.parse(readFileSync(join(folder, 'fights', 'cellar.json'), 'utf8'));
  assert.equal(saved.characters['tamsin-vale'].state.hp.current, sheet.now.hp, 'the Hit Points on the sheet');
  // A PNG where there is a browser to make it with, and else the drawing itself, as on Allen's PC.
  const { data } = await run('picture');
  assert.match(data.file, (await hasBrowser()) ? /\.png$/ : /\.svg$/);
  assert.deepEqual(readdirSync(join(folder, 'fights')).filter((name) => /\.(png|svg)$/.test(name)), [basename(data.file)]);
  if (!(await run('status')).data.over) await run('auto');
  const { lines } = await run('finish');
  const said = lines.join('\n');
  assert.match(said, /What to change on the sheets|Nothing (has )?change/i);
  assert.doesNotMatch(said, /Knight:/, 'only what has a sheet');
  const kept = JSON.parse(readFileSync(join(folder, 'characters', 'tamsin-vale.json'), 'utf8'));
  assert.ok(kept.items.some(({ item }) => item === "Grandmother's brass compass"), 'what the simulator doesn\'t know stays on the sheet');
});
