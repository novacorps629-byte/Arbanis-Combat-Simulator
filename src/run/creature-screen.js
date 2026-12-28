// The paste screen's side of the work (web/creature.html): the text of a stat block is read with
// import-monster.js, as on the command line, and told in a way that can be checked against the text:
// the numbers, and for every ability what the simulator does with it and what it leaves out. The page
// sends the text along each time, so nothing is remembered in between.

import * as engine from '../../engine/dist/index.js';
import { isChoice, tooSlow } from '../rules/stat-block.js';
import { beastsFor, madeFrom, marks } from '../rules/templates.js';
import { NOT_ON_WINDOWS } from './builder.js';
import { problemsIn } from './fight.js';
import { importMonsterText } from './import-monster.js';
import { listing } from './names.js';
import { withCharacters } from './quick.js';
import { unfinishedIn } from './unfinished.js';

/** A long stat block has about 8,000 signs. */
const LONGEST_TEXT = 60_000;
const LONGEST_NAME = 80;
const SECTIONS = { traits: 'Traits', actions: 'Actions', bonus_actions: 'Bonus Actions', reactions: 'Reactions', legendary_actions: 'Legendary Actions' };
const ABILITIES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };

const refuse = (words) => { throw new Error(words); };
const capital = (words) => words[0].toUpperCase() + words.slice(1);
const signed = (n) => (n < 0 ? `−${-n}` : `+${n}`);
const plain = (id) => id.replace(/[-_]/g, ' ');

// --- what an ability does, in words ----------------------------------------------------------------

const WHEN = { charge: 'after a charge', advantage: 'with Advantage' };
const damageOf = (damage) => damage.map(({ dice, bonus, average, type, when }) => `${dice ? `${dice}${bonus ? ` ${bonus < 0 ? '−' : '+'} ${Math.abs(bonus)}` : ''}` : average} ${capital(type)}${when ? ` (${WHEN[when] ?? plain(when)})` : ''}`).join(' plus ');
const UNTIL = {
  minute: 'for 1 minute', ten_minutes: 'for 10 minutes', hour: 'for 1 hour', day: 'for 24 hours', end_of_turn: 'until the end of the turn', end_of_its: 'until the end of its next turn', start_of_its: 'until the start of its next turn',
  end_of_mine: "until the end of the creature's next turn", start_of_mine: "until the start of the creature's next turn",
};

/** One thing that happens to a target: "Grappled (escape DC 14), if it is Large or smaller". */
function effectOf({ conditions = [], push, pull, lifts, save, until, repeats, second, escape_dc: escape, max_size: most, charge, ...more }) {
  const what = [
    ...conditions.map((x) => capital(plain(x))),
    push && `pushed ${push} feet`,
    pull && `pulled ${pull} feet`,
    lifts && `floats ${lifts} feet up`,
    second?.conditions && `then ${second.conditions.map((x) => capital(plain(x))).join(' and ')}`,
  ].filter(Boolean);
  const how = [
    until && (UNTIL[until] ?? `until ${plain(until)}`),
    escape && `escape DC ${escape}`,
    repeats && 'saves again each turn',
    more.ends_on?.includes('damage') && 'ends when it takes damage',
  ].filter(Boolean);
  const only = [
    save && `after a failed ${ABILITIES[save.ability]} save, DC ${save.dc}`,
    most && `if it is ${capital(most)} or smaller`,
    charge && `after moving ${charge} feet toward it`,
  ].filter(Boolean);
  return `${listing(what)}${how.length ? ` (${how.join(', ')})` : ''}${only.length ? `, ${only.join(', ')}` : ''}`;
}

const areaOf = ({ shape, size, width }) => (shape === 'emanation' ? `everyone within ${size} feet` : shape === 'line' ? `a Line ${size} feet long and ${width} feet wide` : `a ${size}-foot ${shape === 'sphere' ? 'radius Sphere' : capital(shape)}`);
const REACHES = { melee: 'Melee', ranged: 'Ranged', melee_or_ranged: 'Melee or ranged' };

/** What the simulator does with an ability, as short sentences. Empty when its data says nothing to show. */
function doesOf({ attack, save, casts, aura, attacks, parry, redirect, regeneration, deed, uses, regains, charged, flowers, startles, trigger }, spells, legendary = false) {
  const does = [];
  if (charged) does.push(`${charged.dice} more ${capital(charged.type)} damage on its first hit of each turn.`);
  if (legendary && deed?.do === 'move') does.push(`Moves up to ${deed.share === 1 ? '' : 'half '}its ${deed.flies ? 'Fly ' : ''}Speed${deed.safe ? ' without provoking Opportunity Attacks' : ''}.`);
  if (legendary && deed?.do === 'teleport') does.push(`Teleports up to ${deed.feet} feet.`);
  if (attack) {
    does.push(`${REACHES[attack.kind]} attack, ${signed(attack.bonus)} to hit${attack.reach ? `, reach ${attack.reach} feet` : ''}${attack.range ? `, range ${attack.range} feet` : ''}.`);
    if (attack.damage.length) does.push(`Hit: ${damageOf(attack.damage)} damage.`);
    for (const effect of attack.on_hit ?? []) does.push(`Then: ${effectOf(effect)}.`);
  }
  if (save) {
    does.push(`${ABILITIES[save.ability]} save, DC ${save.dc}, for ${flowers ? 'the nearest enemy' : startles ? 'whoever hits it in melee' : save.area ? areaOf(save.area) : 'one creature'}${flowers ? ` within ${save.area.size} feet` : save.range ? `${save.area ? ',' : ''} within ${save.range} feet` : ''}${{ turn_start: ', as their turn starts', own_turn_end: ', at the end of its turn' }[trigger] ?? ''}.`);
    if (flowers) does.push(`${save.damage[0].dice} ${listing(flowers.map(capital), 'or')} damage, at random.`);
    else if (save.damage.length) does.push(`${damageOf(save.damage)} damage${save.on_success === 'half' ? ', half on a success' : ''}.`);
    for (const effect of save.effects ?? []) does.push(`On a failure: ${effectOf(effect)}.`);
  }
  if (aura) does.push(`${damageOf(aura.damage)} damage to everyone within ${aura.size} feet, on each of its turns.`);
  if (casts) {
    does.push(`Casts ${listing(casts.spells.map(({ spell, per_day: times, level }) => `${spells[spell]?.name ?? plain(spell)}${times || level ? ` (${[level && `level ${level}`, times && `${times} a day`].filter(Boolean).join(', ')})` : ''}`))}${casts.save_dc ? `, save DC ${casts.save_dc}` : ''}${casts.attack_bonus ? `, ${signed(casts.attack_bonus)} to hit` : ''}.`);
  }
  if (attacks?.length) does.push(legendary ? `Makes one ${listing(attacks, 'or')} attack.` : `${attacks.length} attacks.`);
  if (legendary && uses) does.push(`Uses ${uses}${regains ? `, and regains ${regains} Hit Points` : ''}.`);
  if (parry) does.push(`Adds ${parry} to its AC against one hit.`);
  if (redirect) does.push('Makes an ally take the hit.');
  if (regeneration) does.push(`Regains ${regeneration.amount} Hit Points each turn${regeneration.stopped_by.length ? `, but not after ${listing(regeneration.stopped_by.map(capital), 'or')} damage` : ''}.`);
  return does;
}

// --- reading -----------------------------------------------------------------------------------------

/** "The goblin takes the Disengage or Hide action.", which movement.js reads. */
const QUICK_ACTION = /^The [\w -]+ takes the [\w, ]+ action\.$/i;
const PART = ' (in part)';

/** "3 (4 in its lair)" */
const inLair = ({ uses, in_lair: more }) => `${uses}${more ? ` (${more} in its lair)` : ''}`;

/** Each ability with what works of it: 'all', 'part', 'none', 'outside' of fights only, or null when it matters little in a fight. */
function abilitiesOf(monster, unfinished, spells) {
  return Object.entries(SECTIONS).flatMap(([section, title]) => {
    const entries = monster[section] ?? [];
    if (!entries.length) return [];
    return [{
      title,
      entries: entries.map((entry, i) => {
        const own = unfinished.filter((x) => x.section === section && (x.name === entry.name || x.name === entry.name + PART || x.name.startsWith(`${entry.name}: `)));
        const does = doesOf(entry, spells, section === 'legendary_actions');
        if (/^Multiattack\b/i.test(entry.name) && monster.multiattack && !own.length) does.push(`${monster.multiattack} attacks a turn.`);
        if (/^Legendary Resistance\b/i.test(entry.name) && monster.legendary_resistance) does.push(`Turns a failed save into a success, ${inLair(monster.legendary_resistance)} a day.`);
        if (entry.name === 'Evasion') does.push('No damage after a successful Dexterity save for half, and half after a failed one.');
        if (isChoice(entry, entries[i + 1])) does.push('Chooses one of those below.');
        if (section !== 'legendary_actions' && !own.length && QUICK_ACTION.test(entry.text)) does.push('Takes that action.');
        const { name, text, recharge, per_day: perDay } = entry;
        const hasData = does.length || Object.keys(entry).some((key) => !['name', 'text', 'recharge', 'per_day'].includes(key));
        const isLost = own.some((x) => x.name === entry.name);
        const slow = !own.length && !entry.save && tooSlow(entry);
        if (slow) does.push(`It takes ${slow}, which is longer than a fight leaves time for, so it is left out on purpose.`);
        return {
          name, text, does: isLost ? [] : does,
          often: [recharge && `Recharge ${recharge}`, perDay && !/\/Day/.test(name) && `${perDay} a day`].filter(Boolean).join(', '),
          works: slow ? 'outside' : isLost ? 'none' : own.length ? 'part' : hasData ? 'all' : null,
          left: own.filter((x) => !isLost && x.reason).map(({ name: said, reason }) => (said.startsWith(`${entry.name}: `) ? `${said.slice(entry.name.length + 2)}. ${reason}` : reason.replace(/^This part doesn't work: /, ''))),
        };
      }),
    }];
  });
}

/** Every number of the stat block, in the order it is printed. */
function numbersOf(m) {
  const list = (items) => items?.map((x) => capital(plain(x))).join(', ');
  return [
    ['Armor Class', m.armor_class],
    ['Hit Points', `${m.hit_points} (${m.hit_dice})`],
    ['Initiative', signed(m.initiative)],
    ['Speed', [...Object.entries(m.speed).map(([way, feet]) => `${way === 'walk' ? '' : `${capital(way)} `}${feet} feet`), m.hover && 'hovers', m.speed_note].filter(Boolean).join(', ')],
    ['Skills', Object.entries(m.skills ?? {}).map(([skill, bonus]) => `${capital(plain(skill))} ${signed(bonus)}`).join(', ')],
    ['Vulnerabilities', list(m.vulnerabilities)],
    ['Resistances', list(m.resistances)],
    ['Immunities', [list(m.immunities), list(m.condition_immunities)].filter(Boolean).join('; ')],
    ['Also about defenses', m.defenses_note],
    ['Gear', m.gear],
    ['Senses', m.senses],
    ['Languages', m.languages],
    ['Challenge', `${m.cr} (${m.xp.toLocaleString('en-US')} XP)${m.counts_as ? `, but count it as ${m.counts_as.cr} (${m.counts_as.xp.toLocaleString('en-US')} XP) until ${m.counts_as.until}` : ''}`],
    ['Proficiency Bonus', signed(m.proficiency_bonus)],
    ['Legendary Resistance', m.legendary_resistance && `${inLair(m.legendary_resistance)} a day`],
    ['Legendary Actions', m.legendary_uses && `${inLair(m.legendary_uses)} a round`],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '').map(([name, value]) => ({ name, value: String(value) }));
}

const tidy = (words) => String(words ?? '').trim().replace(/\s+/g, ' ');

/** What a creature can't do without, with an example, and how a line of a stat block says it. */
const MISSING = {
  name: { name: 'Name', example: 'Marsh Hound', line: (x) => x },
  type: { name: 'Size, type and alignment', example: 'Large Beast, Unaligned', line: (x) => x },
  armor_class: { name: 'Armor Class', example: '14', line: (x) => `AC ${x}` },
  hit_points: { name: 'Hit Points', example: '65 (10d8 + 20)', line: (x) => `HP ${x}` },
  speed: { name: 'Speed', example: '30 ft., Fly 60 ft.', line: (x) => `Speed ${/^\d+$/.test(x) ? `${x} ft.` : x}` },
  ...Object.fromEntries(Object.entries(ABILITIES).map(([id, name]) => [id, { name, example: '10', line: (x) => `${capital(id)} ${x}` }])),
  cr: { name: 'Challenge Rating', example: '3', line: (x) => `CR ${x}` },
};
const SIZE_LINE = /^[\s>#*_-]*(?:Tiny|Small|Medium|Large|Huge|Gargantuan)\b/i;

/**
 * Puts what is missing into the text, as lines of its own under the creature's name and type, so that
 * the text still says everything.
 * @param {{ text: string, fill: Record<string, string> }} sent by the ids that `missing` has
 * @returns {{ text: string }}
 */
export function fillIn({ text, fill }) {
  const given = Object.keys(MISSING).map((id) => [id, tidy(Object(fill)[id])]).filter(([, value]) => value);
  if (typeof text !== 'string' || !given.length) refuse('Fill in at least one of them.');
  for (const [id, value] of given) if (['armor_class', 'hit_points'].includes(id) && !/^\+?0*[1-9]/.test(value)) refuse(`${MISSING[id].name} has to start with a whole number, 1 or more, such as ${MISSING[id].example}.`);
  const line = (id) => given.filter(([key]) => key === id).map(([, value]) => MISSING[id].line(value));
  const lines = text.split(/\r?\n/);
  const isThere = (x) => x.trim() !== '';
  let at = lines.slice(0, 12).findIndex((x) => SIZE_LINE.test(x));
  if (at >= 0) lines.splice(at, 0, ...line('name'));
  else {
    // Without a type, the first line is the name.
    lines.splice(0, 0, ...line('name'));
    lines.splice(lines.findIndex(isThere) + 1, 0, ...line('type'));
  }
  at = Math.max(lines.slice(0, 13).findIndex((x) => SIZE_LINE.test(x)), lines.findIndex(isThere));
  lines.splice(at + 1, 0, ...given.filter(([id]) => id !== 'name' && id !== 'type').flatMap(([id]) => line(id)));
  return { text: lines.join('\n') };
}

/** A problem that sim check finds, without the names that the files use. */
const inWords = (problem) => problem
  .replace(/"(?:saving_throws|abilities), (\w+)"/, (said, id) => `The ${ABILITIES[id]} ${said.includes('saving') ? 'save' : 'score'}`)
  .replace(/^"([a-z_]+)"/, (_, id) => ({ cr: 'The Challenge Rating' })[id] ?? `The ${plain(id).replace(/\b[a-z]/g, (x) => x.toUpperCase())}`)
  .replace(/"hit_dice" /, '');

/** What stands in the way of saving under this name, in words for the screen. */
function clashOf({ conflict, monster }) {
  const { name, id } = monster;
  if (!/^[a-z0-9]/.test(id ?? '')) return 'The name needs at least one letter or digit.';
  if (NOT_ON_WINDOWS.test(id)) return `Windows can't save anything called "${name}". Take another name.`;
  if (name.length > LONGEST_NAME) return `That name is too long. ${LONGEST_NAME} signs is the most.`;
  return {
    srd: `The simulator already has the SRD's own ${name}, which stays as it is. Give yours another name.`,
    other: `A creature called "${name}" came with the simulator and stays as it is. Give yours another name.`,
    character: `There is a character called "${name}". Give the creature another name.`,
  }[conflict] ?? '';
}

const setupsWith = (id, { setups }) => [...setups.values()].filter(({ sides }) => sides.some(({ members }) => members.some(({ use }) => use === id)));

/** What the page offers under "Change a Beast": the two templates, the Beasts for each, and the ten marks. */
export const templatesFor = ({ catalog }) => ({
  templates: [{ id: 'changed', name: 'Changed Beast' }, { id: 'flower-marked', name: 'Flower-Marked Beast' }].map((x) => ({ ...x, beasts: beastsFor(x.id, catalog.monsters) })),
  marks,
});

async function read({ text, name, make }, content, root) {
  const how = { contentRoot: root, ...(tidy(name) ? { name: tidy(name) } : {}) };
  if (make) return importMonsterText('', content, { ...how, made: madeFrom(Object(make), content.catalog.monsters) });
  if (typeof text !== 'string' || !text.trim()) refuse('Paste the text of a stat block first.');
  if (text.length > LONGEST_TEXT) refuse('That is too long for one stat block. Paste one creature at a time.');
  return importMonsterText(text, content, how);
}

/**
 * Reads the text of a stat block. Nothing is saved.
 * @param {{ text?: string, make?: { template: string, beast: string, mark?: string }, name?: string }} sent `make`:
 *   a template to put on a Beast, instead of a text; `name` instead of the creature's own
 */
export async function readCreature(sent, content, root) {
  const found = await read(sent, content, root);
  const { monster, doubtful, unfinished } = found;
  if (!monster) {
    const gone = found.missing.map((id) => ({ id, ...MISSING[id] }));
    return {
      isRead: false, canSave: false, missing: gone, faults: [], doubtful,
    };
  }
  // An empty list of numbers is better than an error, when half of the text is still missing.
  const isWhole = found.faults.length === 0;
  const spells = isWhole ? spellsMissing(monster, content) : [];
  const clash = clashOf(found);
  const known = new Set(Object.keys(SECTIONS));
  return {
    isRead: isWhole,
    canSave: isWhole && !clash,
    name: monster.name,
    kind: isWhole ? `${monster.size} ${monster.creature_type}${monster.alignment ? `, ${monster.alignment}` : ''}` : '',
    numbers: isWhole ? numbersOf(monster) : [],
    abilities: Object.entries(ABILITIES).map(([id, title]) => ({ name: title, score: monster.abilities?.[id] ?? null, modifier: monster.abilities?.[id] === undefined ? '' : signed(engine.abilityModifier(monster.abilities[id])), save: monster.saving_throws?.[id] === undefined ? '' : signed(monster.saving_throws[id]) })),
    sections: isWhole ? abilitiesOf(monster, unfinished, content.catalog.spells) : [],
    // Such as Lair Actions, which aren't kept with the creature's other abilities.
    apart: unfinished.filter(({ section }) => !known.has(section)).map(({ name }) => name),
    notes: found.notes,
    spells, doubtful, clash,
    faults: found.faults.map(inWords),
    replaces: isWhole && !clash && found.conflict === 'pasted' ? { usedBy: setupsWith(monster.id, content).map(({ id, name }) => name ?? id) } : null,
  };
}

/** Spells that it has, but that don't work yet. */
function spellsMissing(monster, content) {
  const { missing } = unfinishedIn(
    { sides: [{ members: [{ use: monster.id }] }] },
    { ...content, characters: new Map(), catalog: { ...content.catalog, monsters: { [monster.id]: engine.TABLE_SCHEMAS.monsters.parse(monster) } } },
  );
  return missing.filter(({ what }) => what.startsWith('the spell ')).map(({ what }) => what.slice('the spell '.length));
}

/**
 * Saves a creature for any fight.
 * @param {{ text?: string, make?: object, name?: string, replace?: boolean }} sent `replace` writes over one that was pasted before
 * @returns {Promise<{ id: string, name: string }>}
 */
export async function saveCreature(sent, content, root) {
  const found = await read(sent, content, root);
  const { monster, faults, conflict } = found;
  if (!monster || faults.length) refuse(['This creature can\'t be saved yet.', ...found.missing.map((id) => `${MISSING[id].name} is missing.`), ...faults.map(inWords)].join('\n'));
  const clash = clashOf(found);
  if (clash) refuse(clash);
  const { id, name } = monster;
  if (conflict === 'pasted') {
    if (!sent.replace) refuse(`You saved a creature called "${name}" before. Say that it may be replaced, or take another name.`);
    // Another size, for one, can put it in a wall or on top of someone in a fight that is saved already.
    const changed = { ...content, catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, [id]: engine.TABLE_SCHEMAS.monsters.parse(monster) } } };
    for (const setup of setupsWith(id, content)) {
      const [problem] = problemsIn(setup, withCharacters(changed, [setup]), engine.parseBuild);
      if (problem) refuse(`The saved fight "${setup.name ?? setup.id}" wouldn't work any more: ${problem} Take another name, or change that fight first.`);
    }
  }
  const made = sent.make ? { made: madeFrom(Object(sent.make), content.catalog.monsters) } : {};
  await importMonsterText(sent.text ?? '', content, { contentRoot: root, save: true, replace: conflict === 'pasted', ...made, ...(tidy(sent.name) ? { name: tidy(sent.name) } : {}) });
  return { id, name };
}
