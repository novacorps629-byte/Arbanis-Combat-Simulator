// End-to-end tests for "sim import-monster": dry-run checking, refusing to overwrite SRD
// creatures, saving custom 2024 and 2014 creatures, sim check, quick fight setup, and
// reporting unfinished abilities in fight results. Uses only made-up and SRD creatures.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../../src/run/check.js';
import { runCommand } from '../../src/run/commands.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
const temps = [];
after(() => temps.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

function makeWorkspace() {
  const folder = mkdtempSync(join(tmpdir(), 'arbanis-p49-'));
  temps.push(folder);
  for (const dir of ['content', 'profiles', 'setups']) {
    cpSync(join(home, dir), join(folder, dir), { recursive: true });
  }
  return folder;
}

const PRISM_DRAKE_2024 = `
Prism Drake
Large Dragon, Unaligned
AC 15 Initiative +2 (12)
HP 76 (9d10 + 27)
Speed 30 ft., Fly 60 ft.
MOD SAVE MOD SAVE MOD SAVE
Str 17 +3 +3 Dex 14 +2 +5 Con 16 +3 +6
Int 8 -1 -1 Wis 12 +1 +4 Cha 10 +0 +0
Skills Perception +4
Immunities Radiant
Senses Darkvision 60 ft.; Passive Perception 14
Languages Draconic
CR 5 (XP 1,800; PB +3)
Traits
Prismatic Cloak. Whenever the drake takes Radiant damage, light scatters in a dazzling display around it.
Actions
Multiattack. The drake makes two Bite attacks.
Bite. Melee Attack Roll: +6, reach 5 ft. Hit: 12 (2d8 + 3) Piercing damage.
Spark Breath (Recharge 5–6). Dexterity Saving Throw: DC 14, each creature in a 30-foot Cone. Failure: 21 (6d6) Radiant damage. Success: Half damage.
Chromatic Pulse. The drake releases a silent ring of colored light that reverses gravity on loose pebbles.
`;

const CINDER_HOUND_2014 = `
Cinder Hound
Medium fiend, lawful evil
Armor Class 14 (natural armor)
Hit Points 45 (7d8 + 14)
Speed 40 ft.
STR DEX CON INT WIS CHA
16 (+3) 12 (+1) 14 (+2) 6 (-2) 12 (+1) 8 (-1)
Skills Perception +3
Damage Immunities fire
Senses darkvision 60 ft., passive Perception 13
Languages understands Infernal but can't speak
Challenge 3 (700 XP)

Pack Tactics. The hound has advantage on an attack roll against a creature if at least one of the hound's allies is within 5 feet of the creature and the ally isn't incapacitated.
Ash Step. Leaves faint glowing footprints on stone floors.

Actions
Multiattack. The hound makes two attacks: one with its bite and one with its claws.
Bite. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 10 (2d6 + 3) piercing damage plus 3 (1d6) fire damage.
Claw. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) slashing damage.
Fire Breath (Recharge 5-6). The hound exhales fire in a 15-foot cone. Each creature in that area must make a DC 12 Dexterity saving throw, taking 14 (4d6) fire damage on a failed save, or half as much damage on a successful one.
`;

const SRD_OGRE = `
Ogre
Large Giant, Chaotic Evil
AC 11 Initiative -1 (9)
HP 68 (8d10 + 24)
Speed 40 ft.
MOD SAVE MOD SAVE MOD SAVE
Str 19 +4 +4 Dex 8 -1 -1 Con 16 +3 +3
Int 5 -3 -3 Wis 7 -2 -2 Cha 7 -2 -2
Senses Darkvision 60 ft.; Passive Perception 8
Languages Common, Giant
CR 2 (XP 450; PB +2)
Actions
Greatclub. Melee Attack Roll: +6, reach 5 ft. Hit: 13 (2d8 + 4) Bludgeoning damage.
`;

test('import-monster checks a file without saving, names unfinished abilities, and refuses to overwrite SRD creatures', async () => {
  const root = makeWorkspace();
  const drakeFile = join(root, 'prism-drake.txt');
  const ogreFile = join(root, 'ogre.txt');
  writeFileSync(drakeFile, PRISM_DRAKE_2024);
  writeFileSync(ogreFile, SRD_OGRE);

  // Dry run shows summary and does NOT write a file.
  const preview = await runCommand('import-monster', [drakeFile], { contentRoot: root });
  assert.equal(preview.data.saved, false);
  assert.equal(preview.data.ok, true);
  assert.match(preview.sentence, /^Read Prism Drake .*2 unfinished abilities\. Not saved yet\.$/);
  assert.ok(preview.data.unfinished.some((u) => u.name === 'Prismatic Cloak'));
  assert.ok(preview.data.unfinished.some((u) => u.name === 'Chromatic Pulse'));
  assert.equal(existsSync(join(root, 'content/arbanis/monsters/prism-drake.json')), false);

  // Refuses to overwrite an SRD creature even with --save and --replace!
  await assert.rejects(
    () => runCommand('import-monster', [ogreFile, '--save', '--replace'], { contentRoot: root }),
    /Refused to overwrite SRD creature "ogre"/,
  );
  assert.equal(existsSync(join(root, 'content/arbanis/monsters/ogre.json')), false);

  // Saving under a new name succeeds!
  const renamed = await runCommand('import-monster', [ogreFile, '--save', '--name', 'Frost Ogre'], { contentRoot: root });
  assert.equal(renamed.data.saved, true);
  assert.equal(renamed.data.file, 'content/arbanis/monsters/frost-ogre.json');
  assert.equal(existsSync(join(root, 'content/arbanis/monsters/frost-ogre.json')), true);
});

test('a saved 2024 creature passes sim check, works in quick fight setup, and names its unfinished abilities in fight results', async () => {
  const root = makeWorkspace();
  const resultsDir = join(root, 'results');
  const drakeFile = join(root, 'prism-drake.txt');
  writeFileSync(drakeFile, PRISM_DRAKE_2024);

  const saved = await runCommand('import-monster', [drakeFile, '--save'], { contentRoot: root });
  assert.equal(saved.data.saved, true);
  assert.equal(existsSync(join(root, 'content/arbanis/monsters/prism-drake.json')), true);

  // sim check passes with zero problems
  const checked = await check(root);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));

  // sim list creatures includes Prism Drake
  const listed = await runCommand('list', ['creatures'], { contentRoot: root });
  assert.ok(listed.data.entries.some((e) => e.id === 'prism-drake' && e.name === 'Prism Drake'));

  // Quick fight setup finds and runs Prism Drake, and names both unfinished abilities in the result!
  const fought = await runCommand(
    'fight',
    ['four level 5 characters against one prism drake', '--fights', '2', '--seed', '1', '--tactics', 'fast'],
    { contentRoot: root, root: resultsDir },
  );
  assert.equal(fought.data.summary.fights, 2);
  const missing = fought.data.summary.plan.quick.unfinished.missing;
  assert.ok(missing.some((m) => m.who === 'the Prism Drake' && m.what === 'Prismatic Cloak'), JSON.stringify(missing));
  assert.ok(missing.some((m) => m.who === 'the Prism Drake' && m.what === 'Chromatic Pulse'), JSON.stringify(missing));
  // Caution lines also name them for the user
  const fullOut = [fought.sentence, ...fought.lines].join('\n');
  assert.match(fullOut, /Prismatic Cloak/);
  assert.match(fullOut, /Chromatic Pulse/);
});

test('a saved 2014 creature passes sim check and finishes a quick fight cleanly', async () => {
  const root = makeWorkspace();
  const resultsDir = join(root, 'results');
  const houndFile = join(root, 'cinder-hound.txt');
  writeFileSync(houndFile, CINDER_HOUND_2014);

  const saved = await runCommand('import-monster', [houndFile, '--save'], { contentRoot: root });
  assert.equal(saved.data.saved, true);
  assert.equal(saved.data.format, '2014');

  const checked = await check(root);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));

  const fought = await runCommand(
    'fight',
    ['two level 5 fighters against one cinder hound', '--fights', '2', '--seed', '3', '--tactics', 'fast'],
    { contentRoot: root, root: resultsDir },
  );
  assert.equal(fought.data.summary.fights, 2);
  const missing = fought.data.summary.plan.quick.unfinished.missing;
  assert.ok(missing.some((m) => m.who === 'the Cinder Hound' && m.what === 'Ash Step'), JSON.stringify(missing));
});

const OAKEN_WARDEN_2014 = `
Oaken Warden
Medium humanoid (any race), any alignment
Armor Class: 16 (chain shirt, shield)
Hit Points: 52 (8d8 + 16)
Speed: 30 ft.
STR DEX CON INT WIS CHA
16 (+3) 12 (+1) 14 (+2) 10 (+0) 12 (+1) 10 (+0)
Senses passive Perception 11
Languages Common
Challenge 3 (700 XP)
Actions
Multiattack. The warden makes two melee attacks.
Longsword. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) slashing damage, or 8 (1d10 + 3) slashing damage if used with two hands.
Root Snare. Melee Weapon Attack: +5 to hit, reach 10 ft., one target. Hit: 6 (1d6 + 3) bludgeoning damage, and the target forgets its own name.
Shock Ring (Recharge 5-6). Each creature within 10 feet of the warden must make a DC 13 Constitution saving throw, taking 9 (2d8) thunder damage on a failed save, or half as much damage on a successful one.
Reactions
Bark Skin. When a creature hits the warden, that creature must succeed on a DC 12 Dexterity saving throw or take 5 (1d10) piercing damage.
`;

test('a creature whose Multiattack has no names and whose blade fits two hands can be saved, and a fight names the parts that do nothing', async () => {
  const root = makeWorkspace();
  const file = join(root, 'oaken-warden.txt');
  writeFileSync(file, OAKEN_WARDEN_2014);
  const saved = await runCommand('import-monster', [file, '--save'], { contentRoot: root });
  assert.equal(saved.data.saved, true, JSON.stringify(saved.data.problems));
  assert.ok(saved.data.unfinished.some(({ name }) => name === 'Root Snare (in part)'));
  const checked = await check(root);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));

  const fought = await runCommand(
    'fight',
    ['two level 5 fighters against one oaken warden', '--fights', '2', '--seed', '3', '--tactics', 'fast'],
    { contentRoot: root, root: join(root, 'results') },
  );
  const missing = fought.data.summary.plan.quick.unfinished.missing.filter(({ who }) => who === 'the Oaken Warden');
  assert.deepEqual(missing.map(({ what }) => what).sort(), ['Bark Skin', 'part of Root Snare'], JSON.stringify(missing));
  assert.match(missing.find(({ what }) => what === 'part of Root Snare').note, /forgets its own name/);
});

test('bin/sim.js import-monster works from the command line with --json', () => {
  const root = makeWorkspace();
  const drakeFile = join(root, 'prism-drake.txt');
  writeFileSync(drakeFile, PRISM_DRAKE_2024);

  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(home, 'bin/sim.js'), 'import-monster', drakeFile, '--json'],
    { encoding: 'utf8' },
  );
  assert.equal(stderr, '');
  assert.equal(status, 0);
  const data = JSON.parse(stdout);
  assert.equal(data.saved, false);
  assert.equal(data.monster.id, 'prism-drake');
  assert.match(data.sentence, /^Read Prism Drake /);
});
