// Round-trip tests of the stat-block reader (src/rules/stat-block.js) against all 330 SRD 5.2.1
// monsters: both rebuilt clean text from catalog.monsters and the raw pdftotext dump in
// test/content/srd-monsters.txt.
//
// Needs the engine: npm run engine:build && npm run test:content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadContent, loadEngine } from '../../src/run/content.js';
import { checkCreature } from '../../src/run/creatures.js';
import { readStatBlock } from '../../src/rules/stat-block.js';

const { catalog } = await loadContent();
const engine = await loadEngine();
const schema = engine.TABLE_SCHEMAS.monsters;
const srdMonsters = Object.values(catalog.monsters).filter(({ source }) => source === 'srd-5.2.1');

const signed = (n) => (n < 0 ? `-${-n}` : `+${n}`);
const capital = (word) => word[0].toUpperCase() + word.slice(1);
const title = (id) => id.split('-').map((word) => (word === 'of' ? word : capital(word))).join(' ');
const modifier = (score) => Math.floor((score - 10) / 2);

/** Rebuilds plain 2024 stat-block text from a simulator MonsterDef. */
function rebuildStatBlock(m) {
  const ability = (key) => `${capital(key)} ${m.abilities[key]} ${signed(modifier(m.abilities[key]))} ${signed(m.saving_throws[key])}`;
  const names = (list) => list.map(capital).join(', ');
  const speeds = Object.entries(m.speed).map(([way, feet]) => `${way === 'walk' ? '' : `${capital(way)} `}${feet} ft.${way === 'fly' && m.hover ? ' (hover)' : ''}`);
  const lines = [
    m.name,
    `${m.size} ${m.creature_type}, ${m.alignment}`,
    `AC ${m.armor_class} Initiative ${signed(m.initiative)} (${10 + m.initiative})`,
    `HP ${m.hit_points} (${m.hit_dice.replace(/([+-])/, ' $1 ')})`,
    `Speed ${[...speeds, ...(m.speed_note ? m.speed_note.split('; ') : [])].join(', ')}`,
    'MOD SAVE MOD SAVE MOD SAVE',
    `${ability('str')} ${ability('dex')} ${ability('con')}`,
    `${ability('int')} ${ability('wis')} ${ability('cha')}`,
  ];
  const [, noted, note] = /^(\w+): (.+)$/s.exec(m.defenses_note ?? '') ?? [];
  const defenses = (heading, list, conditions = []) => {
    const conditional = noted === heading ? [note] : [];
    const once = conditions.filter((condition) => !conditional.some((t) => t.toLowerCase().startsWith(`${condition} (`)));
    const all = [names(list), names([...once, ...conditional])].filter(Boolean).join('; ');
    if (all) lines.push(`${heading} ${all}`);
  };
  const skills = Object.entries(m.skills).map(([skill, bonus]) => `${title(skill)} ${signed(bonus)}`);
  if (skills.length) lines.push(`Skills ${skills.join(', ')}`);
  defenses('Vulnerabilities', m.vulnerabilities);
  defenses('Resistances', m.resistances);
  defenses('Immunities', m.immunities, m.condition_immunities);
  if (m.gear) lines.push(`Gear ${m.gear}`);
  lines.push(`Senses ${m.senses}`, `Languages ${m.languages}`);
  lines.push(`CR ${m.cr} (XP ${m.xp.toLocaleString('en-US')}; PB ${signed(m.proficiency_bonus)})`);
  const sections = {
    Traits: m.traits,
    Actions: m.actions,
    'Bonus Actions': m.bonus_actions,
    Reactions: m.reactions,
    'Legendary Actions': m.legendary_actions,
  };
  for (const [heading, entries] of Object.entries(sections)) {
    if (!entries.length) continue;
    lines.push(heading, ...(heading === 'Legendary Actions' ? [m.legendary_text] : []));
    for (const { name, recharge, text } of entries) {
      lines.push(`${name}${recharge ? ` (Recharge ${recharge})` : ''}. ${text}`);
    }
  }
  return lines.join('\n');
}

const NUMBERS = [
  'id', 'name', 'size', 'creature_type', 'alignment', 'armor_class', 'initiative',
  'hit_points', 'hit_dice', 'speed', 'hover', 'speed_note', 'abilities', 'saving_throws',
  'skills', 'resistances', 'vulnerabilities', 'immunities', 'condition_immunities',
  'gear', 'senses', 'passive_perception', 'languages', 'cr', 'xp', 'proficiency_bonus',
  'multiattack', 'legendary_uses', 'legendary_resistance',
];
const SECTIONS = ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions'];

/** The numbers that aren't the same. */
const numbersOff = (got, want) => NUMBERS.filter((key) => JSON.stringify(got[key]) !== JSON.stringify(want[key]))
  .map((key) => `${key}: got ${JSON.stringify(got[key])}, want ${JSON.stringify(want[key])}`);

/** An ability's data without its text, what is empty, and the order of its keys and conditions. */
function plainData(x) {
  if (Array.isArray(x)) return x.map(plainData);
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x)
    .filter(([key, value]) => key !== 'text' && value !== null && value !== false && !(Array.isArray(value) && !value.length))
    .map(([key, value]) => [key, key === 'conditions' ? [...value].sort() : plainData(value)])
    .sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Every ability whose data isn't exactly the engine's, with whether the reader says so. */
function abilitiesOff(got, want, unfinished) {
  const off = [];
  for (const section of SECTIONS) {
    assert.deepEqual(got[section].map(({ name }) => name), want[section].map(({ name }) => name.replaceAll('\u2019', "'")), `${want.name}: ${section}`);
    want[section].forEach((entry, i) => {
      const mine = got[section][i];
      if (JSON.stringify(plainData(mine)) === JSON.stringify(plainData(entry))) return;
      off.push({ ability: `${want.name}: ${entry.name}`, isNamed: unfinished.some((u) => u.name.startsWith(mine.name)) });
    });
  }
  return off;
}

// Abilities whose data differs from the engine's without being named as unfinished. In each the
// reader has what the text says.
const KNOWN = new Map([
  // Spells that the reader has, without what P32 added to them.
  ['Cloaker: Phantasms (Recharge after a Short or Long Rest)', 'casts Mirror Image, but Bright Light doesn\'t end it'],
  ['Pit Fiend: Hellfire Spellcasting', 'casts one of the spells, not two at once'],
  ["Unicorn: Unicorn's Blessing (3/Day)", 'casts its spells, on itself too'],
  ['Ghost: Etherealness', 'casts the spell, which leaves the fight, where the engine has it step out and back'],
  // The rest.
  // The rest.
  ['Half-Dragon: Draconic Origin', 'a choice of five damage types, which is said to be doubtful'],
  ['Half-Dragon: Claw', 'the same choice'],
  ["Half-Dragon: Dragon's Breath", 'the same choice'],
  ['Kraken: Lightning Strike', 'only a creature it can see'],
  ['Satyr: Mockery', 'only a creature it can see'],
  ['Gray Ooze: Amorphous', 'a space as narrow as 1 inch'],
  ['Shadow: Amorphous', 'a space as narrow as 1 inch'],
  ['Octopus: Compression', 'a space as narrow as 1 inch'],
  ['Rakshasa: Greater Magic Resistance', 'the engine adds the weakness that its Vulnerabilities line has'],
  ['Swarm of Insects: Swarm', 'the engine adds the choice that its Speed line has, which is said to be doubtful'],
  // The other half is in the Bite, whose "can't be targeted by the Tail" is named as unfinished.
  ['Giant Crocodile: Tail', 'spares whom it holds'],
  ['Tyrannosaurus Rex: Tail', 'spares whom it holds'],
  // The other half is in Swallow, which is named as unfinished.
  ['Giant Frog: Bite', 'not while it has swallowed someone'],
  ['Giant Toad: Bite', 'not while it has swallowed someone'],
]);

test('every rebuilt SRD stat block has the engine\'s own numbers, and names each ability that it has less of', () => {
  assert.equal(srdMonsters.length, 330);
  const numbers = [];
  const silent = [];
  let same = 0;
  let all = 0;
  for (const want of srdMonsters) {
    const res = readStatBlock(rebuildStatBlock(want), catalog);
    assert.equal(res.ok, true, `${want.name}: reader returned ok=false (${res.doubtful.join('; ')})`);
    const parsed = schema.safeParse(res.monster);
    assert.equal(parsed.success, true, `${want.name}: schema failed (${JSON.stringify(parsed.error?.issues)})`);
    assert.deepEqual(checkCreature(parsed.data, (id) => id in catalog.spells), [], `${want.name}: checkCreature failed`);

    numbers.push(...numbersOff(parsed.data, want).map((said) => `${want.name}: ${said}`));
    const off = abilitiesOff(parsed.data, want, res.unfinished);
    silent.push(...off.filter(({ ability, isNamed }) => !isNamed && !KNOWN.has(ability)).map(({ ability }) => ability));
    const count = SECTIONS.reduce((sum, section) => sum + want[section].length, 0);
    all += count;
    same += count - off.length;
  }
  assert.deepEqual(numbers, []);
  assert.deepEqual(silent, []);
  // It was 1,120 before P32 gave the engine Shape-Shift, Create Specter, Animate Trees and the like. The
  // reader names each of those as unfinished, which the line above makes sure of.
  assert.ok(same >= 1105, `Expected at least 1,105 of ${all} abilities to be the engine's own, got ${same}`);
});

test('no effect is made up: each condition, push or pull that is kept is in the engine\'s data too', () => {
  const extra = [];
  const count = { kept: 0 };
  for (const want of srdMonsters) {
    const monster = schema.parse(readStatBlock(rebuildStatBlock(want), catalog).monster);
    for (const section of ['traits', 'actions', 'bonus_actions']) {
      monster[section].forEach((entry, i) => {
        const theirs = want[section][i];
        const known = [...(theirs.attack?.on_hit ?? []), ...(theirs.save?.effects ?? [])].map(plainData);
        for (const effect of [...(entry.attack?.on_hit ?? []), ...(entry.save?.effects ?? [])]) {
          count.kept += 1;
          // Part of an effect may be left out (and named), but nothing may be in it that isn't theirs.
          const isTheirs = known.some((x) => Object.entries(plainData(effect)).every(([key, value]) => (key === 'conditions'
            ? value.every((condition) => x.conditions?.includes(condition))
            : JSON.stringify(x[key]) === JSON.stringify(value))));
          if (!isTheirs) extra.push(`${want.name}: ${entry.name}: ${JSON.stringify(effect)}`);
        }
      });
    }
  }
  assert.deepEqual(extra, []);
  assert.ok(count.kept >= 146, `${count.kept} effects`);
});

test('all 330 raw PDF stat blocks in srd-monsters.txt parse cleanly (catching only the known PDF misprint)', () => {
  const pdfText = readFileSync(new URL('./srd-monsters.txt', import.meta.url), 'utf8');
  const blocks = pdfText.split(/^== /m).slice(1);
  assert.equal(blocks.length, 330);

  let checkPassed = 0;
  for (const block of blocks) {
    const [heading, ...lines] = block.trim().split('\n');
    const name = heading.split(', page ')[0];
    const res = readStatBlock(`${name}\n${lines.join('\n')}`, catalog);
    assert.equal(res.ok, true, `${name}: raw PDF parse failed (${res.doubtful.join('; ')})`);
    const parsed = schema.safeParse(res.monster);
    assert.equal(parsed.success, true, `${name}: raw PDF schema failed`);

    const checkProblems = checkCreature(parsed.data, (id) => id in catalog.spells);
    if (name === 'Young White Dragon') {
      // SRD 5.2.1 p. 340 prints "Int 6 -2 2" (missing minus sign on save); reader catches it honestly.
      assert.ok(res.doubtful.some((d) => /INT saving throw is \+2/i.test(d)));
      assert.ok(checkProblems.some((p) => /saving_throws, int/.test(p)));
    } else {
      assert.deepEqual(checkProblems, [], `${name}: raw PDF checkCreature failed`);
      checkPassed++;
    }
  }
  assert.equal(checkPassed, 329);
});
