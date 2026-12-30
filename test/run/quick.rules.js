// Quick fights: one request gives a saved fight and a result, any choice can be changed, and what
// doesn't work yet is named. Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as engine from '../../engine/dist/index.js';
import { parseSquare, spaceForSize } from '../../src/core/grid.js';
import { isOver } from '../../src/rules/fight.js';
import { withGear } from '../../src/rules/gear.js';
import { caution, cautions } from '../../src/run/caution.js';
import { check } from '../../src/run/check.js';
import { runCommand } from '../../src/run/commands.js';
import { loadContent } from '../../src/run/content.js';
import { contentFor, playFight, preparePlan } from '../../src/run/fight.js';
import { HERO_CLASSES, makeHero } from '../../src/run/heroes.js';
import { placesFor } from '../../src/run/places.js';
import { makeFight, nameOf, tacticsOf } from '../../src/run/quick.js';
import { readRequest } from '../../src/run/request.js';
import { unfinishedIn } from '../../src/run/unfinished.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
const content = await loadContent();
const { catalog, coverage } = content;

/** A copy of the content, so that nothing is saved among the real fights. */
const contentRoot = mkdtempSync(join(tmpdir(), 'arbanis-quick-'));
after(() => rmSync(contentRoot, { recursive: true, force: true }));
for (const folder of ['content', 'setups', 'profiles']) cpSync(join(home, folder), join(contentRoot, folder), { recursive: true });
const sim = (name, ...args) => runCommand(name, args, { contentRoot, root: join(contentRoot, 'results') });
const savedFight = (id) => JSON.parse(readFileSync(join(contentRoot, 'setups', `${id}.json`), 'utf8'));

/** Who is on each side: "2 troll", "wizard 5 fireball". */
const sidesOf = (said) => readRequest(said, content).sides.map((members) => {
  const counts = new Map();
  for (const { use, hero } of members) {
    const words = use ?? [hero.class, hero.level, hero.species, hero.subclass, ...hero.wants, ...Object.entries(hero.gear).map(([id, n]) => `${n}x${id}`)].filter(Boolean).join(' ');
    counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  return [...counts].map(([words, n]) => `${n} ${words}`).join(', ');
});
const planOf = (said, how) => {
  const { setup } = makeFight(said, content, how);
  return preparePlan({ ...content, setups: new Map([[setup.id, setup]]) }, setup.id);
};

/** A creature with a Legendary Action that nobody can work out. */
const GLOAM_OX = `
Gloam Ox
Large Monstrosity, Unaligned
AC 13 Initiative +0 (10)
HP 76 (9d10 + 27)
Speed 40 ft.
MOD SAVE MOD SAVE MOD SAVE
Str 18 +4 +4 Dex 10 +0 +0 Con 16 +3 +3
Int 3 -4 -4 Wis 12 +1 +1 Cha 6 -2 -2
Senses Darkvision 60 ft.; Passive Perception 11
Languages None
CR 3 (XP 700; PB +2)
Actions
Gore. Melee Attack Roll: +6, reach 5 ft. Hit: 13 (2d8 + 4) Piercing damage.
Legendary Actions
Legendary Action Uses: 3 (4 in Lair). Immediately after another creature's turn, the ox can expend a use to take one of the following actions.
Butt. The ox makes one Gore attack.
Dusk Bellow. The ox lows, and every shadow in the valley turns to face it.
`;

// --- done when: one request, a saved setup and a result ---------------------------------------

const TROLLS = 'four-level-5-characters-against-two-trolls';

test('one short request gives a saved setup and a result', async () => {
  const { sentence, lines, data } = await sim('fight', 'four level 5 characters against two Trolls', '--fights', '2');
  assert.match(sentence, /^The party won \d+ percent of 2 fights of a level 5 Fighter, Cleric, Wizard and Rogue against two Trolls/);
  assert.equal(data.setup, TROLLS);
  assert.equal(data.summary.totals.fights, 2);
  assert.equal(data.summary.tactics.used, 'full');
  const setup = savedFight(TROLLS);
  assert.deepEqual(setup.sides.map(({ members }) => members.map(({ use }) => use)), [['fighter', 'cleric', 'wizard', 'rogue'], ['troll', 'troll']]);
  assert.ok(Object.values(setup.characters).every(({ level }) => level === 5));
  // It says what it chose.
  for (const chosen of [/Fighter.*level 5.*AC 18.*Splint Armor.*front-line.*Starts at/, /2 Trolls.*eager-raiders/, /Map: Open Field/]) {
    assert.ok(lines.some((line) => chosen.test(line)), String(chosen));
  }
  assert.ok((await check(contentRoot)).ok);
});

test('a fight with an unfinished ability names it, and its result is never called accurate', async () => {
  // Every ability of the SRD's monsters works by now, so this one is made up.
  const file = join(contentRoot, 'gloam-ox.txt');
  writeFileSync(file, GLOAM_OX);
  await sim('import-monster', file, '--save');
  await sim('fight', 'four level 5 characters against a Gloam Ox', '--fights', '2');
  const { sentence, lines } = await sim('ask', 'latest', '--about', 'damage');
  assert.match(sentence, /This isn't accurate yet: .*Dusk Bellow.* for the Gloam Ox/);
  assert.match(sentence, /provisional/);
  assert.ok(lines.some((line) => /The Gloam Ox.*Dusk Bellow/.test(line)));
  const replay = await sim('replay', 'latest');
  assert.match(replay.sentence, /isn't accurate yet.*provisional/);
});

test('any choice can be changed, and the fight runs again', async () => {
  const { sentence, data } = await sim('change', TROLLS, '--set', 'wizard.level=7', '--set', 'rogue.class=ranger', '--set', 'fighter.with=a longbow',
    '--set', 'fighter.aggression=0.9', '--set', 'cleric.at=B2', '--without', 'troll-2', '--add', 'enemies:three goblins', '--fights', '1');
  assert.match(sentence, /a level 5 Fighter, Cleric, a level 7 Wizard and a level 5 Ranger against a Troll and three Goblin Warriors/);
  const setup = savedFight(TROLLS);
  assert.equal(setup.characters.wizard.level, 7);
  assert.equal(setup.characters.wizard.build.levels.length, 6);
  assert.equal(setup.characters.rogue, undefined);
  assert.equal(setup.sides[0].members[0].carry.longbow, 1);
  assert.equal(setup.sides[0].members[1].at, 'B2');
  assert.deepEqual(setup.sides[1].members.map(({ use }) => use), ['troll', 'goblin-warrior', 'goblin-warrior', 'goblin-warrior']);
  assert.ok(readdirSync(join(contentRoot, 'profiles')).includes('front-line-with-aggression-0-9.json'));
  assert.equal(data.summary.plan.changes.length, 0);
  assert.ok((await check(contentRoot)).ok);

  // Another map gives everyone another place, and --as leaves the first fight alone.
  const before = readFileSync(join(contentRoot, 'setups', `${TROLLS}.json`), 'utf8');
  await sim('change', TROLLS, '--map', 'stone yard', '--as', 'Yard fight', '--fights', '0');
  assert.equal(readFileSync(join(contentRoot, 'setups', `${TROLLS}.json`), 'utf8'), before);
  assert.equal(savedFight('yard-fight').map, 'stone-yard-16x12');
  assert.notEqual(savedFight('yard-fight').sides[0].members[1].at, 'B2');
  assert.ok((await check(contentRoot)).ok);
});

test('a change for one time leaves the saved fight alone, and so does a change that fails', async () => {
  const before = readFileSync(join(contentRoot, 'setups', 'yard-fight.json'), 'utf8');
  const { sentence } = await sim('run', 'yard fight', '--set', 'cleric.level=1', '--set', 'limits.maxRounds=1', '--fights', '1');
  assert.match(sentence, /with Cleric's level set to 1/);
  await assert.rejects(sim('change', 'yard fight', '--set', 'wizard.level=21'), /1 to 20/);
  await assert.rejects(sim('change', 'yard fight', '--set', 'cleric.at=ZZ99'), /off the map/);
  await assert.rejects(sim('change', 'yard fight', '--set', 'troll.level=3'), /Only ready-made characters/);
  await assert.rejects(sim('change', 'yard fight'), /Say what to change/);
  assert.equal(readFileSync(join(contentRoot, 'setups', 'yard-fight.json'), 'utf8'), before);
});

test('the playtest fights can only be changed as a copy', async () => {
  const before = readFileSync(join(contentRoot, 'setups/the-crowd.json'), 'utf8');
  await assert.rejects(sim('change', 'the crowd', '--add', 'party:bard'), /--as/);
  await sim('change', 'the crowd', '--add', 'party:bard', '--as', 'crowd with a bard', '--fights', '0');
  assert.equal(readFileSync(join(contentRoot, 'setups/the-crowd.json'), 'utf8'), before);
  assert.equal(savedFight('crowd-with-a-bard').characters.bard.level, 3);
});

test('the same request is the same fight, and another one never takes its place', async () => {
  const count = () => readdirSync(join(contentRoot, 'setups')).length;
  await sim('fight', 'a level 1 wizard against a cat', '--fights', '0');
  const before = count();
  assert.match((await sim('fight', 'a level 1 wizard against a cat', '--fights', '0')).lines[0], /saved already/);
  assert.equal(count(), before);
  await sim('change', 'a-level-1-wizard-against-a-cat', '--set', 'wizard.level=2', '--fights', '0');
  await sim('fight', 'a level 1 wizard against a cat', '--fights', '0');
  assert.equal(savedFight('a-level-1-wizard-against-a-cat').characters.wizard.level, 2);
  assert.equal(savedFight('a-level-1-wizard-against-a-cat-2').characters.wizard.level, 1);
  await assert.rejects(sim('fight', 'a level 1 bard against a cat', '--name', 'the crowd', '--fights', '0'), /already a saved fight/);
});

test('ordinary fights say nothing of being provisional', () => {
  const plan = preparePlan(content, 'the crowd');
  assert.equal(plan.quick, undefined);
  assert.equal(caution(plan), '');
  assert.deepEqual(cautions(plan), []);
});

// --- reading a request ------------------------------------------------------------------------

test('requests as people say them', () => {
  const cases = {
    'Simulate a fight between four level five characters and two trolls.': ['1 fighter 5, 1 cleric 5, 1 wizard 5, 1 rogue 5', '2 troll'],
    'a level 5 fighter, a wizard with fireball and web, and a cleric vs. six goblins plus a goblin boss': ['1 fighter 5, 1 wizard 5 fireball web, 1 cleric 5', '6 goblin-warrior, 1 goblin-boss'],
    'The party versus 3 ogres': ['1 halvard, 1 karzith, 1 thalion, 1 ailsa-kit', '3 ogre'],
    'an evoker and a dwarf life cleric, all level 9, facing a pair of thugs and three swarms of bats': ['1 wizard 9 evoker, 1 cleric 9 dwarf life-domain', '2 tough, 3 swarm-of-bats'],
    'a party of three 7th-level paladins with plus one longswords against a young red dragon': ['3 paladin 7 1xweapon-1 1xlongsword', '1 young-red-dragon'],
    'What if a third level druid with two potions of healing fought a druid': ['1 druid 3 2xpotion-of-healing', '1 druid'],
    'level 5 bard with protection from evil and good and a longbow against a dozen wolves': ['1 bard 5 protection-from-evil-and-good 1xlongbow', '12 wolf'],
    'an archer against a level 6 wizard': ['1 fighter 6 1xlongbow', '1 wizard 6'],
    'a level 5 battle master fighter against two ogres': ['1 fighter 5 battle-master', '2 ogre'],
    'a level 11 spellwise fighter against 2 mages': ['1 fighter 11 spellwise', '2 mage'],
    'a level 11 wyrmguard fighter against a young silver dragon': ['1 fighter 11 wyrmguard', '1 young-silver-dragon'],
    'a level 11 inquisitor wizard against 2 mages': ['1 wizard 11 inquisitor', '2 mage'],
    'a level 11 fallen spire paladin against 2 ogres': ['1 paladin 11 oath-of-the-fallen-spire', '2 ogre'],
    'a level 11 first song druid against 2 ogres': ['1 druid 11 circle-of-the-first-song', '2 ogre'],
    'a level 11 blood hawk monk against 2 ogres': ['1 monk 11 warrior-of-the-blood-hawk', '2 ogre'],
    'a level 11 inked debt barbarian against 2 ogres': ['1 barbarian 11 path-of-the-inked-debt', '2 ogre'],
    'a level 11 cant bard against 2 ogres': ['1 bard 11 college-of-the-cant', '2 ogre'],
    'a level 11 stillhand rogue and a level 11 fighter against 2 ogres': ['1 rogue 11 stillhand, 1 fighter 11', '2 ogre'],
    'a level 11 lampbearer ranger against 2 ogres': ['1 ranger 11 lampbearer', '2 ogre'],
    'a level 11 ledger-keeper warlock against 2 ogres': ['1 warlock 11 ledger-keeper-patron', '2 ogre'],
    'a level 11 wild night cleric against 2 ogres': ['1 cleric 11 wild-night-domain', '2 ogre'],
    'a level 11 mirage walker ranger against 2 ogres': ['1 ranger 11 mirage-walker', '2 ogre'],
    'a wizard against a wolf': ['1 wizard 3', '1 wolf'],
  };
  for (const [said, wanted] of Object.entries(cases)) assert.deepEqual(sidesOf(said), wanted, said);
  assert.equal(readRequest('Halvard against a dozen skeletons in the walled hall', content).map, 'walled-hall-12x8');
  assert.match(readRequest('a wizard against a wolf', content).filled.join(), /No level was said/);
});

test('what can\'t be understood is said, and never guessed', () => {
  const cases = {
    'four level 5 characters': /against/,
    'a level 5 party against a dragon': /several kinds of dragon/,
    'a wizard against trols': /trols.*Troll/,
    'a wizard against wolves': /how many wolves/,
    'four level 21 wizards against a cat': /1 to 20/,
    'a purple wizard against a cat': /purple/,
    'a wizard with a banana against a cat': /banana/,
    'Halvard at level 5 against a wolf': /sheet of level 3/,
    'two trolls with clubs against a wizard': /stat block/,
    'four characters against two trolls on the moon': /The maps are/,
    'a wizard against 900 rats': /too many/,
  };
  for (const [said, message] of Object.entries(cases)) assert.throws(() => readRequest(said, content), message, said);
});

// --- characters -------------------------------------------------------------------------------

for (const classId of HERO_CLASSES) {
  test(`a ready-made ${classId} is complete at every level tried, and fights to the end`, () => {
    for (const level of [1, 5, 11, 20]) {
      const { build, recipe } = makeHero({ class: classId, level }, catalog, coverage);
      const found = engine.resolve(build, catalog);
      assert.ok(found.choices.every((c) => c.fixed !== null || found.selected(c).length >= found.required(c)), `level ${level}`);
      assert.equal(build.levels.length + 1, level);
      assert.equal(Boolean(recipe.subclass), level >= 3);
    }
    const plan = planOf(`a level 5 ${classId} against two bandits`);
    const { state } = playFight(plan.parts[0].setup, contentFor(content, plan), 3);
    assert.ok(isOver(state));
  });
}

test('a ready-made witch of each tradition brews as many bottles as she may, and fights to the end', () => {
  const said = { seer: 'a level 9 Seer', 'cauldron-witch': 'a level 9 Cauldron Witch', 'malefic-witch': 'a level 9 malefic witch' };
  for (const [subclass, words] of Object.entries(said)) {
    const [[{ hero }]] = readRequest(`${words} against an ogre`, content).sides;
    assert.deepEqual([hero.class, hero.subclass, hero.level], ['witch', subclass, 9]);
    // Build kit rules, part 2: brews at each level, and one more for a Cauldron Witch.
    for (const [level, count] of [[2, 2], [3, 3], [5, 4], [9, 5], [13, 6], [17, 7], [20, 7]]) {
      const { build, carry } = makeHero({ class: 'witch', level, subclass }, catalog, coverage);
      const brews = Object.entries(carry).filter(([id]) => catalog.magic_items[id]?.brew);
      assert.equal(brews.reduce((sum, [, qty]) => sum + qty, 0), count + Number(subclass === 'cauldron-witch'), `${subclass} ${level}`);
      const known = Object.values(build.choices).flat();
      assert.ok(brews.every(([id]) => known.includes(id)), 'only recipes that she knows');
    }
    for (const level of [2, 13]) {
      const plan = planOf(`a level ${level} ${subclass.replace('-', ' ')} and a level ${level} fighter against two ogres`);
      assert.ok(isOver(playFight(plan.parts[0].setup, contentFor(content, plan), 3).state));
    }
  }
  assert.equal(makeHero({ class: 'witch', level: 3 }, catalog, coverage).recipe.subclass, 'seer');
  assert.equal(readRequest('a level 3 witch against a wolf', content).sides[0][0].hero.class, 'witch');
});

test('equipment follows SRD page 24: 500 GP from level 5, 5,000 from 11, and no magic items unless asked for', () => {
  const carry = (level, gear) => makeHero({ class: 'fighter', level, gear }, catalog, coverage).carry;
  assert.deepEqual(carry(4), {});
  assert.deepEqual(carry(5), { 'splint-armor': 1, 'potion-of-healing': 2 }); // 200 GP and 100 GP
  assert.deepEqual(carry(11), { 'plate-armor': 1, 'potion-of-healing': 4 }); // 1,500 GP and 200 GP
  assert.deepEqual(carry(5, { 'potion-of-healing': 0 }), { 'splint-armor': 1 });
});

test('a character puts on what it is given, when that is better', () => {
  const armorClass = (recipe) => {
    const { build, carry } = makeHero(recipe, catalog, coverage);
    return engine.computePlaySheet(build, withGear(build, engine.createState(build, catalog), catalog, carry), catalog).armor_class.total;
  };
  assert.equal(armorClass({ class: 'fighter', level: 5 }), 18); // Splint Armor 17, Defense 1
  assert.equal(armorClass({ class: 'fighter', level: 5, gear: { 'leather-armor': 1 } }), 17); // It keeps its Chain Mail on.
  assert.equal(armorClass({ class: 'paladin', level: 5, gear: { 'armor-1': 1, 'plate-armor': 1, 'shield-2': 1 } }), 24); // 19, 4 and Defense 1
});

test('a caster prepares spells that work, and what was asked for', () => {
  const { build } = makeHero({ class: 'wizard', level: 5, wants: ['haste'] }, catalog, coverage);
  const spells = engine.computeSheet(build, catalog).spells.map(({ id }) => id);
  assert.ok(spells.includes('fireball') && spells.includes('haste'));
  assert.deepEqual(spells.filter((id) => coverage.spells[id].mark === 'missing' && id !== 'haste'), []);
  assert.throws(() => makeHero({ class: 'wizard', level: 3, wants: ['fireball'] }, catalog, coverage), /can't have Fireball/);
  assert.throws(() => makeHero({ class: 'wizard', level: 2, subclass: 'evoker' }, catalog, coverage), /from level 3/);
});

// --- places and tactics -----------------------------------------------------------------------

test('on every map everyone has a place of their own, and the sides stand apart', () => {
  const some = (n, size, back) => Array.from({ length: n }, () => ({ size, back }));
  const ours = [...some(2, 'Medium', false), ...some(2, 'Medium', true)];
  for (const map of content.maps.values()) {
    for (const theirs of [some(1, 'Medium', false), [...some(2, 'Large', false), ...some(4, 'Small', true)]]) {
      const places = placesFor(map, [ours, theirs]);
      const squares = places.flatMap((side, i) => side.flatMap((name, k) => {
        const [{ x, y }, size] = [parseSquare(name), spaceForSize([ours, theirs][i][k].size)];
        return Array.from({ length: size * size }, (_, n) => `${x + (n % size)},${y + Math.floor(n / size)}`);
      }));
      assert.equal(new Set(squares).size, squares.length, map.id);
      const [west, east] = places.map((side) => side.map((name) => parseSquare(name).x));
      assert.ok(Math.max(...west) + 2 <= Math.min(...east), `${map.id}: ${places}`);
      assert.ok(Math.max(...west.slice(2)) < Math.min(...west.slice(0, 2)), `${map.id}: the back row is behind`);
    }
  }
  assert.throws(() => placesFor(content.maps.get('walled-hall-12x8'), [some(200, 'Medium', false), ours]), /too small/);
});

test('every creature of the rules gets tactics, a place and a list of what doesn\'t work', () => {
  for (const monster of Object.values(catalog.monsters)) {
    assert.ok(content.profiles.has(tacticsOf(monster)), monster.id);
    unfinishedIn({ sides: [{ members: [{ use: monster.id }] }] }, content);
  }
  const tactics = { zombie: 'mindless-undead', 'animated-armor': 'walking-armor', wolf: 'wolf-pack', 'goblin-warrior': 'cowardly-raiders', lich: 'cunning-mastermind', knight: 'disciplined-soldiers', troll: 'eager-raiders' };
  for (const [id, profile] of Object.entries(tactics)) assert.equal(tacticsOf(catalog.monsters[id]), profile, id);
});

// --- what doesn't work yet --------------------------------------------------------------------

test('unfinished abilities come from the coverage list as it is now', () => {
  const setup = makeFight('a level 1 barbarian against a bandit', content).setup;
  const all = { ...content, characters: new Map([['barbarian', setup.characters.barbarian.build]]) };
  const mark = (value) => ({ ...all, coverage: { ...coverage, features: { ...coverage.features, 'barbarian:1:rage': { name: 'Rage', mark: value } } } });
  const isNamed = (from) => unfinishedIn(setup, from).missing.some(({ who, what }) => who === 'the Barbarian' && what === 'Rage');
  assert.ok(isNamed(mark('missing')));
  assert.ok(!isNamed(mark('works')));
});

test('a feature that is only unfinished for some choices is named for those who made them', () => {
  const missing = (said, style) => {
    const { setup } = makeFight(said, content);
    const characters = new Map(Object.entries(setup.characters).map(([id, { build }]) => [id, style ? { ...build, choices: { ...build.choices, style: [style] } } : build]));
    return unfinishedIn(setup, { ...content, characters }).missing.map(({ what }) => what);
  };
  assert.ok(!missing('a level 5 fighter against a bandit').some((what) => /Fighting Style|Weapon Mastery|Action Surge/.test(what)));
  // Since P21 every Fighting Style feat works, and so does the second Action Surge. What is left are the cantrips.
  assert.ok(!missing('a level 5 fighter with two weapon fighting against a bandit').includes('Fighting Style'));
  assert.ok(!missing('a level 17 fighter against a bandit').includes('Action Surge'));
  // Since P22 and P25 both the Paladin's and the Ranger's cantrips work.
  assert.ok(!missing('a level 5 paladin against a bandit', 'blessed-warrior').includes('Fighting Style'));
  assert.ok(!missing('a level 5 ranger against a bandit', 'druidic-warrior').includes('Fighting Style'));
});

test('unfinished abilities of creatures come from their stat blocks', () => {
  const missing = (use) => unfinishedIn({ sides: [{ members: [{ use }] }] }, content).missing.map(({ what }) => what);
  assert.deepEqual(missing('troll'), []);
  assert.deepEqual(missing('wolf'), []);
  assert.deepEqual(missing('unicorn'), []);
  assert.deepEqual(missing('wraith'), []);
  // Since P33 that is so for all 330 of them (the Build Plan's "done when").
  const srd = Object.values(catalog.monsters).filter(({ source }) => source === 'srd-5.2.1');
  assert.equal(srd.length, 330);
  assert.deepEqual(srd.filter(({ id }) => missing(id).length).map(({ id }) => id), []);
  // The stage 1 creatures were built and tested completely.
  const text = readFileSync(join(home, 'test/content/srd-stage-1-creatures.txt'), 'utf8');
  const stage1 = [...text.matchAll(/^== (.+), page/gm)].map(([, name]) => name.toLowerCase().replaceAll(' ', '-'));
  assert.equal(stage1.length, 13);
  for (const id of stage1) assert.deepEqual(missing(id), [], id);
});

test('what is missing from a creature follows the coverage list', () => {
  const missing = (mark) => {
    const monsters = { ...coverage.monsters, 'ogre:actions:greatclub': { name: 'Greatclub', ...mark } };
    return unfinishedIn({ sides: [{ members: [{ use: 'ogre' }] }] }, { ...content, coverage: { ...coverage, monsters } });
  };
  assert.deepEqual(missing({ mark: 'works' }).missing, []);
  assert.deepEqual(missing({ mark: 'simplified', simple: 'Short.' }).simplified, [{ who: 'the Ogre', what: 'Greatclub', note: 'Short.' }]);
  assert.deepEqual(missing({}).unlisted, [{ who: 'the Ogre', what: 'Greatclub' }]);
});

test('only creatures that are not in the SRD are called not compared with it', () => {
  const text = readFileSync(join(home, 'test/content/srd-monsters.txt'), 'utf8');
  const names = new Set([...text.matchAll(/^== (.+), page/gm)].map(([, name]) => name.replaceAll('\u2019', "'")));
  assert.equal(names.size, 330);
  for (const { id, name, source } of Object.values(catalog.monsters)) {
    const { unchecked } = unfinishedIn({ sides: [{ members: [{ use: id }] }] }, content);
    assert.deepEqual(unchecked, source === 'srd-5.2.1' && names.has(name) ? [] : [name], id);
  }
});

test('with everything working, a quick fight is still provisional but isn\'t called inaccurate', () => {
  const plan = planOf('Halvard against a bandit');
  plan.quick.unfinished.missing = [];
  assert.equal(caution(plan), 'This is provisional until the replays are approved.');
});

test('a creature is in its lair when the request says so, and only if that gives it something (page 255)', async () => {
  const { data, sentence } = await sim('fight', 'four level 13 characters against an adult red dragon in its lair', '--fights', '1');
  assert.match(sentence, /against an Adult Red Dragon in its lair/);
  const lair = () => savedFight(data.setup).sides[1].members[0].lair;
  assert.equal(lair(), true);
  await sim('change', data.setup, '--set', 'adult-red-dragon.lair=no', '--fights', '0');
  assert.equal(lair(), undefined);
  await sim('change', data.setup, '--set', 'adult-red-dragon.lair=yes', '--fights', '0');
  assert.equal(lair(), true);
  await assert.rejects(sim('change', data.setup, '--set', 'adult-red-dragon.lair=perhaps'), /yes or no/);
  await assert.rejects(sim('change', data.setup, '--set', 'fighter.lair=yes'), /nothing more in a lair/);
  assert.throws(() => makeFight('a level 5 fighter against a troll in its lair', content), /Troll gets nothing more in a lair/);
  // Without the word there is no lair, and in the fight the dragon has its fourth use.
  assert.equal(makeFight('a level 5 fighter against an adult red dragon', content).setup.sides[1].members[0].lair, undefined);
  assert.ok((await check(contentRoot)).ok);
});

test('names of fights read well', () => {
  const named = (said) => nameOf(makeFight(said, content).setup, content);
  assert.equal(named('three level 3 fighters and Halvard against an ogre, two wolves and three swarms of bats'), 'three level 3 Fighters and Halvard against an Ogre, two Wolves and three Swarms of Bats');
});

test('a quick fight can be played with either kind of tactics', async () => {
  for (const tactics of ['fast', 'full']) {
    const { data } = await sim('fight', 'a level 1 fighter against a bandit', '--fights', '1', '--tactics', tactics);
    assert.equal(data.summary.tactics.used, tactics);
  }
});

test('a name with brackets can be written the way it is shown', () => {
  const foes = (said) => makeFight(said, content).setup.sides[1].members.map(({ use }) => use);
  assert.deepEqual(foes('a level 15 fighter against a Waking Elder Dragon (Silver)'), ['waking-elder-dragon-silver']);
  assert.deepEqual(foes('a level 20 fighter against two Waking Elder Dragons (Red) and a troll'), ['waking-elder-dragon-red', 'waking-elder-dragon-red', 'troll']);
});
