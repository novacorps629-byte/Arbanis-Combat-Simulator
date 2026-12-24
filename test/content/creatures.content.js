// Compares the 13 stage 1 creatures with the SRD PDF. srd-stage-1-creatures.txt holds the
// PDF's own text. Each creature's data is written out again in the PDF's layout, and the two
// texts have to be the same, so no number or word can be left out of the comparison.
//
// Needs the engine: npm run engine:install, npm run engine:build, npm run test:content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadContent } from '../../src/run/content.js';

const { catalog, problems } = await loadContent();

const printed = new Map();
const pdfText = readFileSync(new URL('./srd-stage-1-creatures.txt', import.meta.url), 'utf8');
for (const block of pdfText.split(/^== /m).slice(1)) {
  const [heading, ...lines] = block.trim().split('\n');
  printed.set(heading.split(', page ')[0], lines.join('\n'));
}

/** Words only: typographic marks made plain, and words split across two lines joined again. */
const plain = (text) =>
  text
    .replace(/[\u2019\u2018]/g, "'")
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/([a-z])-\n([a-z])/g, '$1$2')
    .replace(/[_*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const signed = (n) => (n < 0 ? `-${-n}` : `+${n}`);
const capital = (word) => word[0].toUpperCase() + word.slice(1);
const modifier = (score) => Math.floor((score - 10) / 2);

/** The numbers the engine fights with, written as the SRD writes an attack. */
function attackText({ kind, bonus, reach, range, damage }) {
  const parts = damage.map(({ average, dice, bonus: added, type, when }, i) => {
    const working = dice ? ` (${dice}${added ? ` ${added < 0 ? '-' : '+'} ${Math.abs(added)}` : ''})` : '';
    const joined = i === 0 ? '' : when ? ', plus ' : ' plus ';
    return `${joined}${average}${working} ${capital(type)} damage${when === 'advantage' ? ' if the attack roll had Advantage.' : ''}`;
  });
  const where = kind === 'melee' ? `reach ${reach} ft.` : `range ${range} ft.`;
  return `${capital(kind)} Attack Roll: ${signed(bonus)}, ${where} Hit: ${parts.join('')}`;
}

/** A creature's data in the layout of the SRD. */
function statBlock(m) {
  const ability = (key) => {
    const score = m.abilities[key];
    return `${capital(key)} ${score} ${signed(modifier(score))} ${signed(m.saving_throws[key])}`;
  };
  const names = (list) => list.map(capital).join(', ');
  const dice = m.hit_dice.replace(/([+-])/, ' $1 ');
  const speeds = Object.entries(m.speed).map(([way, feet]) => `${way === 'walk' ? '' : `${capital(way)} `}${feet} ft.`);
  const immunities = [names(m.immunities), names(m.condition_immunities)].filter(Boolean).join('; ');
  const lines = [
    `${m.size} ${m.creature_type}, ${m.alignment}`,
    `AC ${m.armor_class} Initiative ${signed(m.initiative)} (${10 + m.initiative})`,
    `HP ${m.hit_points} (${dice})`,
    `Speed ${speeds.join(', ')}`,
    'MOD SAVE MOD SAVE MOD SAVE',
    `${ability('str')} ${ability('dex')} ${ability('con')}`,
    `${ability('int')} ${ability('wis')} ${ability('cha')}`,
  ];
  const skills = Object.entries(m.skills).map(([skill, bonus]) => `${capital(skill)} ${signed(bonus)}`);
  if (skills.length) lines.push(`Skills ${skills.join(', ')}`);
  if (m.vulnerabilities.length) lines.push(`Vulnerabilities ${names(m.vulnerabilities)}`);
  if (m.resistances.length) lines.push(`Resistances ${names(m.resistances)}`);
  if (immunities) lines.push(`Immunities ${immunities}`);
  if (m.gear) lines.push(`Gear ${m.gear}`);
  lines.push(`Senses ${m.senses}`, `Languages ${m.languages}`);
  lines.push(`CR ${m.cr} (XP ${m.xp.toLocaleString('en-US')}; PB ${signed(m.proficiency_bonus)})`);
  const lists = { Traits: m.traits, Actions: m.actions, 'Bonus Actions': m.bonus_actions, Reactions: m.reactions };
  for (const [title, entries] of Object.entries(lists)) {
    if (entries.length) lines.push(title);
    for (const { name, text } of entries) lines.push(`${name}. ${text}`);
  }
  return lines.join('\n');
}

const id = (name) => name.toLowerCase().replaceAll(' ', '-');

test('the content has no problems', () => assert.deepEqual(problems, []));

test('there are 13 stage 1 creatures to compare', () => assert.equal(printed.size, 13));

for (const [name, block] of printed) {
  test(`${name} is the same as in the SRD PDF`, () => {
    const creature = catalog.monsters[id(name)];
    assert.equal(plain(statBlock(creature)), plain(block));

    // The text is what people read. These are the numbers the engine uses, so they are compared too.
    const entries = [...creature.traits, ...creature.actions, ...creature.bonus_actions, ...creature.reactions];
    for (const { name: action, text, attack } of entries) {
      const isAttack = text.includes('Attack Roll:_');
      assert.equal(attack !== null, isAttack, `${action} is ready to use in a fight`);
      if (isAttack) assert.ok(plain(block).includes(`${action}. ${attackText(attack)}`), `${action}: ${attackText(attack)}`);
    }
    const attacks = /Multiattack\. The \w+ makes (\w+)/.exec(plain(block));
    assert.equal(creature.multiattack, attacks ? { two: 2 }[attacks[1]] : null);
    assert.ok(plain(block).includes(`Passive Perception ${creature.passive_perception} `));
  });
}

test("the Cultist Fanatic's spells, save DC and uses are the SRD's", () => {
  const { actions, bonus_actions: bonusActions } = catalog.monsters['cultist-fanatic'];
  const { ability, save_dc: dc, attack_bonus: bonus, spells } = actions.find(({ casts }) => casts).casts;
  assert.deepEqual([ability, dc, bonus], ['wis', 12, 4]);
  assert.deepEqual(
    spells.map(({ spell, per_day: uses }) => [spell, uses]),
    [['light', null], ['thaumaturgy', null], ['command', 2], ['hold-person', 1]],
  );
  assert.deepEqual(
    bonusActions.map(({ name, per_day: uses, casts }) => [name, uses, casts.ability, casts.save_dc, casts.attack_bonus, casts.spells.map(({ spell }) => spell)]),
    [['Spiritual Weapon (2/Day)', 2, 'wis', 12, 4, ['spiritual-weapon']]],
  );
});

test('the traits that change a roll are switched on', () => {
  const trait = (creature) => catalog.monsters[creature].traits[0];
  assert.equal(trait('tough').pack_tactics, true);
  assert.equal(trait('berserker').attack_advantage, 'bloodied');
  assert.equal(trait('berserker').save_advantage, 'bloodied');
  assert.deepEqual(trait('zombie').fortitude, { dc: 5, stopped_by: ['radiant'] });
});

test('the Bandit Captain with a hand crossbow has the numbers of the one with a pistol', () => {
  const same = ({ id: _, source, description, group, ...rest }) =>
    JSON.parse(JSON.stringify(rest).replaceAll('Hand Crossbow', 'Pistol'));
  assert.deepEqual(same(catalog.monsters['bandit-captain-hand-crossbow']), same(catalog.monsters['bandit-captain']));
});
