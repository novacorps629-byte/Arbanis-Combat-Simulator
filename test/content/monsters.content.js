// Compares all 330 monsters with the SRD PDF. srd-monsters.txt holds the PDF's own text
// (read-srd-monsters.js). Each monster's data is written out again in the PDF's layout, and the two
// texts have to be the same, so no number or word can be left out of the comparison.
//
// The numbers a fight uses are data beside that text. "sim check" (src/run/creatures.js) compares
// those with the text, and the second half of this file tests that it notices what is wrong.
//
// Needs the engine: npm run engine:install, npm run engine:build, npm run test:content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCatalog, srdPack } from '../../engine/dist/node.js';
import { loadContent } from '../../src/run/content.js';
import { checkCreature } from '../../src/run/creatures.js';

const { catalog, problems } = await loadContent();
const monsters = Object.values(catalog.monsters).filter(({ source }) => source === 'srd-5.2.1');

const printed = new Map();
const pdfText = readFileSync(new URL('./srd-monsters.txt', import.meta.url), 'utf8');
for (const block of pdfText.split(/^== /m).slice(1)) {
  const [heading, ...lines] = block.trim().split('\n');
  printed.set(plain(heading.split(', page ')[0]), lines.join('\n'));
}

/** Typographic marks made plain. */
function plain(text) {
  return text
    .replace(/[\u2019\u2018]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/\u00ad/g, '')
    .replace(/[_*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
/**
 * The same without spaces and without hyphens inside words, because the PDF breaks lines at both
 * ("5-footwide", "Shape- Shift"). The minus of a negative number stays: it follows no letter.
 */
const letters = (text) => plain(text).replace(/(\w)- ?(?=\w)/g, '$1').replaceAll(' ', '');

/** What the PDF prints in another way. Each is printed once in the block of this monster. */
const ODD = {
  // The order of the words, at four young dragons.
  'Gold Dragon Wyrmling': [['(700 XP;', '(XP 700;']],
  'Silver Dragon Wyrmling': [['(450 XP;', '(XP 450;']],
  'White Dragon Wyrmling': [['(450 XP;', '(XP 450;']],
  // Its Intelligence of 6 gives -2, and the minus of the save is missing on page 340.
  'Young White Dragon': [['(2,300 XP;', '(XP 2,300;'], ['Int 6 -2 2 ', 'Int 6 -2 -2 ']],
  // The score in brackets doesn't follow from the bonus. Fights roll Initiative and don't use it.
  'Gray Ooze': [['Initiative -2 (13)', 'Initiative -2 (8)']],
  'Invisible Stalker': [['Initiative +7 (22)', 'Initiative +7 (17)']],
};

const signed = (n) => (n < 0 ? `-${-n}` : `+${n}`);
const capital = (word) => word[0].toUpperCase() + word.slice(1);
const title = (id) => id.split('-').map((word) => (word === 'of' ? word : capital(word))).join(' ');
const modifier = (score) => Math.floor((score - 10) / 2);

/** A monster's data in the layout of the SRD. */
function statBlock(m) {
  const ability = (key) => `${capital(key)} ${m.abilities[key]} ${signed(modifier(m.abilities[key]))} ${signed(m.saving_throws[key])}`;
  const names = (list) => list.map(capital).join(', ');
  const speeds = Object.entries(m.speed).map(([way, feet]) => `${way === 'walk' ? '' : `${capital(way)} `}${feet} ft.${way === 'fly' && m.hover ? ' (hover)' : ''}`);
  const lines = [
    `${m.size} ${m.creature_type}, ${m.alignment}`,
    `AC ${m.armor_class} Initiative ${signed(m.initiative)} (${10 + m.initiative})`,
    `HP ${m.hit_points} (${m.hit_dice.replace(/([+-])/, ' $1 ')})`,
    `Speed ${[...speeds, ...(m.speed_note ? m.speed_note.split('; ') : [])].join(', ')}`,
    'MOD SAVE MOD SAVE MOD SAVE',
    `${ability('str')} ${ability('dex')} ${ability('con')}`,
    `${ability('int')} ${ability('wis')} ${ability('cha')}`,
  ];
  // A defense with a condition of its own is a note, such as "Immunities: Charmed (with Mind Blank)".
  const [, noted, note] = /^(\w+): (.+)$/s.exec(m.defenses_note ?? '') ?? [];
  const defenses = (name, list, conditions = []) => {
    const conditional = noted === name ? [note] : [];
    // The condition itself counts in fights too, and the PDF prints it once.
    const once = conditions.filter((condition) => !conditional.some((text) => text.toLowerCase().startsWith(`${condition} (`)));
    const all = [names(list), names([...once, ...conditional])].filter(Boolean).join('; ');
    if (all) lines.push(`${name} ${all}`);
  };
  const skills = Object.entries(m.skills).map(([skill, bonus]) => `${title(skill)} ${signed(bonus)}`);
  if (skills.length) lines.push(`Skills ${skills.join(', ')}`);
  defenses('Vulnerabilities', m.vulnerabilities);
  defenses('Resistances', m.resistances);
  defenses('Immunities', m.immunities, m.condition_immunities);
  if (m.gear) lines.push(`Gear ${m.gear}`);
  lines.push(`Senses ${m.senses}`, `Languages ${m.languages}`);
  lines.push(`CR ${m.cr} (XP ${m.xp.toLocaleString('en-US')}; PB ${signed(m.proficiency_bonus)})`);
  const sections = { Traits: m.traits, Actions: m.actions, 'Bonus Actions': m.bonus_actions, Reactions: m.reactions, 'Legendary Actions': m.legendary_actions };
  for (const [heading, entries] of Object.entries(sections)) {
    if (!entries.length) continue;
    lines.push(heading, ...(heading === 'Legendary Actions' ? [m.legendary_text] : []));
    for (const { name, recharge, text } of entries) lines.push(`${name}${recharge ? ` (Recharge ${recharge})` : ''}. ${text}`);
  }
  return lines.join('\n');
}

test('the content has no problems, and the PDF has the same 330 monsters', () => {
  assert.deepEqual(problems, []);
  assert.equal(printed.size, 330);
  assert.deepEqual(monsters.map(({ name }) => name).toSorted(), [...printed.keys()].toSorted());
});

test('every stat block is the same as in the SRD PDF, number by number and word by word', () => {
  for (const monster of monsters) {
    // More XP in a lair makes no difference in a fight, so the data doesn't have it.
    let block = plain(printed.get(monster.name)).replace(/, or [\d,]+ in lair;/, ';');
    for (const [odd, usual] of ODD[monster.name] ?? []) {
      assert.equal(block.split(odd).length, 2, `${monster.name}: "${odd}" isn't printed there`);
      block = block.replace(odd, usual);
    }
    assert.equal(letters(statBlock(monster)), letters(block), monster.name);
    assert.ok(monster.senses.includes(`Passive Perception ${monster.passive_perception}`), monster.name);
  }
});

test('an immunity with a condition of its own counts in a fight (pages 305 and 334)', () => {
  // The Archmage casts Mind Blank before combat. The Vampire Familiar can only be Charmed by its own master.
  for (const id of ['archmage', 'vampire-familiar']) {
    const { condition_immunities: immune, defenses_note: note } = catalog.monsters[id];
    assert.ok(immune.includes('charmed') && note.includes('Charmed ('), id);
  }
});

test('every use a day is the one in the name', () => {
  for (const monster of monsters) {
    for (const { name, per_day: uses } of [...monster.actions, ...monster.bonus_actions, ...monster.reactions]) {
      // "Recharge after a Short or Long Rest" (the Cloaker's Phantasms) is once in a fight.
      const rests = /\(Recharge after a/.test(name) ? 1 : 0;
      assert.equal(uses, Number(/\((\d+)\/Day/.exec(name)?.[1] ?? rests) || null, `${monster.name}: ${name}`);
    }
  }
});

// --- what sim check notices --------------------------------------------------------------------

const check = (monster) => checkCreature(monster, (id) => id in catalog.spells);
/** The monster's problems after a change to an attack or save, found by the name of its action. */
const after = (id, name, change) => {
  const monster = structuredClone(catalog.monsters[id]);
  change([...monster.actions, ...monster.traits].find((x) => x.name === name), monster);
  return check(monster);
};

test('sim check finds every mistake that was in the engine\'s own data', () => {
  const found = Object.values(createCatalog(srdPack).monsters).flatMap((monster) => check(monster).map((message) => `${monster.id}: ${message}`));
  const about = (words) => found.filter((line) => line.includes(words)).map((line) => line.split(':').slice(0, words === ' is missing.' ? 2 : 1).join(':'));
  assert.deepEqual(about('doesn\'t say how many attacks'), ['dryad', 'hydra', 'mummy-lord', 'oni', 'vampire', 'warrior-veteran']);
  assert.deepEqual(about('the text of its Multiattack gives'), ['barbed-devil', 'clay-golem', 'medusa']);
  assert.deepEqual(about(' is missing.'), ['djinni: Storm Blade', 'djinni: Storm Bolt', 'eagle: Talons', 'giant-rat: Bite']);
});

test('a Multiattack without a count, or with a wrong one, is a problem', () => {
  const count = (id, multiattack) => check({ ...catalog.monsters[id], multiattack });
  assert.deepEqual(count('ogre', 2), ['"multiattack" is 2, but there is no action called Multiattack.']);
  assert.deepEqual(count('hydra', null), ['It has a Multiattack, but "multiattack" doesn\'t say how many attacks that is, so it would make one.']);
  assert.deepEqual(count('brown-bear', 3), ['"multiattack" is 3, but the text of its Multiattack gives 2.']);
  assert.match(after('brown-bear', 'Multiattack', (x) => { x.text = 'The bear attacks a lot.'; })[0], /its text can't be read/);
  for (const monster of monsters.filter(({ multiattack }) => multiattack)) assert.equal(count(monster.id, null).length, 1, monster.id);
});

test('damage that differs from the text is a problem, for every attack, save and aura', () => {
  const wrong = [
    (damage) => { damage.pop(); },
    (damage) => { damage[0].type = damage[0].type === 'force' ? 'cold' : 'force'; },
    (damage) => { damage[0].average += 1; },
    (damage) => { damage.push({ average: 3, dice: '1d6', bonus: 0, type: 'force' }); },
  ];
  let tried = 0;
  for (const monster of monsters) {
    for (const list of ['traits', 'actions', 'bonus_actions']) {
      monster[list].forEach((ability, i) => {
        for (const part of ['attack', 'save', 'aura'].filter((key) => ability[key]?.damage?.length)) {
          for (const change of wrong) {
            const copy = structuredClone(monster);
            change(copy[list][i][part].damage);
            // An aura's text has no "Hit" or "Failure", so what is left out there isn't noticed.
            if (part === 'aura' && change === wrong[0]) continue;
            assert.notDeepEqual(check(copy), [], `${monster.id}: ${ability.name}, ${change}`);
            tried += 1;
          }
        }
      });
    }
  }
  assert.ok(tried > 1500, `${tried} mistakes tried`);
});

test('a reach, a range, an area, a save or half damage that differs from the text is a problem', () => {
  assert.deepEqual(after('eagle', 'Talons', (x) => { x.attack.reach = null; }), ['Talons: its text says "reach 5 ft.", but "reach" is missing.']);
  assert.deepEqual(after('ogre', 'Javelin', (x) => { x.attack.range = null; }), ['Javelin: its text says "range 30/120 ft.", but "range" is missing.']);
  assert.deepEqual(after('ogre', 'Javelin', (x) => { x.attack = null; }), ['Javelin: its text has an attack roll, but "attack" is missing, so it can\'t be used.']);
  assert.match(after('chimera', 'Fire Breath', (x) => { x.save.area.size = 60; })[0], /the area is a 60-foot cone, but its text says 15-foot Cone/);
  assert.match(after('chimera', 'Fire Breath', (x) => { x.save.ability = 'con'; })[0], /the save is a "Constitution Saving Throw"/);
  assert.match(after('chimera', 'Fire Breath', (x) => { x.save.on_success = 'none'; })[0], /halves the damage in its text, but not here/);
  assert.match(after('satyr', 'Mockery', (x) => { x.save.on_success = 'half'; })[0], /halves the damage here, but not in its text/);
});
