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

/** Compares all stat-block numbers, defenses, attacks, saves, spells, reactions and legendary actions. */
function compareMonsters(got, want) {
  const diffs = [];
  const checkEq = (label, a, b) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      diffs.push(`${label}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
    }
  };
  const coreFields = [
    'id', 'name', 'size', 'creature_type', 'alignment', 'armor_class', 'initiative',
    'hit_points', 'hit_dice', 'speed', 'hover', 'speed_note', 'abilities', 'saving_throws',
    'skills', 'resistances', 'vulnerabilities', 'immunities', 'condition_immunities',
    'gear', 'senses', 'passive_perception', 'languages', 'cr', 'xp', 'proficiency_bonus',
    'multiattack', 'legendary_uses', 'legendary_resistance',
  ];
  for (const key of coreFields) checkEq(key, got[key], want[key]);

  for (const sec of ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions']) {
    if (got[sec].length !== want[sec].length) {
      diffs.push(`${sec}.length: got ${got[sec].length}, want ${want[sec].length}`);
      continue;
    }
    for (let i = 0; i < want[sec].length; i++) {
      const g = got[sec][i];
      const w = want[sec][i];
      checkEq(`${sec}[${i}].name`, g.name, w.name);
      checkEq(`${sec}[${i}].recharge`, g.recharge, w.recharge);
      checkEq(`${sec}[${i}].per_day`, g.per_day, w.per_day);
      checkEq(`${sec}[${i}].once_per_round`, g.once_per_round, w.once_per_round);
      checkEq(`${sec}[${i}].attacks`, g.attacks, w.attacks);
      checkEq(`${sec}[${i}].uses`, g.uses, w.uses);
      checkEq(`${sec}[${i}].parry`, g.parry ?? null, w.parry ?? null);

      const atkCore = (a) => (a ? {
        kind: a.kind,
        bonus: a.bonus,
        reach: a.reach,
        range: a.range,
        damage: a.damage.map(({ average, dice, bonus, type }) => ({ average, dice, bonus, type })),
      } : null);
      checkEq(`${sec}[${i}].attack`, atkCore(g.attack), atkCore(w.attack));

      const saveCore = (s) => (s ? {
        ability: s.ability,
        dc: s.dc,
        damage: s.damage.map(({ average, dice, bonus, type }) => ({ average, dice, bonus, type })),
        on_success: s.on_success,
        conditions: [...s.conditions].sort(),
        area: s.area,
        range: s.range,
      } : null);
      checkEq(`${sec}[${i}].save`, saveCore(g.save), saveCore(w.save));

      const castsCore = (c) => (c ? {
        ability: c.ability,
        save_dc: c.save_dc,
        attack_bonus: c.attack_bonus,
        spells: c.spells.map(({ spell, level, per_day }) => ({ spell, level, per_day })),
      } : null);
      checkEq(`${sec}[${i}].casts`, castsCore(g.casts), castsCore(w.casts));
    }
  }
  return diffs;
}

// Known differences between the pure text reader and the engine's P31-patched SRD data:
// - Engine P31 moved `save.conditions` into custom `effects` (reader keeps standard `conditions`)
// - Reader parses single-spell `casts` / `save` / `parry` where engine YAML had null or custom `reacts`
// - Adult Bronze Dragon's Thunderclap deals 10 (3d6) Thunder in SRD text, which engine YAML missed
// - Half-Dragon's Draconic Origin picks from 5 damage types (engine defaulted to fire, reader picks acid)
const KNOWN_NON_FULL = new Set([
  'Adult Bronze Dragon',
  'Behir',
  'Bulette',
  'Chain Devil',
  'Cloaker',
  'Cloud Giant',
  'Dust Mephit',
  'Gelatinous Cube',
  'Ghost',
  'Giant Ape',
  'Gladiator',
  'Half-Dragon',
  'Incubus',
  'Kraken',
  'Lamia',
  'Pirate Captain',
  'Pit Fiend',
  'Purple Worm',
  'Remorhaz',
  'Sea Hag',
  'Shambling Mound',
  'Sphinx of Lore',
  'Sphinx of Valor',
  'Sprite',
  'Stone Golem',
  'Succubus',
  'Tarrasque',
  'Unicorn',
  'Water Elemental',
]);

test('all 330 rebuilt SRD stat blocks pass schema and sim check, and at least 301 match fully', () => {
  assert.equal(srdMonsters.length, 330);
  let fullMatches = 0;
  const unexpectedDiffs = [];

  for (const want of srdMonsters) {
    const res = readStatBlock(rebuildStatBlock(want), catalog);
    assert.equal(res.ok, true, `${want.name}: reader returned ok=false (${res.doubtful.join('; ')})`);
    const parsed = schema.safeParse(res.monster);
    assert.equal(parsed.success, true, `${want.name}: schema failed (${JSON.stringify(parsed.error?.issues)})`);
    const checkProblems = checkCreature(parsed.data, (id) => id in catalog.spells);
    assert.deepEqual(checkProblems, [], `${want.name}: checkCreature failed`);

    const diffs = compareMonsters(parsed.data, want);
    if (diffs.length === 0) {
      fullMatches++;
    } else if (!KNOWN_NON_FULL.has(want.name)) {
      unexpectedDiffs.push(`${want.name}: ${diffs.join(' | ')}`);
    }
  }

  assert.deepEqual(unexpectedDiffs, []);
  assert.ok(fullMatches >= 301, `Expected at least 301/330 full matches, got ${fullMatches}`);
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
