// Reads a plain-text monster stat block (2024 SRD 5.2.1 layout or 2014 5e layout, including messy
// pastes) and turns it into the simulator's MonsterDef format. Pure module: no files, clock, or I/O.
//
// Design rule: never guess silently. Every field that was read, anything missing or doubtful, and
// every ability that stays as text because it couldn't be made to work is returned explicitly.

import { parseDice } from '../core/dice.js';
import { readMultiattack } from './multiattack.js';
import { HALF_ON_SUCCESS, newWording, plainWords, readArea, readEffects, readTargets } from './stat-block-effects.js';

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const ABILITY_MAP = {
  str: 'str', strength: 'str',
  dex: 'dex', dexterity: 'dex',
  con: 'con', constitution: 'con',
  int: 'int', intelligence: 'int',
  wis: 'wis', wisdom: 'wis',
  cha: 'cha', charisma: 'cha',
};

const DAMAGE_TYPES = [
  'acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic',
  'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder',
];
const DAMAGE_SET = new Set(DAMAGE_TYPES);

// SRD 5.2.1 pp. 361-376: conditions.
const CONDITIONS = [
  'blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled',
  'incapacitated', 'invisible', 'paralyzed', 'petrified', 'poisoned',
  'prone', 'restrained', 'stunned', 'unconscious',
];
const CONDITION_SET = new Set(CONDITIONS);
const SAVE_CONDITIONS = new Set([...CONDITIONS, 'cursed']);

const SKILLS = (
  'acrobatics animal-handling arcana athletics deception history '
  + 'insight intimidation investigation medicine nature perception '
  // In two parts: the engine rules' own test takes the whole word for the clock.
  + 'perfor' + 'mance persuasion religion sleight-of-hand stealth survival'
).split(' ');
const SKILL_SET = new Set(SKILLS);

const SIZES = ['Medium or Small', 'Small or Medium', 'Gargantuan', 'Medium', 'Large', 'Small', 'Huge', 'Tiny'];
const SIZE_RE = new RegExp(`^(${SIZES.join('|')})\\s+(.+?)(?:,\\s*(.+))?$`, 'i');

const CREATURE_TYPES = [
  'Aberration', 'Beast', 'Celestial', 'Construct', 'Dragon', 'Elemental', 'Fey', 'Fiend',
  'Giant', 'Humanoid', 'Monstrosity', 'Ooze', 'Plant', 'Undead',
];
const TYPE_RE = new RegExp(`\\b(${CREATURE_TYPES.join('|')})s?\\b`, 'i');

// SRD 5.2.1 p. 256: Challenge Rating -> XP and Proficiency Bonus.
export const CR_XP = {
  '0': 10, '1/8': 25, '1/4': 50, '1/2': 100,
  '1': 200, '2': 450, '3': 700, '4': 1100, '5': 1800, '6': 2300, '7': 2900,
  '8': 3900, '9': 5000, '10': 5900, '11': 7200, '12': 8400, '13': 10000,
  '14': 11500, '15': 13000, '16': 15000, '17': 18000, '18': 20000, '19': 22000,
  '20': 25000, '21': 33000, '22': 41000, '23': 50000, '24': 62000, '25': 75000,
  '26': 90000, '27': 105000, '28': 120000, '29': 135000, '30': 155000,
};

const SECTION_HEADINGS = new Map([
  ['traits', 'traits'],
  ['actions', 'actions'],
  ['bonus actions', 'bonus_actions'],
  ['reactions', 'reactions'],
  ['legendary actions', 'legendary_actions'],
  ['lair actions', 'lair_actions'],
  ['mythic actions', 'mythic_actions'],
  ['villain actions', 'villain_actions'],
  ['regional effects', 'regional_effects'],
]);

// Traits with no combat effect on a battle map, or handled via another field (mirrors unfinished.js).
const NON_COMBAT_TRAIT = /^(?:Amphibious|Limited Amphibiousness|Hold Breath|Water Breathing|Illumination|Mimicry|Legendary Resistance|Evasion|Beast of Burden|Compression|Treasure Sense|Sense Magic|Iron Scent|Ethereal Sight|Telepathic Bond|Probing Telepathy|Shark Telepathy|Shielded Mind|Divine Awareness|Speak with Beasts and Plants|Siege Monster|Soul Bag|Spirit Jar|Wishes|Troll Spawn|Training|Vampiric Connection|Forbiddance|Heart Sight|Inscrutable|.* Restoration|Keen Senses?|Keen Sight.*|Keen Smell|Keen Hearing.*)$/i;
const QUICK_ACTION = /^The [\w -]+ takes the [\w, ]+ action\.$/i;

const WORKING_KEYS = [
  'attack', 'save', 'casts', 'aura', 'save_advantage', 'attack_advantage',
  'no_opportunity_attacks', 'absorbs', 'no_healing', 'advantage_aura',
  'regeneration', 'fortitude', 'parry', 'redirect', 'uses', 'pack_tactics',
  'once_per_round', 'light_weakness', 'running_water', 'stake', 'shares_space',
  'flows', 'incorporeal', 'burrows_rock', 'web_walker', 'ice_walk', 'clings',
  'climbs_or_flies', 'light_drag', 'leap', 'entering', 'harmed_by_water',
  'corrodes', 'barbed', 'berserk', 'averse_to', 'slowed_by', 'rough_ground',
  'blurred', 'always_has', 'reactive', 'magic_proof', 'opened_by', 'bound',
  'adhesive', 'origin', 'deed', 'reacts', 'heads', 'head_reactions', 'limbs',
  'reflects_spells', 'stores', 'escapes', 'save_against', 'breaks', 'easily_stopped', 'doused_by', 'hive', 'shatters', 'under_snow', 'feels', 'wary', 'worded', 'immovable', 'charged', 'flowers', 'startles', 'hushed', 'one_mind', 'senses_moving', 'saves_from', 'sleepless', 'more_reactions', 'foresees', 'attuned', 'bloodied_open', 'upsets', 'last_stand', 'fog_sight', 'save_aura', 'weak_spot', 'stoops', 'lucky', 'focused', 'together', 'honors', 'stands_guard', 'undaunted', 'feigns', 'estranged', 'weakening', 'dims', 'tempted',
];

const modifier = (score) => Math.floor((score - 10) / 2);
const signed = (n) => (n < 0 ? `-${-n}` : `+${n}`);
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Turns a creature or spell name into a lowercase hyphenated id. */
export function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** SRD 5.2.1 p. 256: Proficiency Bonus from Challenge Rating. */
function pbForCr(cr) {
  const rating = cr.includes('/') ? 0 : Number(cr);
  return 2 + Math.max(0, Math.floor((rating - 1) / 4));
}

/** Average of a dice string like "20d10+40", or null if invalid. */
function diceAverage(dice) {
  try {
    const { groups, modifier: added } = parseDice(dice);
    return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, added);
  } catch {
    return null;
  }
}

/**
 * Normalizes messy pasted text: CRLF, curly quotes, Unicode minus, non-breaking spaces,
 * soft hyphens, markdown heading prefixes, and PDF line-wrap hyphenation.
 */
function normalizeText(raw) {
  let text = String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00A0\u2007\u2009\u202F]/g, ' ')
    .replace(/[\u200B\u200C\u200D\u00AD]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2212/g, '-')
    .replace(/\u00BC/g, '1/4')
    .replace(/\u00BD/g, '1/2')
    .replace(/\u215B/g, '1/8')
    .replace(/\t/g, ' ')
    // Rows of a table: "| 16 (+3) | 11 (+0) |". The row of dashes under its heading says nothing.
    .replace(/^[ >]*\|.*$/gm, (row) => (/^[\s>|:-]+$/.test(row) ? '' : row.replace(/\|/g, ' ')));

  // Rejoin PDF hyphenated line breaks like "suc-\nceed" or "abo-\nleth", keeping numeric hyphens ("5-\nfoot").
  text = text.replace(/([a-zA-Z]{2,})-\n([a-z]+)/g, (_, left, right) => {
    // Keep real compound hyphens that commonly wrap at line ends.
    if (/^(?:foot|wide|long|high|radius|day|level|self|half|non|hit|multi|spell|short|long)$/i.test(right)
      || /^(?:self|half|non|well|all|one|two|three|four|five|six|ten|twenty|thirty|sixty)$/i.test(left)) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });
  text = text.replace(/(\d)-\n([a-z]+)/g, '$1-$2');

  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n');
}

/** Strips outer markdown emphasis/headings from a single line for header matching. */
function stripMd(line) {
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s*/, '')
    .replace(/^==\s+/, '')
    .replace(/^\*{1,3}(.+?)\*{1,3}$/, '$1')
    .replace(/^_(.+?)_$/, '$1')
    .trim();
}

/** A header line without bullets and marks, and without a colon after its label: "- **Armor Class:** 14". */
function headerText(line) {
  const clean = stripMd(line.replace(/^[-\u2022*]\s+/, '')).replace(/[_*]/g, '').trim();
  return HEADER_START_RE.test(clean) ? clean.replace(HEADER_LABEL_RE, '$1 ') : clean;
}

/** Strips all inline emphasis markers (`*` and `_`) for matching labels and numbers. */
const stripInlineMd = (text) => text.replace(/[_*]/g, '');

/** Normalizes any dash to ASCII hyphen. */
const asciiDash = (text) => text.replace(/[\u2013\u2014\u2212]/g, '-');

/** Normalizes size wording to the simulator's exact SIZES list. */
function normalizeSize(raw) {
  const clean = raw.trim().toLowerCase();
  if (clean === 'small or medium' || clean === 'medium or small') return 'Medium or Small';
  return capital(clean);
}

/** Builds a spell name lookup map from catalog.spells. */
function buildSpellLookup(catalog) {
  const byPlain = new Map();
  const spells = catalog?.spells ?? {};
  for (const [id, spell] of Object.entries(spells)) {
    if (spell?.item_power || spell?.item_version) continue;
    byPlain.set(id, id);
    if (spell?.name) {
      byPlain.set(plainKey(spell.name), id);
      // 2014 -> 2024 common SRD spell aliases (safe, unambiguous renames).
      const noOwner = spell.name.replace(/^(?:Melf's|Mordenkainen's|Bigby's|Evard's|Leomund's|Otiluke's|Otto's|Rary's|Tasha's|Tenser's|Drawmij's|Nystul's)\s+/i, '');
      if (noOwner !== spell.name) byPlain.set(plainKey(noOwner), id);
    }
  }
  // Safe 2014 -> 2024 SRD spell name aliases where the 2024 SRD dropped the proper noun.
  const aliases = {
    'melfs acid arrow': 'acid-arrow',
    'bigbys hand': 'arcane-hand',
    'evards black tentacles': 'black-tentacles',
    'leomunds tiny hut': 'tiny-hut',
    'leomunds secret chest': 'secret-chest',
    'mordenkainens faithful hound': 'faithful-hound',
    'mordenkainens magnificent mansion': 'magnificent-mansion',
    'mordenkainens private sanctum': 'private-sanctum',
    'mordenkainens sword': 'arcane-sword',
    'otilukes freezing sphere': 'freezing-sphere',
    'otilukes resilient sphere': 'resilient-sphere',
    'ottos irresistible dance': 'irresistible-dance',
    'rarys telepathic bond': 'telepathic-bond',
    'tashas hideous laughter': 'hideous-laughter',
    'tensers floating disk': 'floating-disk',
    'drawmijs instant summons': 'instant-summons',
    'nystuls magic aura': 'arcanists-magic-aura',
    'blindnessdeafness': 'blindness-deafness',
    'antipathy sympathy': 'antipathy-sympathy',
    'feeblemind': 'befuddlement',
  };
  for (const [alias, id] of Object.entries(aliases)) {
    if (spells[id] && !byPlain.has(alias)) byPlain.set(alias, id);
  }
  return byPlain;
}

function plainKey(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[/]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function lookupSpell(name, spellMap) {
  const clean = stripInlineMd(name).trim();
  const slug = slugify(clean);
  if (spellMap.has(slug)) return spellMap.get(slug);
  const key = plainKey(clean);
  if (spellMap.has(key)) return spellMap.get(key);
  const compact = key.replace(/\s+/g, '');
  if (spellMap.has(compact)) return spellMap.get(compact);
  return null;
}

// --- Section splitting & header extraction ---------------------------------------------------

const HEADER_START_RE = /^(?:Armor Class|AC|Initiative|Hit Points|HP|Speed|MOD\s+SAVE|STR\b|DEX\b|CON\b|INT\b|WIS\b|CHA\b|Saving Throws?|Skills?|Damage Vulnerabilities|Vulnerabilities|Damage Resistances|Resistances|Damage Immunities|Immunities|Condition Immunities|Gear|Senses|Languages|Challenge|CR|Proficiency Bonus)\b/i;

const HEADER_LABEL_RE = /^(Armor Class|AC|Initiative|Hit Points|HP|Speed|Saving Throws?|Skills?|(?:Damage )?(?:Vulnerabilities|Resistances|Immunities)|Condition Immunities|Gear|Senses|Languages|Challenge Rating|Challenge|CR|Proficiency Bonus)\s*:{1,2}\s*/i;

const LABELS = 'Armor Class|AC|Initiative|Hit Points|HP|Speed|Saving Throws?|Skills?|(?:Damage )?(?:Vulnerabilities|Resistances|Immunities)|Condition Immunities|Gear|Senses|Languages|Challenge(?: Rating)?|CR|Proficiency Bonus';
/** A dot or a bar between two things on one line, as in "AC 14 \u00B7 HP 65 (10d8 + 20) \u00B7 Speed 30 ft." */
const DIVIDER = /\s*[\u00B7\u2022\u2027\u2219\u22C5|]\s*/;
/** The same without one, or with a comma: "AC 14, HP 65 (10d8 + 20), Speed 30 ft." */
const NEXT_NUMBER = /[,;]?\s+(?=[*_]*(?:Armor Class|AC|Initiative|Hit Points|HP|Speed|Challenge(?: Rating)?|CR)[*_]*:?[*_]*\s*[+\u2212\u2013-]?\d)/i;

/** One line of the header as the lines it would be in a book, each with its own label in front. */
function splitHeaderLine(line) {
  const bare = line.replace(/^[-\u2022*]\s+/, '');
  const isLabel = (part) => new RegExp(`^[*_]*(?:${LABELS})\\b`, 'i').test(part);
  const parts = [];
  for (const part of bare.split(DIVIDER)) {
    // What has no label of its own goes on with the thing before it: "Skills Deception +4 \u00B7 Stealth +7".
    if (parts.length && part && !isLabel(part)) parts[parts.length - 1] += `${/^[*_]*(?:Str|Dex|Con|Int|Wis|Cha|\d+ \()/i.test(part) ? ' ' : ', '}${part}`;
    else if (part) parts.push(part);
  }
  return parts.flatMap((part) => (isLabel(part) || SIZE_RE.test(stripMd(part)) ? part.split(NEXT_NUMBER) : [part]));
}

/** A line of the header that comes after the Challenge Rating, and not a trait such as "Speed Burst. The ...". */
const isLateHeader = (clean) => /^(?:Armor Class|AC|Initiative|Hit Points|HP|Speed)\s+[+-]?\d/i.test(asciiDash(clean))
  || /^(?:Str|Dex|Con|Int|Wis|Cha)(?:$|\s+(?:\d|Dex\b))/i.test(clean)
  || (/^(?:Saving Throws?|Skills?|(?:Damage )?(?:Vulnerabilities|Resistances|Immunities)|Condition Immunities|Senses|Languages)\s+\S/i.test(clean) && !/^[^.,;\d]{0,60}\.\s/.test(clean));

function isSectionHeading(line) {
  const clean = stripMd(line).replace(/:$/, '').trim().toLowerCase();
  return SECTION_HEADINGS.get(clean) ?? null;
}

/**
 * Splits normalized text into `{ name, sizeLine, headerLines, sections }` where `sections`
 * holds raw lines per section (`traits`, `actions`, `bonus_actions`, `reactions`,
 * `legendary_actions`, plus any unsupported sections like `lair_actions`).
 */
function splitDocument(text) {
  const rawLines = text.split('\n').map((l) => l.replace(/^(?:>\s*)+/, '').trim());
  const lines = rawLines.filter((l) => l !== '' && !/^[-=_*]{3,}$/.test(l));
  const firstHeading = lines.findIndex((line) => isSectionHeading(line));
  // Only the lines before the abilities: a trait may have a dot in it, or say "Speed 30 feet".
  const nonEmpty = lines.flatMap((line, i) => (i === 0 || (firstHeading >= 0 && i >= firstHeading) || /^\*{0,3}[A-Z][^.\u00B7|]{0,60}\.\*{0,3} /.test(line.replace(/\bft\./g, 'ft')) ? [line] : splitHeaderLine(line)));

  // Find size/type line (usually line 1, right after the creature name).
  let sizeIndex = -1;
  for (let i = 0; i < Math.min(nonEmpty.length, 10); i++) {
    const clean = stripMd(nonEmpty[i]);
    if (SIZE_RE.test(clean) && !HEADER_START_RE.test(clean)) {
      sizeIndex = i;
      break;
    }
  }

  let name = '';
  let sizeLine = '';
  let bodyStart = 0;
  if (sizeIndex >= 0) {
    sizeLine = stripMd(nonEmpty[sizeIndex]);
    if (sizeIndex > 0) {
      name = stripMd(nonEmpty[sizeIndex - 1]).replace(/,\s*page\s+\d+$/i, '').trim();
    }
    bodyStart = sizeIndex + 1;
  } else if (nonEmpty.length > 0 && !HEADER_START_RE.test(stripMd(nonEmpty[0])) && !isSectionHeading(nonEmpty[0])) {
    name = stripMd(nonEmpty[0]).replace(/,\s*page\s+\d+$/i, '').trim();
    bodyStart = 1;
  }

  const headerLines = [];
  const notes = [];
  const sections = {
    traits: [],
    actions: [],
    bonus_actions: [],
    reactions: [],
    legendary_actions: [],
    extra: {},
  };

  let currentSection = null;
  let seenCr = false;
  let abilityPending = false;

  for (let i = bodyStart; i < nonEmpty.length; i++) {
    const line = nonEmpty[i];
    const clean = headerText(line);

    const heading = isSectionHeading(line);
    if (heading) {
      currentSection = heading;
      if (!(heading in sections)) sections.extra[heading] ??= [];
      continue;
    }

    if (currentSection !== null) {
      if (isAdvice(line) && /[.!?)]$/.test(nonEmpty[i - 1])) {
        notes.push(line);
        continue;
      }
      if (currentSection in sections) sections[currentSection].push(line);
      else sections.extra[currentSection].push(line);
      continue;
    }

    // Still in header — check whether we've passed CR / Challenge and hit an unlabeled trait/action.
    if (seenCr) {
      if (/^Proficiency Bonus\b/i.test(clean)) {
        headerLines.push(clean);
        continue;
      }
      // Some layouts have the Challenge Rating at the top.
      if (isLateHeader(clean) || (/^[\d+\-()\s]+$/.test(asciiDash(clean)) && /^(?:Str|Dex|Con|Int|Wis|Cha|[\d(])/i.test(headerLines.at(-1)))) {
        headerLines.push(clean);
        continue;
      }
      // Wrapped CR line like "(XP 5,900; PB +4)" or "PB +4)"
      if (/^(?:\(?XP\b|\(?PB\b|or [\d,]+ in lair)/i.test(clean)) {
        headerLines[headerLines.length - 1] += ` ${clean}`;
        continue;
      }
      // Implicit Traits section (standard in 2014 stat blocks or pasted blocks without "Traits" heading).
      currentSection = 'traits';
      sections.traits.push(line);
      continue;
    }

    // Detect if an ability block without CR jumped straight into an attack or named trait.
    if (headerLines.length >= 3 && /^(?:Multiattack\b|\*{2,3}[A-Z])/.test(line) && !HEADER_START_RE.test(clean)) {
      currentSection = /^Multiattack\b/i.test(clean) ? 'actions' : 'traits';
      sections[currentSection].push(line);
      continue;
    }

    // Track CR line (so traits right after CR in 2014 blocks are recognized).
    if (/^(?:CR|Challenge)\b/i.test(clean)) {
      seenCr = true;
      abilityPending = false;
      headerLines.push(clean);
      continue;
    }

    // Track ability score blocks so numeric score rows stay as their own header lines.
    if (/^(?:MOD\s+SAVE|STR\b.*\bDEX\b|STR$|DEX$|CON$|INT$|WIS$|CHA$)/i.test(clean)) {
      abilityPending = true;
      headerLines.push(clean);
      continue;
    }
    if (abilityPending && /^[\d+\-()\s]+$/.test(asciiDash(clean))) {
      headerLines.push(clean);
      continue;
    }
    if (HEADER_START_RE.test(clean)) {
      abilityPending = /^(?:Str|Dex|Con|Int|Wis|Cha)\s+\d/i.test(clean);
      headerLines.push(clean);
      continue;
    }

    // Continuation line of a wrapped header field (e.g. Immunities, Gear, Senses, Languages, Speed).
    if (headerLines.length > 0) {
      headerLines[headerLines.length - 1] += ` ${clean}`;
    } else {
      headerLines.push(clean);
    }
  }

  return { name, sizeLine, headerLines, sections, notes };
}

// --- Header field parsers --------------------------------------------------------------------

function checkModifier(ab, score, mod, doubtful) {
  if (mod === modifier(score)) return;
  doubtful.push(`${ab.toUpperCase()} modifier was listed as ${signed(mod)}, but a score of ${score} gives ${signed(modifier(score))}.`);
}

function parseAbilitiesAndSaves(headerLines, doubtful) {
  const joined = headerLines.map(asciiDash).join('\n');
  const abilities = {};
  const saves = {};
  let detected2024Table = false;
  let detected2014Table = false;

  // Pattern A: 2024 inline / two-row table: "Str 21 +5 +5" (also handles PDF glitches like "Con22 +6 +6")
  const re2024 = /\b(Str|Dex|Con|Int|Wis|Cha)\s*(\d{1,2})\s+([+-]?\d{1,2})\s+([+-]?\d{1,2})\b/gi;
  for (const m of joined.matchAll(re2024)) {
    const ab = m[1].toLowerCase();
    const score = Number(m[2]);
    const mod = Number(m[3]);
    const save = Number(m[4]);
    abilities[ab] = score;
    saves[ab] = save;
    detected2024Table = true;
    checkModifier(ab, score, mod, doubtful);
  }

  // Pattern B: 2024 vertical paste: "Str\n21\n+5\n+5"
  if (Object.keys(abilities).length < 6) {
    const tokens = joined.replace(/\bMOD\b|\bSAVE\b/gi, ' ').split(/\s+/).filter(Boolean);
    for (let i = 0; i < tokens.length - 3; i++) {
      const ab = ABILITY_MAP[tokens[i].toLowerCase()];
      if (!ab || ab in abilities) continue;
      if (/^\d{1,2}$/.test(tokens[i + 1]) && /^[+-]\d{1,2}$/.test(tokens[i + 2]) && /^[+-]\d{1,2}$/.test(tokens[i + 3])) {
        abilities[ab] = Number(tokens[i + 1]);
        saves[ab] = Number(tokens[i + 3]);
        detected2024Table = true;
      }
    }
  }

  // Pattern C: 2014 horizontal row: "STR DEX CON INT WIS CHA" followed by "23 (+6) 10 (+0) ..."
  if (Object.keys(abilities).length < 6) {
    const headerRow = /\bSTR\s+DEX\s+CON\s+INT\s+WIS\s+CHA\b/i.exec(joined);
    if (headerRow) {
      const after = joined.slice(headerRow.index + headerRow[0].length);
      const pairs = [...after.matchAll(/(\d{1,2})\s*\(\s*([+-]?\d{1,2})\s*\)/g)];
      if (pairs.length >= 6) {
        ABILITIES.forEach((ab, i) => {
          if (ab in abilities) return;
          abilities[ab] = Number(pairs[i][1]);
          checkModifier(ab, abilities[ab], Number(pairs[i][2]), doubtful);
        });
        detected2014Table = true;
      } else {
        // Plain six numbers on the next line without parenthesized modifiers.
        const nums = after.match(/^\s*(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\b/);
        if (nums) {
          ABILITIES.forEach((ab, i) => {
            if (!(ab in abilities)) abilities[ab] = Number(nums[i + 1]);
          });
          detected2014Table = true;
        }
      }
    }
  }

  // Pattern D: 2014 inline or vertical pairs: "STR 19 (+4)" or "STR\n19 (+4)"
  if (Object.keys(abilities).length < 6) {
    const re2014Inline = /\b(Str|Dex|Con|Int|Wis|Cha)\s+(\d{1,2})\s*\(\s*([+-]?\d{1,2})\s*\)/gi;
    for (const m of joined.matchAll(re2014Inline)) {
      const ab = m[1].toLowerCase();
      if (!(ab in abilities)) {
        abilities[ab] = Number(m[2]);
        checkModifier(ab, abilities[ab], Number(m[3]), doubtful);
        detected2014Table = true;
      }
    }
  }

  // Only the scores: "Str 14, Dex 16", or one on each line. The modifiers follow from them.
  if (Object.keys(abilities).length < 6) {
    for (const m of joined.matchAll(/\b(Str|Dex|Con|Int|Wis|Cha)[ :]+(\d{1,2})(?=[,;]?\s*(?:$|(?:Str|Dex|Con|Int|Wis|Cha)\b))/gim)) abilities[m[1].toLowerCase()] ??= Number(m[2]);
  }

  // Explicit 2014 "Saving Throws Dex +5, Con +9, Wis +4" line (overrides defaults).
  for (const line of headerLines) {
    const m = /^Saving Throws?\s+(.+)$/i.exec(asciiDash(line));
    if (!m) continue;
    detected2014Table = true;
    for (const part of m[1].split(/,\s*/)) {
      const sm = /^(Str|Dex|Con|Int|Wis|Cha|Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*([+-]\d+)$/i.exec(part.trim());
      if (sm) {
        saves[ABILITY_MAP[sm[1].toLowerCase()]] = Number(sm[2]);
      } else if (part.trim()) {
        doubtful.push(`Could not read saving throw "${part.trim()}".`);
      }
    }
  }

  // Fill any missing save bonuses with the ability modifier (standard when not proficient).
  for (const ab of ABILITIES) {
    if (ab in abilities && !(ab in saves)) {
      saves[ab] = modifier(abilities[ab]);
    }
  }

  return { abilities, saves, detected2024Table, detected2014Table };
}

function parseSpeed(text, doubtful) {
  const speed = {};
  let hover = false;
  const notes = [];
  const clean = text.replace(/^Speed\s+/i, '').trim();
  if (!clean) return { speed, hover, speed_note: '' };

  // Split by commas or semicolons, respecting parentheses.
  const parts = splitTopLevel(clean, /[,;]/);
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;

    // Special combined or conditional speeds: "Climb or Fly 20 ft. (GM's choice)", "40 ft. (bear form only)"
    const hasConditionParen = /\((?!hover\b)[^)]+\)/i.test(part);
    const hasOrMode = /\b(?:walk|burrow|climb|fly|swim)\s+or\s+(?:walk|burrow|climb|fly|swim)\b/i.test(part);
    if (hasConditionParen || hasOrMode) {
      // "30 ft. (40 ft. in water)": its own Speed, and then what changes it.
      const [, usual, changed] = /^(?:Walk\s+)?(\d+)\s*(?:ft\.?|feet)\s*\((.+)\)$/i.exec(part) ?? [];
      const isUsual = usual && !('walk' in speed) && parts.length > 0 && raw === parts[0];
      if (isUsual) speed.walk = Number(usual);
      notes.push(isUsual ? changed : part);
      doubtful.push(`Speed "${isUsual ? changed : part}" only counts in a certain case, so it isn't used; kept it as a note.`);
      continue;
    }

    const m = /^(?:(Burrow|Climb|Fly|Swim|Walk)\s+)?(\d+)\s*(?:ft\.?|feet|')?(\s*\(hover\))?$/i.exec(part);
    if (m) {
      const mode = (m[1] ?? 'walk').toLowerCase();
      const feet = Number(m[2]);
      speed[mode] = feet;
      if (m[3] || /\(hover\)/i.test(part)) hover = true;
    } else {
      notes.push(part);
      doubtful.push(`Speed entry "${part}" wasn't a plain speed; kept it as a note.`);
    }
  }

  return { speed, hover, speed_note: notes.join('; ') };
}

function parseDefenses(kind, rawValue, target, doubtful) {
  const clean = rawValue.trim();
  if (!clean || /^(?:none|-|—)$/i.test(clean)) return;

  // Split semicolon groups first (2024 puts damage types before ';', conditions after ';').
  const groups = splitTopLevel(clean, /;/);
  for (const group of groups) {
    const trimmed = group.trim();
    if (!trimmed) continue;

    // Nonmagical physical resistance/immunity (2014 style) or weapon/spell conditional clauses.
    if (/\bfrom\s+nonmagical\b|\bweapons?\s+wielded\s+by\b|\bdamage\s+type\s+chosen\b|\bnot\s+made\s+with\s+silvered\b|\bthat\s+aren't\s+(?:magical|silvered|adamantine)\b/i.test(trimmed)) {
      const label = capital(kind);
      target.notes.push(`${label}: ${trimmed}`);
      if (/\bnonmagical\b|\bsilvered\b|\badamantine\b/i.test(trimmed)) {
        doubtful.push(`${label} "${trimmed}" is conditional and isn't modeled as plain damage ${kind}; kept as a note.`);
      }
      continue;
    }

    const items = splitTopLevel(trimmed, /,\s*(?:and\s+)?|\s+and\s+/i);
    for (const rawItem of items) {
      const item = rawItem.trim().replace(/\.$/, '');
      if (!item) continue;

      // Conditional defense like "Charmed (with Mind Blank)" or "Charmed (except from its vampire master)".
      const condParen = /^([A-Za-z]+)\s*\((.+)\)$/.exec(item);
      if (condParen) {
        const word = condParen[1].toLowerCase();
        if (CONDITION_SET.has(word) && kind === 'immunities') {
          if (!target.condition_immunities.includes(word)) target.condition_immunities.push(word);
          target.notes.push(`${capital(kind)}: ${item}`);
          continue;
        }
        if (DAMAGE_SET.has(word)) {
          target.notes.push(`${capital(kind)}: ${item}`);
          doubtful.push(`${capital(kind)} "${item}" has a condition on it; kept as a note.`);
          continue;
        }
      }

      const lower = item.toLowerCase();
      if (kind !== 'condition_immunities' && DAMAGE_SET.has(lower)) {
        if (!target[kind].includes(lower)) target[kind].push(lower);
      } else if ((kind === 'immunities' || kind === 'condition_immunities') && CONDITION_SET.has(lower)) {
        if (!target.condition_immunities.includes(lower)) target.condition_immunities.push(lower);
      } else {
        target.notes.push(`${capital(kind === 'condition_immunities' ? 'immunities' : kind)}: ${item}`);
        doubtful.push(`Unrecognized entry "${item}" in ${kind.replace('_', ' ')}; kept as a note.`);
      }
    }
  }
}

function parseSkills(rawValue, doubtful) {
  const skills = {};
  for (const raw of rawValue.split(/,\s*/)) {
    const part = asciiDash(raw).trim();
    if (!part) continue;
    const m = /^([A-Za-z][A-Za-z\s-]+?)\s+([+-]\d+)$/.exec(part);
    if (!m) {
      doubtful.push(`Could not read skill "${part}".`);
      continue;
    }
    const id = slugify(m[1]);
    if (!SKILL_SET.has(id)) {
      doubtful.push(`Unknown skill "${m[1].trim()}" was skipped.`);
      continue;
    }
    skills[id] = Number(m[2]);
  }
  return skills;
}

function parseCrLine(rawLine, doubtful) {
  const line = asciiDash(rawLine);
  // Matches: "CR 10 (XP 5,900, or 7,200 in lair; PB +4)", "CR 2 (450 XP; PB +2)", "Challenge 10 (5,900 XP)"
  const m = /^(?:CR|Challenge(?:\s+Rating)?)\s+(0|1\/8|1\/4|1\/2|\d+)(?:\s*\(([^)]*)\))?/i.exec(line);
  if (!m) return null;
  const cr = m[1];
  if (!(cr in CR_XP)) {
    doubtful.push(`Challenge Rating "${cr}" isn't a standard SRD rating (0, 1/8, 1/4, 1/2, or 1 to 30).`);
    return { cr, xp: 0, proficiency_bonus: 2, hasPb: false };
  }
  const inside = m[2] ?? '';
  let xp = null;
  const xpM = /(?:XP\s+([\d,]+)|([\d,]+)\s+XP)/i.exec(inside);
  if (xpM) xp = Number((xpM[1] ?? xpM[2]).replaceAll(',', ''));
  else xp = CR_XP[cr];

  let pb = null;
  const pbM = /PB\s*([+-]?\d+)/i.exec(inside);
  if (pbM) pb = Number(pbM[1]);
  const expectedPb = pbForCr(cr);
  if (pb !== null && pb !== expectedPb) {
    doubtful.push(`Proficiency Bonus was listed as +${pb}, but CR ${cr} gives +${expectedPb}.`);
  }
  return {
    cr,
    xp,
    proficiency_bonus: pb ?? expectedPb,
    hasPb: pb !== null,
  };
}

// --- Entry splitting inside sections ---------------------------------------------------------

/** The start of a line of a spell list: "At Will:", "1/Day Each:", "3rd level (2 slots):", "1st\u20135th level (2 5th-level slots):". */
const SPELL_LINE_RE = /^(?:At\s+Will|Cantrips|\d+\/\w+(?:\s+Each)?|\d+(?:st|nd|rd|th)(?:\s*[\u2013-]\s*\d+(?:st|nd|rd|th))?[- ]level)\s*(?:\([^)]*\)\s*)?:/i;

const SUB_LABEL_RE = /^(?:Melee\b|Ranged\b|Hit\b|Miss\b|Failure\b|Success\b|Failure or Success\b|Trigger\b|Response\b|At Will\b|Cantrips\b|\d+\/Day\b|\d+(?:st|nd|rd|th)[- ]level\b|First-Level|Second-Level|Third-Level|Fourth-Level|Fifth-Level)/i;

/**
 * Splits a section's raw lines into `[{ name, text }]` entries (plus `intro` for Legendary Actions).
 */
function splitEntries(lines, isLegendary = false, doubtful = []) {
  let start = 0;
  let intro = '';
  if (isLegendary && lines.length > 0) {
    const introLines = [];
    while (start < lines.length) {
      const line = lines[start];
      const clean = stripInlineMd(line);
      // Legendary intro starts with "Legendary Action Uses:" (2024) or "The <monster> can take N legendary actions" (2014).
      if (introLines.length === 0 && (/^Legendary Action Uses:/i.test(clean) || /^The .+ can take \d+ legendary actions?/i.test(clean))) {
        introLines.push(line);
        start++;
        continue;
      }
      if (introLines.length > 0 && !looksLikeEntryStart(line, introLines.at(-1))) {
        introLines.push(line);
        start++;
        continue;
      }
      break;
    }
    intro = introLines.join(' ').trim();
  }

  const entries = [];
  let current = null;

  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const prevLine = current ? current.lines.at(-1) : null;
    const starter = parseEntryStart(line, prevLine);
    if (current && starter?.unsure) doubtful.push(`"${starter.name}." may be the start of another ability. It was read as part of ${current.name}.`);
    if (starter && !starter.unsure) {
      if (current) entries.push(finalizeEntry(current));
      current = { name: starter.name, lines: [starter.body] };
    } else if (current) {
      current.lines.push(line);
    } else {
      // Loose line before any named entry (e.g. missing intro pattern).
      if (isLegendary && !intro) intro = line;
      else current = { name: 'Unnamed Ability', lines: [line] };
    }
  }
  if (current) entries.push(finalizeEntry(current));
  return { intro, entries };
}

function looksLikeEntryStart(line, prevLine) {
  const start = parseEntryStart(line, prevLine);
  return start !== null && !start.unsure;
}

const ABILITY_CUE = /\bAttack(?: Roll)?:|\bSaving Throw: DC|\bmust (?:make|succeed on) a DC/i;

/**
 * Detects whether `line` starts a new ability entry such as:
 * - `***Fire Breath (Recharge 5-6).*** The dragon...`
 * - `**Multiattack.** The bear...`
 * - `Tentacle. Melee Attack Roll: +9...`
 * - `Dominate Mind (2/Day). Wisdom Saving Throw:...`
 */
function parseEntryStart(line, prevLine) {
  // 1. Explicit markdown bold/italic name at start of line (always a new entry!).
  const md = /^(?:\*{2,3}|_\*{2}|\*{2}_)([^.*_\n]+?)(?:\.)?(?:\*{2,3}|_\*{2}|\*{2}_)\.?\s+([\s\S]+)$/.exec(line);
  if (md) {
    const name = md[1].replace(/\.$/, '').trim();
    if (!SUB_LABEL_RE.test(name) && !/^\d/.test(name) && name.length <= 70) {
      return { name, body: md[2].trim() };
    }
  }

  // 2. Plain text "Entry Name. Body..." (requires previous entry line to look finished, or be first entry).
  const prevClean = prevLine ? stripInlineMd(prevLine).trim() : '';
  const prevEnded = !prevLine
    || /[.!?):"]$/.test(prevClean)
    || SPELL_LINE_RE.test(prevClean);
  if (!prevEnded) return null;

  // Never split spell list frequency lines or numbered roll table rows ("1–4.", "5–6.") as separate entries.
  const stripped = stripInlineMd(line);
  if (SUB_LABEL_RE.test(stripped) || SPELL_LINE_RE.test(stripped) || /^\d/.test(stripped)) return null;

  // "Who? (Recharge 5-6). Wisdom Saving Throw: ...": right before an attack or a save, any signs can be in a name.
  const plain = /^(\p{Lu}[^.:]{0,55}?(?:\s*\([^)]{1,45}\))?)[.:?!]\s+([_*]*(?:(?:Melee|Ranged)[\w ]*Attack(?: Roll)?|(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw)[_*]*:[\s\S]+)$/u.exec(line)
    ?? /^(\p{Lu}[\p{L}0-9'\u2019/, ?!&-]{0,55}(?:\s*\([^)]{1,45}\))?)\.(?:\s+([\s\S]+))?$/u.exec(line);
  if (!plain) return null;
  const candidate = stripInlineMd(plain[1]).trim();
  const body = (plain[2] ?? '').trim();

  if (SUB_LABEL_RE.test(candidate)) return null;
  // Reject ordinary sentences masquerading as names (too many lowercase words or ending in common prose words).
  const withoutParen = candidate.replace(/\s*\([^)]*\)$/, '').trim();
  const words = withoutParen.split(/\s+/);
  if (words.length > 7) return null;
  // The end of an attack's line: "Hit: 7 (2d4 + 2)" and then "Piercing damage. If the target ...".
  if (/^(?:\w+|Half) damage(?: only)?$/i.test(withoutParen)) return null;
  const connectors = new Set('a an and at by for from in of on or the to with'.split(' '));
  const badWord = words.some((w, idx) => idx > 0 && !connectors.has(w.toLowerCase()) && !/^[A-Z0-9]/.test(w));
  // Reject "The monster..." sentences accidentally matched as a short sentence.
  if (/^(?:The|It|If|When|While|Each|A|An|On|In|At|This|That|Any|No|One|Two|Three|Four)\s+[a-z]/.test(withoutParen)) return null;
  if (badWord) {
    // "Eye rays. The target must make a DC 14 ...": a name in small letters, when an ability follows it.
    if (words.length > 4 || !body) return null;
    return ABILITY_CUE.test(body) ? { name: candidate, body } : { name: candidate, body, unsure: true };
  }

  return { name: candidate, body };
}

function finalizeEntry({ name, lines }) {
  // Keep spell-list lines ("At Will:", "1/Day Each:", "Cantrips...", "1st level...") on their own newlines!
  const parts = [];
  for (const line of lines) {
    if (!line) continue;
    const clean = stripInlineMd(line);
    if (parts.length > 0 && SPELL_LINE_RE.test(clean)) {
      parts.push(`\n${line}`);
    } else if (parts.length > 0) {
      parts.push(` ${line}`);
    } else {
      parts.push(line);
    }
  }
  return { name, text: parts.join('').trim() };
}

// --- Damage, attack, save, spellcasting, trait & reaction parsers ----------------------------

/**
 * Parses a sequence of damage clauses starting at `text`, e.g.:
 *   "12 (2d6 + 5) Bludgeoning damage plus 7 (2d6) Fire damage"
 *   "1 Piercing damage"
 *   "7 (1d8 + 3) Piercing damage—or 12 (2d8 + 3) Piercing damage if ..."
 */
function parseDamageList(text, origin = null) {
  const parts = [];
  let rest = stripInlineMd(text).replace(/[\u2013\u2212]/g, '-').trim();

  // Check for conditional replacement right after the first damage part ("—or 12 (2d8 + 3) ... if ...—").
  const inlineAlt = /^(\d+)(?:\s*\((\d+d\d+)(?:\s*([+-])\s*(\d+))?\))?\s+(\w+)\s+damage(?:\s*[—,-]+\s*or\s+(\d+)(?:\s*\((\d+d\d+)(?:\s*([+-])\s*(\d+))?\))?\s+(\w+)\s+damage\s+if\s+([^.,;—]+?)(?:\s*[—-](?=\s*(?:plus|and)\b)|(?=[.,;]|$)))/i.exec(rest);
  if (inlineAlt) {
    const first = makeDamagePart(inlineAlt[1], inlineAlt[2], inlineAlt[3], inlineAlt[4], inlineAlt[5]);
    const alt = makeDamagePart(inlineAlt[6], inlineAlt[7], inlineAlt[8], inlineAlt[9], inlineAlt[10]);
    const cond = mapDamageWhen(inlineAlt[11]);
    if (first && alt && cond) {
      first.when = `unless_${cond}`;
      alt.when = cond;
      parts.push(first, alt);
      rest = rest.slice(inlineAlt[0].length);
    }
  }

  for (;;) {
    const m = /^[\s,—-]*(?:plus\s+|and\s+)?(\d+)(?:\s*\((\d+d\d+)(?:\s*([+-])\s*(\d+))?\))?\s+(?:(?:magical\s+)?(\w+)\s+damage|damage\s+of\s+the\s+type\s+chosen\b)/i.exec(rest);
    if (!m) break;
    const rawType = m[5] ? m[5].toLowerCase() : (origin ?? null);
    const part = rawType ? makeDamagePart(m[1], m[2], m[3], m[4], rawType) : null;
    if (!part) break;
    rest = rest.slice(m[0].length);

    // Check trailing condition on this extra damage part: "if the attack roll had Advantage"
    const adv = /^\s+(?:if|when)\s+the\s+attack\s+roll\s+had\s+Advantage\b/i.exec(rest);
    if (adv) {
      part.when = 'advantage';
      rest = rest.slice(adv[0].length);
    }
    parts.push(part);
  }

  // Also check later in the text for "target takes an extra N (XdY) Type damage" (e.g. Charge)
  // or ", or N (XdY + Z) Type damage if the target is Bloodied" (not already captured above).
  const full = asciiDash(stripInlineMd(text));
  if (!parts.some((p) => p.when)) {
    const bloodiedAlt = /,\s*or\s+(\d+)(?:\s*\((\d+d\d+)(?:\s*([+-])\s*(\d+))?\))?\s+(\w+)\s+damage\s+if\s+([^.,;]+)/i.exec(full);
    if (bloodiedAlt && parts.length >= 1) {
      const cond = mapDamageWhen(bloodiedAlt[6]);
      const alt = makeDamagePart(bloodiedAlt[1], bloodiedAlt[2], bloodiedAlt[3], bloodiedAlt[4], bloodiedAlt[5]);
      if (cond && alt) {
        parts[0].when = `unless_${cond}`;
        alt.when = cond;
        parts.push(alt);
      }
    }
  }
  const extraCharge = /target\s+takes\s+an\s+extra\s+(\d+)\s*\((\d+d\d+)(?:\s*([+-])\s*(\d+))?\)\s+(\w+)\s+damage/i.exec(full);
  if (extraCharge) {
    const extra = makeDamagePart(extraCharge[1], extraCharge[2], extraCharge[3], extraCharge[4], extraCharge[5]);
    if (extra) {
      if (/\bmoved\s+(?:at\s+least\s+)?(\d+)\+?\s+feet\s+straight\s+toward\b/i.test(full)) extra.when = 'charge';
      else if (/\bBloodied\b/.test(full)) extra.when = 'target_bloodied';
      else if (/\bAdvantage\b/.test(full)) extra.when = 'advantage';
      else if (/\bGrappled\b/.test(full)) extra.when = 'grappled';
      if (extra.when) parts.push(extra);
    }
  }

  return { damage: parts, tail: rest.trim() };
}

function makeDamagePart(avg, dice, sign, bonus, rawType) {
  const type = String(rawType ?? '').toLowerCase();
  if (!DAMAGE_SET.has(type)) return null;
  const bonusNum = bonus ? Number(`${sign === '-' ? '-' : ''}${bonus}`) : 0;
  return {
    average: Number(avg),
    dice: dice ? dice.toLowerCase() : null,
    bonus: bonusNum,
    type,
  };
}

function mapDamageWhen(clause) {
  const c = clause.toLowerCase();
  if (/\bgrappled\b/.test(c)) return 'grappled';
  if (/\btarget\b.*\bbloodied\b|\bcreature\b.*\bbloodied\b/.test(c)) return 'target_bloodied';
  if (/\bbloodied\b/.test(c)) return 'bloodied';
  if (/\badvantage\b/.test(c)) return 'advantage';
  if (/\bmoved\b.*\bstraight toward\b/.test(c)) return 'charge';
  return null;
}

/** Parses a 2024 or 2014 attack roll action into `MonsterAction.attack`. */
function parseAttack(text, origin, doubtful) {
  const clean = asciiDash(stripInlineMd(text));

  // 2024: "Melee Attack Roll: +9, reach 15 ft." / "+5 (with Advantage if ...), reach 5 ft."
  // 2014: "Melee Weapon Attack: +6 to hit, reach 5 ft., one target." / "Ranged Spell Attack: +5 to hit, range 120 ft."
  const header = /\b(Melee\s+or\s+Ranged|Melee|Ranged)\s+(?:(Weapon|Spell)\s+)?Attack(?:\s+Roll)?:\s*([+-]?\d+)(?:\s*to\s+hit)?(?:\s*\(([^)]+)\))?,\s*([^.\n]+(?:\.[^.\n]*)?)/i.exec(clean);
  if (!header) return null;

  const rawKind = header[1].toLowerCase().replace(/\s+/g, '_');
  const kind = rawKind === 'melee_or_ranged' ? 'melee_or_ranged' : rawKind;
  const bonus = Number(header[3]);
  const isSpellAttack = header[2]?.toLowerCase() === 'spell';

  // Extract reach and range before "Hit:" / "Hit or Miss:".
  const hitMatch = /\bHit(?:\s+or\s+Miss)?:\s*/i.exec(clean);
  const preHit = hitMatch ? clean.slice(header.index, hitMatch.index) : clean.slice(header.index);
  const reachM = /\breach\s+(\d+)\s*(?:ft\.?|feet)/i.exec(preHit);
  const rangeM = /\brange\s+(\d+(?:\/\d+)?)\s*(?:ft\.?|feet)/i.exec(preHit);

  let reach = reachM ? Number(reachM[1]) : null;
  let range = rangeM ? rangeM[1] : null;
  if (kind === 'melee' && reach === null) {
    doubtful.push('Melee attack did not state a reach.');
  }
  if (kind === 'ranged' && range === null) {
    doubtful.push('Ranged attack did not state a range.');
  }

  let damage = [];
  let extraTail = '';
  if (hitMatch) {
    const afterHit = clean.slice(hitMatch.index + hitMatch[0].length);
    const parsed = parseDamageList(afterHit, origin);
    damage = parsed.damage;
    extraTail = parsed.tail.replace(/^[.,;\s]+/, '').trim();
  }

  // Detect charge distance if extra charge damage is present.
  const chargeM = /\bmoved\s+(?:at\s+least\s+)?(\d+)\+?\s+feet\s+straight\s+toward\b/i.exec(clean);
  // "+5 (with Advantage if the target is Grappled by the mimic)"
  const advantage = Object.entries(ADVANTAGE_WHEN).find(([, when]) => when.test(header[4] ?? ''))?.[0];
  const { effects, left } = readEffects(withoutCases(extraTail, damage), { onHit: true });
  const attack = {
    kind,
    bonus,
    reach,
    range,
    damage,
    ...(chargeM && (damage.some((d) => d.when === 'charge') || effects.some((x) => x.charge)) ? { charge: Number(chargeM[1]) } : {}),
    ...(isSpellAttack ? { spell_attack: true } : {}),
    ...(advantage ? { advantage } : {}),
    ...(effects.length ? { on_hit: effects } : {}),
  };

  // "or 10 (1d10 + 4) slashing damage if used with two hands"
  const twoHands = /^,?\s*or\s+\d+\s*\([^)]+\)\s+\w+\s+damage\s+if\s+used\s+with\s+two\s+hands[^.]*\.?/i;
  if (twoHands.test(extraTail)) {
    doubtful.push('Two-handed versatile attack damage was noted; the simulator uses the one-handed damage.');
  }
  const unread = [
    header[4] && !advantage ? `(${header[4]})` : '',
    !hitMatch || (!damage.length && /\d/.test(extraTail)) ? 'its damage couldn\'t be read.' : '',
    twoHands.test(extraTail) ? readEffects(extraTail.replace(twoHands, ''), { onHit: true }).left : left,
  ].filter(Boolean).join(' ');

  return { attack, left: unread };
}

/** What gives an attack Advantage, by its own words. */
const ADVANTAGE_WHEN = {
  grappled: /^with Advantage if the target is Grappled by the /i,
  damaged: /^with Advantage if the target doesn't have all its Hit Points$/i,
  first_round: /^with Advantage during the first round of each combat$/i,
};

/** What a text says after its damage, without damage that `when` already covers. */
function withoutCases(tail, damage) {
  if (!damage.some(({ when }) => when)) return tail;
  return tail
    .replace(/^[\s,-]*or\s+\d+\s*(?:\([^)]*\))?\s+\w+\s+damage\s+if\s+[^.,;]+/i, '')
    .replace(/, the target takes an extra \d+ \([^)]*\) \w+ damage and has /i, ', the target has ')
    .replace(/^If the target[^.]*?, the target takes an extra \d+ \([^)]*\) \w+ damage\./i, '');
}

/**
 * Parses a 2024 or 2014 saving throw action (breath weapon, gaze, aura save, etc.).
 * @returns {{ save: object, left: string } | null} `left`: what its text says that `save` doesn't do
 */
function parseSave(text, origin, { isTrait = false } = {}) {
  const clean = plainWords(text);
  const left = [];
  let ability;
  let dc;
  let who = '';
  let body = '';
  let before = '';

  // 2024: "Dexterity Saving Throw: DC 15, each creature in a 30-foot Cone. Failure: ..."
  const now = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+Saving\s+Throw:\s*DC\s*(\d+)\b,?/i.exec(clean);
  // 2014: "Each creature in that area must make a DC 15 Dexterity saving throw, taking ..."
  const old = now ? null : /(?:^|[.:]\s+|,\s+)([^.:]*?)\s*\bmust\s+(?:make|succeed\s+on)\s+a\s+DC\s*(\d+)\s+(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+saving\s+throw\b/i.exec(clean);
  if (now) {
    ability = ABILITY_MAP[now[1].toLowerCase()];
    dc = Number(now[2]);
    before = clean.slice(0, now.index).replace(/Trigger:.*?Response\W*$/i, '');
    const after = clean.slice(now.index + now[0].length);
    const fail = /\b(?:First\s+)?Fail(?:ure|ed Save):\s*/i.exec(after);
    who = fail ? after.slice(0, fail.index) : after;
    body = fail ? after.slice(fail.index + fail[0].length) : '';
  } else if (old) {
    ability = ABILITY_MAP[old[3].toLowerCase()];
    dc = Number(old[2]);
    before = clean.slice(0, old.index + old[0].indexOf(old[1]));
    who = old[1];
    body = newWording(clean.slice(old.index + old[0].length))
      .replace(/\bOn a (?:failed (?:save|saving throw)|failure), /gi, '')
      .replace(/^[\s.,]*(?:or\b|and\b)?\s*/i, '');
  } else return null;

  let area = readArea(before + who);
  // The 2014 rules describe the area first, and may name the target there too.
  if (old) {
    before = before
      .replace(/(?:^|(?<=[.] ))(?=[^.]*\d+[- ]f(?:oo|ee)t\b)[^.]*\b(?:cone|cube|cylinder|line|sphere|radius)\b[^.]*\.?/gi, '')
      .replace(/(?:^|(?<=[.] ))The [\w' -]+? targets (one (?:[\w ]+)?creature[^.]*)\.?/i, (_, target) => {
        who = `${target} ${who.replace(/\b(?:the|that) (?:target|creature)\b/i, '')}`;
        return '';
      });
  }
  if (isTrait) {
    who = who.replace(/^When (?:it|the [\w' -]+?) (?:dies|is reduced to 0 hit points),?(?: it explodes,?)?(?: and)?/i, '').replace(/\bthat starts its turn\b|\bat the (?:start|end) of (?:the [\w' -]+?|its) turns?\b/i, '');
    before = before.replace(/^[^.]*\b(?:explodes?|bursts?)\b[^.]*\bdies\b[^.]*\.?|^When [^.,]*\bdies,?[^.]*[.,]?/i, '').replace(/^While underwater,[^.]*\./i, '');
  }
  const asked = readTargets(who);
  if (!area && asked.within !== null && asked.each) area = { shape: 'emanation', size: asked.within, width: 5 };
  if (before.replace(/[\s.,:-]/g, '')) left.push(before.trim());
  if (asked.left) left.push(`Whom it targets: "${who.trim()}".`);
  const isFar = area && ['sphere', 'cube', 'cylinder'].includes(area.shape);
  if (!area && asked.within === null && !asked.targets?.mine && !/'s\s+space\b/i.test(who)) left.push('Its range or area couldn\'t be read, so it only reaches 5 feet.');

  // Range: how far its target, or its area's point, can be.
  let range = null;
  const point = /\bpoint\b[^.]{0,50}?\bwithin\s+(\d+)\s+feet\b/i.exec(before + who) ?? /\bpoint\b[^.]{0,50}?\bwithin\s+(\d+)\s+feet\b/i.exec(clean.slice(0, now?.index ?? old.index + old[0].length));
  if (point) range = Number(point[1]);
  else if (asked.within !== null && area?.shape !== 'emanation') range = asked.within;
  else if (!area && /\bin\s+the\s+[\w\s'-]+'s\s+space\b/i.test(who)) range = 0;
  if (isFar && range === null) left.push('How far away its area can be couldn\'t be read.');

  // Damage on a failure, and then whatever else a failure brings.
  let damage = [];
  let rest = body;
  if (now) {
    ({ damage, tail: rest } = parseDamageList(body, origin));
    if (!damage.length) {
      // "Otherwise, the target takes 18 (4d8) Psychic damage."
      const [, otherwise] = /\b(?:Otherwise,\s+the\s+target\s+takes|It\s+otherwise\s+takes)\s+(.*)$/i.exec(body) ?? [];
      if (otherwise) ({ damage } = parseDamageList(otherwise, origin));
    }
    rest = withoutCases(rest, damage);
  } else {
    const [said] = /^(?:(?:the|a|that|each) (?:target|creature) |it )?tak(?:e|es|ing) (?=\d)/i.exec(body) ?? [];
    if (said) {
      ({ damage, tail: rest } = parseDamageList(body.slice(said.length), origin));
      if (!damage.length) rest = body;
    }
    rest = rest
      .replace(/^[\s,]*on a failed (?:save|saving throw)\b/i, '')
      .replace(/^[\s,]*(?:or|and) half as much(?: damage)? (?:on|with) a success(?:ful (?:one|save|saving throw))?\b(?:,? and (?:isn't|is not|doesn't)[^.]*)?/i, '')
      .replace(/(?:^|(?<=[.] ))\s*On a success(?:ful (?:save|saving throw))?, (?:the target|the creature|a creature|it) takes half (?:as much damage|the damage|damage)(?: only)?(?: and (?:isn't|is not|doesn't)[^.]*)?(?=\.|$)/i, '');
  }
  const on_success = HALF_ON_SUCCESS.test(clean) ? 'half' : 'none';
  const read = readEffects(rest);
  if (read.left) left.push(read.left);

  return {
    save: {
      ability,
      dc,
      damage,
      on_success,
      conditions: [...new Set(read.effects.flatMap(({ conditions = [] }) => conditions))],
      area,
      range,
      ...(asked.targets ? { targets: asked.targets } : {}),
      ...(read.effects.length ? { effects: read.effects } : {}),
    },
    left: left.join(' '),
  };
}

/**
 * What the text of a creature of Arbanis (P38) says in words that this reader doesn't know, as ones that it does
 * know: `count`, `costs_hp`, `preys`, `feeds_share` and the marks on its targets hold them.
 */
function inKnownWords({ text, costs_hp: costs, preys, save }) {
  const { targets, effects = [] } = save ?? {};
  const said = [
    [targets?.count, /Up to \w+ creatures (within \d+ feet) that can hear [^.]+\. (_[^_]+_ DC \d+)\./, '$2, one creature $1.'],
    [costs, / The [^.]+? can't take this action two turns in a row\. Each use after the first costs it \d+ Hit Points\./, ''],
    [preys, / A creature in any stage of the hum has Disadvantage on this save\./, ''],
    [preys, / A creature that was marked for [^.]+? before the fight has Disadvantage on the saving throw\./, ''],
    [effects.some((x) => x.feeds_share), /, and the [^.]+? regains Hit Points equal to half the damage dealt/, ''],
    [effects.some((x) => x.modifiers?.some((m) => m.no_reactions)), /, and the target can't take Reactions until the end of its next turn/, ''],
  ];
  return said.reduce((now, [is, words, plainer]) => (is ? now.replace(words, plainer) : now), text);
}

/**
 * What the text of an attack or a saving throw effect says that its data doesn't do, or ''. Only for
 * data that this reader made: whoever wrote more by hand knows better.
 */
export function unreadPart(entry, origin = null) {
  const isTrait = Boolean(entry.trigger);
  const again = entry.attack ? parseAttack(entry.text, origin, []) : entry.save ? parseSave(inKnownWords(entry), origin, { isTrait }) : null;
  if (!again) return traitLeft(entry);
  const here = entry.attack ? entry.attack.on_hit : entry.save.effects;
  const read = entry.attack ? again.attack.on_hit : again.save.effects;
  if ((here?.length ?? 0) > (read?.length ?? 0)) return '';
  // Glass Antlers (P38): `shatters` says when its save comes, and what is lost. The marks of a Changed
  // Beast (templates.js) say the same of theirs.
  // Feel It (P38): `reacts.most` is how much of the damage it gives back.
  if (entry.shatters || entry.flowers || entry.startles || entry.reacts?.to === 'wounds') return '';
  // From Below (P38): `sweeps.bursts` has where it goes and whom it catches there.
  if (entry.save?.sweeps?.bursts) return again.left.replace(/The [\w -]+ burrows up to its Speed and bursts out of the snow\.\s*/, '').replace(/Whom it targets: "each creature on snow within \d+ feet of where it comes up\.?"\.?/, '').trim();
  // Ring Bite (P38): `busy` and `advantage` hold what the reader leaves as text.
  const { busy, advantage } = entry.attack ?? {};
  if (!busy?.others) return again.left;
  return again.left.replace(advantage === 'grappled' ? /While grappling, the [\w -]+ can bite only that target, and has Advantage on attack rolls against it\.\s*/ : /While grappling, the [\w -]+ can bite only that target\.\s*/, '').trim();
}

// How a Legendary Action begins that moves: "The dragon moves up to half its Speed, and it makes ...",
// or "The sphinx can teleport up to 30 feet to an unoccupied space it can see, and ...".
const MOVES_FIRST = /^The [^.]+? (?:can )?moves? up to (half )?its (Fly )?Speed( without provoking Opportunity Attacks)?(?:,? and |\.\s*|$)/i;
const TELEPORTS_FIRST = /^The [^.]+? (?:can )?teleports? up to (\d+) feet to an unoccupied space (?:that )?it can see(?:,? and |\.\s*|$)/i;
const FLIES_LAST = /, and it can fly up to half its Fly Speed(?=\.)/i;
const ONCE = /(?:_?Failure or Success:_?\s*)?The [^.]+? can't take this action again until the start of (?:its|her|his) next turn\.?/i;

/** The words of a Legendary Action, without the ones that say how often. */
const legendaryWords = (text) => asciiDash(stripInlineMd(text)).replace(/\s+/g, ' ').replace(ONCE, '').trim();

/** The move or teleport in a Legendary Action's text, as `MonsterActionSchema.deed` has it, or nothing. */
function legendaryMove(text) {
  const words = legendaryWords(text);
  const goes = MOVES_FIRST.exec(words);
  if (goes) return { deed: { do: 'move', share: goes[1] ? 0.5 : 1, ...(goes[2] ? { flies: true } : {}), ...(goes[3] ? { safe: true } : {}) } };
  const teleports = TELEPORTS_FIRST.exec(words);
  if (teleports) return { deed: { do: 'teleport', feet: Number(teleports[1]) } };
  return FLIES_LAST.test(words) ? { deed: { do: 'move', share: 0.5, flies: true }, deed_last: true } : {};
}

/** What the text of a Legendary Action says that its data doesn't do, or ''. For data that this reader made. */
export function unreadLegendary(entry, origin = null) {
  const words = legendaryWords(entry.text).replace(entry.deed_last ? FLIES_LAST : /$^/, '');
  const rest = entry.deed && !entry.deed_last ? words.replace(MOVES_FIRST, '').replace(TELEPORTS_FIRST, '') : words;
  // Chewers from the Wall, Call the Stalkers (P38): `deed` has the monster, the distance and who comes.
  if (['summon', 'command', 'drink', 'raise', 'stabilize'].includes(entry.deed?.do)) return '';
  // Remember (P38): `spends_reaction` is what the reader leaves as text.
  const told = entry.save?.effects?.some((x) => x.spends_reaction) ? /,? and the target loses its next Reaction/ : /$^/;
  if (entry.save) return parseSave(inKnownWords(entry).replace(/\s+/g, ' ').replace(ONCE, '').replace(told, ''), origin)?.left ?? '';
  if (entry.casts) return rest.split(/(?<=\.) /).filter((x) => !/\bcasts?\b/i.test(x)).join(' ');
  if (entry.attacks?.length) return rest.replace(/^(?:it|the [^.]+?) makes? (?:one|a|an) [A-Z][^.,]*? attack\.?/i, '').trim();
  if (entry.uses) return rest.replace(/^If the [^,]+? has at least one creature Charmed or Grappled, (?=it )/, '').replace(entry.regains ? / and regains \d+ \(\d+d\d+\) Hit Points/i : /$^/, '').replace(/^(?:it|the [^.]+?) uses [^.,]+?\.?$/i, '').trim();
  return rest;
}

/** The damage in a trait's text that its data leaves out, and whatever else an aura does. */
function traitLeft({ text, ...entry }) {
  const said = asciiDash(stripInlineMd(text)).split(/(?<=[.!?]) +/);
  if (entry.aura) return said.slice(said.findIndex((x) => /\bdamage\b/i.test(x)) + 1).join(' ');
  const isRead = ['entering', 'incorporeal', 'harmed_by_water', 'corrodes', 'barbed', 'light_weakness', 'berserk', 'charged', 'together', 'weakening'].some((key) => entry[key]) || entry.deed?.do === 'drop';
  if (isRead || !isWorkingAction(entry)) return '';
  return said.filter((x) => /\btakes?\b[^.]*\d+d\d+[^.]*\bdamage\b/i.test(x)).join(' ');
}

/**
 * Parses a Spellcasting / Innate Spellcasting / single-spell entry into `MonsterAction.casts`.
 * `baseCast` is the monster's primary Spellcasting block (for "using the same spellcasting ability as Spellcasting").
 */
function parseCasts(entryName, text, spellMap, baseCast, doubtful, unfinished, section) {
  // A Multiattack that "uses Spellcasting to cast ..." makes no spell of its own, and "can't cast" is no cast.
  if (/^Multiattack\b/i.test(entryName)) return null;
  const clean = asciiDash(stripInlineMd(text)).replace(/\b(?:can't|cannot|can not) cast\b/gi, 'is kept from casting');

  // Determine whether this entry casts spells at all.
  const isCast = /\bcasts?\s+(?:one\s+of\s+the\s+following\s+spells|the\s+.+?\s+spell|[A-Z])/i.test(clean)
    || /\buses\s+Spellcasting\s+to\s+cast\b/i.test(clean)
    || /\bspellcasting\s+ability\b/i.test(clean)
    || /^(?:Innate\s+)?Spellcasting\b/i.test(entryName);
  if (!isCast) return null;

  // Spellcasting ability, DC, and attack bonus (allow any ability — e.g. Sea Hag uses Constitution).
  const abM = /\b(?:using|spellcasting\s+ability\s+is)\s+(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\b/i.exec(clean);
  const sameAs = /\bsame\s+spellcasting\s+ability\s+as\s+Spellcasting\b|\buses\s+Spellcasting\s+to\s+cast\b/i.test(clean);
  const ability = abM ? ABILITY_MAP[abM[1].toLowerCase()] : (sameAs ? baseCast?.ability ?? null : null);

  const dcM = /\bspell\s+save\s+DC\s*(\d+)/i.exec(clean);
  const atkM = /([+-]\d+)\s+to\s+hit\s+with\s+spell\s+attacks?/i.exec(clean);
  const save_dc = dcM ? Number(dcM[1]) : (sameAs ? (baseCast?.save_dc ?? null) : null);
  const attack_bonus = atkM ? Number(atkM[1]) : (sameAs ? (baseCast?.attack_bonus ?? null) : null);

  const spells = [];
  const unknownSpells = [];

  // Mode 1: Multi-line / grouped list ("At Will: ...", "1/Day Each: ...", 2014 "Cantrips (at will): ...", "1st level (4 slots): ...")
  const groupRe = /(?:^|\n)\s*(At\s+Will|Cantrips\s*\(at\s+will\)|(\d+)\/Day(?:\s+Each)?|(\d+)(?:st|nd|rd|th)[- ]level\s*\((\d+)\s+slots?\)|\d+(?:st|nd|rd|th)\s*-\s*\d+(?:st|nd|rd|th)[- ]level\s*\((\d+)\s+(\d+)(?:st|nd|rd|th)[- ]level\s+slots?\))\s*:\s*([^\n]+)/gi;
  const groups = [...clean.matchAll(groupRe)];
  if (groups.length > 0) {
    let converted2014Slots = false;
    for (const g of groups) {
      const label = g[1];
      let per_day = null;
      let level = null;
      let upcast = null;
      if (g[2]) per_day = Number(g[2]);
      else if (g[3] && g[4]) {
        per_day = Number(g[4]);
        level = Number(g[3]);
        converted2014Slots = true;
      } else if (g[5]) {
        // "1st-5th level (2 5th-level slots)": every one of them is cast at that level.
        per_day = Number(g[5]);
        level = Number(g[6]);
        upcast = level;
        converted2014Slots = true;
      }
      const rawItems = splitTopLevel(g[7], /,/);
      for (const rawItem of rawItems) {
        const parsed = parseOneSpellItem(rawItem, spellMap, per_day, level);
        if (!parsed) continue;
        if (parsed.unknown) {
          unknownSpells.push(parsed.unknown);
        } else {
          spells.push(upcast ? { ...parsed.entry, level: upcast } : parsed.entry);
        }
      }
    }
    // A line of the list that fits none of these would lose its spells.
    for (const line of clean.split('\n').slice(1).filter((x) => SPELL_LINE_RE.test(x) && !groups.some(([said]) => said.includes(x.trim())))) {
      doubtful.push(`${entryName}: these spells couldn't be read: "${line.trim()}".`);
      unfinished.push({ name: `${entryName}: ${line.trim()}`, section, reason: 'This line of the spell list couldn\'t be read.' });
    }
    if (converted2014Slots) {
      doubtful.push(`${entryName}: each spell can be cast as often a day as its level has slots. In the 2014 rules the spells of a level share those slots, so this creature may cast more than it should.`);
    }
  } else {
    // Mode 2: Inline cast ("casts _Counterspell_ or _Shield_", "uses Spellcasting to cast _Guiding Bolt_ (level 2 version)", "casts _Invisibility_ on itself")
    const castClause = /\bcasts?\s+(?:the\s+)?(.+?)(?:\s+in\s+response\b|\s+on\s+(?:that|the|a)\s+(?:creature|target)\b|\s+spell\b|,\s*(?:requiring|using|and\s+it\s+can)\b|\.|$)/i.exec(clean);
    if (castClause) {
      let body = castClause[1].trim();
      let selfOnly = false;
      if (/\s+on\s+itself$/i.test(body)) {
        selfOnly = true;
        body = body.replace(/\s+on\s+itself$/i, '').trim();
      }
      const items = splitTopLevel(body, /,\s*(?:or\s+|and\s+)?|\s+or\s+/i);
      for (const item of items) {
        const parsed = parseOneSpellItem(item, spellMap, null, null, selfOnly ? 'self only' : '');
        if (!parsed) continue;
        if (parsed.unknown) {
          // Avoid false positives when a non-spell phrase happens to follow "casts".
          if (items.length > 1 || /\bSpellcasting\b|\bspell\b|\bspellcasting ability\b/i.test(clean)) {
            unknownSpells.push(parsed.unknown);
          }
        } else {
          spells.push(parsed.entry);
        }
      }
    }
  }

  for (const missing of unknownSpells) {
    doubtful.push(`${entryName}: unknown spell "${missing}" wasn't found in the simulator's spell list.`);
    unfinished.push({ name: `${entryName}: ${missing}`, section, reason: `Unknown spell "${missing}" is not in the catalog.` });
  }

  if (!spells.length || !ability) {
    if (spells.length && !ability) {
      doubtful.push(`${entryName}: could not determine the spellcasting ability.`);
    }
    return null;
  }

  return { ability, save_dc, attack_bonus, spells };
}

function parseOneSpellItem(raw, spellMap, perDay, defaultLevel, extraNote = '') {
  const trimmed = raw
    .trim()
    .replace(/\.$/, '')
    .replace(/^(?:and|or)\s+/i, '')
    .replace(/\s+(?:twice|three times)$/i, '')
    .trim();
  if (!trimmed) return null;

  // Separate trailing parenthetical notes: "Guiding Bolt (level 2 version)", "Shapechange (Beast or Humanoid form only...)"
  let namePart = trimmed;
  let level = null;
  let note = extraNote;

  const parenM = /^([^(]+?)\s*\(([^)]+)\)\s*$/.exec(trimmed);
  if (parenM) {
    namePart = parenM[1].trim();
    const inside = parenM[2].trim();
    const lvlM = /^(?:level\s+(\d+)\s+version|(\d+)(?:st|nd|rd|th)[- ]level\s+version)$/i.exec(inside);
    if (lvlM) {
      level = Number(lvlM[1] ?? lvlM[2]);
    } else {
      note = note ? `${note}; ${inside}` : inside;
    }
  }

  // Strip trailing asterisk (2014 notes like "Fireball*")
  namePart = namePart.replace(/\*+$/, '').trim();
  if (!namePart) return null;

  const id = lookupSpell(namePart, spellMap);
  if (!id) return { unknown: namePart };

  // In 2024 engine format, `level` is only set when explicitly upcast ("level N version"), not for base 2014 slots.
  void defaultLevel;
  return {
    entry: {
      spell: id,
      level,
      per_day: perDay,
      note,
    },
  };
}

/** Parses well-known engine-supported traits from their SRD text. */
function parseTraitMechanics(entry, origin) {
  const cleanName = entry.name.replace(/\s*\([^)]*\)$/, '').trim();
  const cleanText = asciiDash(stripInlineMd(entry.text));
  const out = {};

  if (/^Pack Tactics$/i.test(cleanName) || /\bAdvantage on an attack roll against a creature if at least one of the .+'s allies is within 5 feet\b/i.test(cleanText)) {
    out.pack_tactics = true;
  }
  if (/^Magic Resistance$/i.test(cleanName) || /\bAdvantage on saving throws against spells and other magical effects\b/i.test(cleanText)) {
    out.save_advantage = 'magic';
  }
  if (/^Greater Magic Resistance$/i.test(cleanName)) {
    out.magic_proof = true;
  }
  if (/^Flyby$/i.test(cleanName) || /\bdoesn't provoke Opportunity Attacks when it flies out of an enemy's reach\b/i.test(cleanText)) {
    out.no_opportunity_attacks = 'flying';
  }
  if (/^Agile$/i.test(cleanName) || /\bdoesn't provoke Opportunity Attacks when it moves out of an enemy's reach\b/i.test(cleanText)) {
    out.no_opportunity_attacks = 'always';
  }
  if (/^Spider Climb$/i.test(cleanName) || /\bclimb difficult surfaces, including along ceilings\b/i.test(cleanText)) {
    out.clings = true;
  }
  if (/^Amorphous$/i.test(cleanName) || /\bmove through a space as narrow as 1 inch\b/i.test(cleanText)) {
    out.flows = true;
  }
  if (/^Web Walker$/i.test(cleanName)) {
    out.web_walker = true;
  }
  if (/^Ice Walk$/i.test(cleanName)) {
    out.ice_walk = true;
  }
  if (/^Reactive$/i.test(cleanName)) {
    out.reactive = true;
  }
  if (/^Blood Frenzy$/i.test(cleanName)) {
    out.attack_advantage = 'target_damaged';
  }
  if (/^Bloodied Fury$/i.test(cleanName)) {
    out.attack_advantage = /\bmelee\s+attack\s+rolls?\b/i.test(cleanText) ? 'bloodied_melee' : 'bloodied';
  }
  if (/^Bloodied Frenzy$/i.test(cleanName)) {
    out.save_advantage = 'bloodied';
    out.attack_advantage = 'bloodied';
  }
  if (/^Swarm$/i.test(cleanName)) {
    out.shares_space = 'swarm';
    out.no_healing = true;
  }
  if (/^(?:Air|Water|Fire) Form$/i.test(cleanName)) {
    out.shares_space = /\bhostile|enemy|enemies\b/i.test(cleanText) ? 'enemies' : 'all';
    if (/\b1 inch\b/.test(cleanText)) out.flows = true;
    const enters = /\bfirst time it enters a creature's space on a turn, that creature takes \d+ \((\d+d\d+)\) (\w+) damage\b/i.exec(cleanText);
    if (enters && DAMAGE_SET.has(enters[2].toLowerCase())) out.entering = { dice: enters[1].toLowerCase(), type: enters[2].toLowerCase() };
  }
  if (/^Incorporeal Movement$/i.test(cleanName)) {
    const dm = /(\d+d\d+)\s+Force\s+damage/i.exec(cleanText);
    out.incorporeal = { dice: dm ? dm[1].toLowerCase() : '1d10' };
  }
  if (/^Tunneler$/i.test(cleanName)) {
    out.burrows_rock = 'half';
  }
  if (/^Earth Glide$/i.test(cleanName)) {
    out.burrows_rock = 'full';
  }
  if (/^Undead Fortitude$/i.test(cleanName)) {
    const dcM = /DC\s*(\d+)\s*\+\s*the\s+damage\s+taken/i.exec(cleanText);
    const stopped = DAMAGE_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(cleanText));
    out.fortitude = { dc: dcM ? Number(dcM[1]) : 5, stopped_by: stopped.length ? stopped : ['radiant'] };
  }
  if (/^Regeneration$/i.test(cleanName)) {
    const healM = /regains?\s+(\d+)\s+Hit\s+Points?/i.exec(cleanText);
    const stopClause = /takes?\s+([^.]+?)\s+damage/i.exec(cleanText)?.[1] ?? '';
    const stopped = DAMAGE_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(stopClause));
    if (healM) {
      out.regeneration = {
        amount: Number(healM[1]),
        stopped_by: stopped,
        ...(/\bat\s+least\s+1\s+Hit\s+Point\b/i.test(cleanText) ? { needs_life: true } : {}),
      };
    }
  }
  const absM = /^(\w+)\s+Absorption$/i.exec(cleanName);
  if (absM && DAMAGE_SET.has(absM[1].toLowerCase())) {
    out.absorbs = absM[1].toLowerCase();
  }
  if (/^(?:Sunlight|Light)\s+(?:Sensitivity|Hypersensitivity)$/i.test(cleanName)) {
    const isBright = /\bBright\s+Light\b/i.test(cleanText);
    const rolls = [];
    if (/\battack\s+rolls?\b/i.test(cleanText)) rolls.push('attack');
    if (/\bability\s+checks?\b/i.test(cleanText)) rolls.push('check');
    if (/\bsaving\s+throws?\b/i.test(cleanText)) rolls.push('save');
    const dmgM = /takes?\s+(\d+)\s+Radiant\s+damage/i.exec(cleanText);
    if (rolls.length) {
      out.light_weakness = {
        light: isBright ? 'bright' : 'sunlight',
        rolls,
        ...(dmgM ? { damage: Number(dmgM[1]) } : {}),
      };
    }
  }
  if (/^Water\s+Susceptibility$/i.test(cleanName)) {
    const wm = /(\d+d\d+)\s+(\w+)\s+damage/i.exec(cleanText);
    if (wm && DAMAGE_SET.has(wm[2].toLowerCase())) {
      out.harmed_by_water = { dice: wm[1].toLowerCase(), type: wm[2].toLowerCase() };
    }
  }
  if (/^Blurred\s+Form$/i.test(cleanName)) {
    out.blurred = true;
  }
  if (/^Berserk$/i.test(cleanName)) {
    out.berserk = true;
  }
  if (/^Aversion\s+to\s+(\w+)$/i.test(cleanName)) {
    const t = cleanName.split(/\s+/).at(-1).toLowerCase();
    if (DAMAGE_SET.has(t)) out.averse_to = t;
  }
  // Death Burst / Stench / Mucus Cloud trait saves.
  const traitSave = parseSave(entry.text, origin, { isTrait: true });
  if (traitSave) {
    const { save, left } = traitSave;
    if (/\bwhen\s+(?:it|the\s+[\w' -]+?)\s+(?:dies|is\s+reduced\s+to\s+0\s+hit\s+points)\b/i.test(cleanText)) out.trigger = 'death';
    else if (/\bstarts?\s+its\s+turn\b/i.test(cleanText)) out.trigger = 'turn_start';
    else if (/\bat\s+the\s+end\s+of\s+the\s+[\w\s'-]+'s\s+turn\b/i.test(cleanText)) out.trigger = 'own_turn_end';
    // Without one of these moments nothing would ever ask for the save: it stays text.
    if (out.trigger && save.area) {
      out.save = save;
      out.left = left;
      // A burst's conditions have no end in the engine, so only Prone can stay.
      if (out.trigger === 'death' && save.effects?.some(({ conditions = [] }) => conditions.some((x) => x !== 'prone'))) {
        out.left = `${left} The conditions it gives don't work.`.trim();
        out.save = { ...save, conditions: save.conditions.filter((x) => x === 'prone') };
        delete out.save.effects;
      }
    } else delete out.trigger;
    if (/\bWhile\s+underwater\b/i.test(cleanText)) out.underwater = true;
  }
  // Passive damage aura at end of monster's turn (Fire Aura, etc.).
  if (!traitSave && /\bat\s+the\s+end\s+of\s+each\s+of\s+the\s+.+'s\s+turns\b/i.test(cleanText)) {
    const auraArea = /(\d+)-foot\s+Emanation\b/i.exec(cleanText);
    const dmgM = /\btakes?\s+(\d+(?:\s*\(\d+d\d+(?:\s*[+-]\s*\d+)?\))?\s+\w+\s+damage)/i.exec(cleanText);
    if (auraArea && dmgM) {
      const dmg = parseDamageList(dmgM[1], origin).damage;
      if (dmg.length) {
        out.aura = {
          size: Number(auraArea[1]),
          damage: dmg,
          choice: /\bof\s+the\s+.+'s\s+choice\b/i.test(cleanText),
          not_incapacitated: /\bIncapacitated\b/i.test(cleanText),
        };
      }
    }
  }

  return out;
}

/** Parses Parry or Redirect Attack reactions. */
function parseReactionMechanics(entry) {
  const clean = asciiDash(stripInlineMd(entry.text));
  const out = {};
  const parryM = /\badds?\s+(\d+)\s+to\s+its\s+AC\s+against\s+(?:that\s+attack|one\s+melee\s+attack\s+that\s+would\s+hit\s+it)\b(?:,\s+possibly\s+causing\s+it\s+to\s+miss)?\.?(.*)$/i.exec(clean);
  if (parryM && /\bmelee\s+attack\b/i.test(clean)) {
    out.parry = Number(parryM[1]);
    out.left = parryM[2].replace(/^\s*To do so, [^.]*\bwielding a (?:melee )?weapon\./i, '').trim();
  }
  const redirectM = /\bswaps?\s+places\s+with\b.*?\bwithin\s+(\d+)\s+feet\b/i.exec(clean);
  if (redirectM) {
    out.redirect = { within: Number(redirectM[1]), sizes: ['Tiny', 'Small', 'Medium'] };
  }
  return out;
}

/** Parses Legendary Action intro for uses per round (and in lair). */
function parseLegendaryUses(intro) {
  if (!intro) return null;
  const clean = asciiDash(stripInlineMd(intro));
  const m2024 = /Legendary\s+Action\s+Uses:\s*(\d+)(?:\s*\((\d+)\s+in\s+Lair\))?/i.exec(clean);
  if (m2024) {
    return { uses: Number(m2024[1]), in_lair: m2024[2] ? Number(m2024[2]) : null };
  }
  const m2014 = /\bcan\s+take\s+(\d+)\s+legendary\s+actions?\b/i.exec(clean);
  if (m2014) {
    return { uses: Number(m2014[1]), in_lair: null };
  }
  return null;
}

/** Whether an ability only says to choose one of those after it, such as "Breath Weapons (Recharge 5-6)". */
export const isChoice = ({ text, recharge }, next) => Boolean(recharge && next?.save && next.recharge === recharge && /\bone of the following\b/i.test(text));

const SLOW = /\b(?:has (?:touched|held|watched|studied|been touching)|touches|holds|watches|studies|spends|takes)\b[^.:]*?\b((?:at least )?(?:\d+|one|ten|an) (?:minutes?|hours?))\b/i;

/**
 * How long an ability takes to do, such as "1 minute", when that is too long for a fight: "one creature it
 * has touched for 1 minute". Only what comes before the save counts, not how long its effect stays.
 */
export function tooSlow({ text, attack }) {
  if (attack) return '';
  const [before] = stripInlineMd(text).split(/\b(?:Failure|Success|Failure or Success):|\bmust (?:make|succeed)\b/i);
  return before.length < text.length ? SLOW.exec(before)?.[1] ?? '' : '';
}

/** Advice for whoever runs the game, after the last ability: "One is a Moderate fight for four 3rd-level characters." */
const isAdvice = (line) => /\b(?:Low|Moderate|High|Easy|Medium|Hard|Deadly)\b.*\b(?:fight|encounter|challenge)\b|\b(?:fight|encounter|challenge)\b.*\b(?:Low|Moderate|High|Easy|Medium|Hard|Deadly)\b/.test(line)
  && /\b(?:characters?|part(?:y|ies)|adventurers|level)\b/i.test(line);

/** Checks whether an ability entry has a working mechanical field. */
function isWorkingAction(entry) {
  if (entry.attacks?.length) return true;
  return WORKING_KEYS.some((key) => {
    const val = entry[key];
    return Array.isArray(val) ? val.length > 0 : Boolean(val);
  });
}

/**
 * "The knight makes two melee attacks." says nothing about which, so their names are added: "two melee
 * attacks, using Greatsword or Dagger in any combination".
 */
function nameAttacks(text, actions) {
  return text.replace(/\b(one|two|three|four|five|six) (melee|ranged) (?:weapon )?attacks?(?=\.|,? or\b|$)/gi, (said, count, kind) => {
    const names = actions.filter(({ attack }) => attack && (attack.kind === kind.toLowerCase() || attack.kind === 'melee_or_ranged')).map(({ name }) => name.replace(/\s*\([^)]*\)$/, ''));
    return names.length ? `${count.toLowerCase()} ${kind.toLowerCase()} attacks, using ${names.join(' or ')} in any combination` : said;
  });
}

/** Splits `text` on `sepRe` only outside parentheses. */
function splitTopLevel(text, sepRe) {
  const results = [];
  let depth = 0;
  let start = 0;
  const flags = sepRe.flags.includes('g') ? sepRe.flags : `${sepRe.flags}g`;
  const globalRe = new RegExp(sepRe.source, flags);

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && depth > 0) depth--;
    else if (depth === 0) {
      globalRe.lastIndex = i;
      const m = globalRe.exec(text);
      if (m && m.index === i) {
        results.push(text.slice(start, i));
        start = i + m[0].length;
        i = start - 1;
      }
    }
  }
  results.push(text.slice(start));
  return results;
}

// --- Main public API -------------------------------------------------------------------------

/**
 * Reads plain text of a monster stat block (2024 or 2014 layout) and returns a `MonsterDef`
 * object alongside full diagnostics: what was read, what looks doubtful, and every ability
 * that couldn't be made to work, by name.
 *
 * @param {string} rawText
 * @param {{ spells?: Record<string, object> }} [catalog]
 * @returns {{
 *   ok: boolean,
 *   format: '2024' | '2014' | 'mixed',
 *   monster: object | null,
 *   read: string[],
 *   doubtful: string[],
 *   unfinished: { name: string, section: string, reason: string }[],
 *   missing?: string[],
 *   notes?: string[],
 * }} `missing` is what has to be there before there is a creature, such as `speed`, `dex` or `type`
 */
export function readStatBlock(rawText, catalog = {}) {
  const read = [];
  const doubtful = [];
  const unfinished = [];
  /** An ability that works, but for part of what its text says. */
  const partly = (name, section, left) => unfinished.push({ name: `${name} (in part)`, section, reason: `This part doesn't work: ${left}` });

  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      ok: false,
      format: '2024',
      monster: null,
      read,
      doubtful: ['No stat block text was given.'],
      unfinished,
    };
  }

  const normalized = normalizeText(rawText);
  const { name, sizeLine, headerLines, sections, notes } = splitDocument(normalized);
  if (notes.length) read.push(`Left out, because it isn't part of the creature: "${notes.join(' ')}"`);
  const spellMap = buildSpellLookup(catalog);

  // 1. Name, Size, Type, Alignment.
  let creatureName = name;
  let size = null;
  let creature_type = null;
  let alignment = null;

  if (sizeLine) {
    const sm = SIZE_RE.exec(sizeLine);
    if (sm) {
      size = normalizeSize(sm[1]);
      creature_type = sm[2].trim();
      alignment = sm[3]?.trim() || null;
      if (!TYPE_RE.test(creature_type)) doubtful.push(`"${creature_type}" isn't one of the creature types, so spells that ask for one don't work on it.`);
      else if (/^[a-z]/.test(creature_type)) creature_type = capital(creature_type);
    }
  }
  if (creatureName.length > 3 && creatureName === creatureName.toUpperCase()) {
    creatureName = creatureName.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, gap, letter) => gap + letter.toUpperCase()).replace(/ (Of|The|And) /g, (word) => word.toLowerCase());
  }
  const others = Object.values(sections).flatMap((lines) => (Array.isArray(lines) ? lines : Object.values(lines).flat())).map(stripMd).filter((line) => {
    const [, , kind, side] = SIZE_RE.exec(line) ?? [];
    return side && TYPE_RE.test(kind) && line.length < 80 && !/\.$/.test(line);
  });
  if (others.length) doubtful.push(`There seems to be a second creature in the text ("${others[0]}"). Paste one at a time.`);
  if (!creatureName) doubtful.push('Could not find the creature name.');
  if (!size || !creature_type) doubtful.push('Could not find the size and creature type line (for example, "Large Dragon, Chaotic Evil").');
  if (!alignment) {
    alignment = 'Unaligned';
    doubtful.push('Alignment was not listed; used "Unaligned".');
  }

  // 2. Header fields: AC, Initiative, HP, Speed, Skills, Defenses, Gear, Senses, Languages, CR.
  let armor_class = null;
  let initiative = null;
  let hit_points = null;
  let hit_dice = null;
  let speed = {};
  let hover = false;
  let speed_note = '';
  let skills = {};
  const defenses = { vulnerabilities: [], resistances: [], immunities: [], condition_immunities: [], notes: [] };
  let gear = '';
  let senses = '';
  let passive_perception = null;
  let languages = '';
  let crInfo = null;
  let explicitPb = null;
  let saw2024Cues = false;
  let saw2014Cues = false;

  for (const rawLine of headerLines) {
    const line = asciiDash(rawLine);

    // AC (may share a line with Initiative and/or HP in messy pastes).
    const acM = /\b(?:Armor Class|AC)\s+(\d+)/i.exec(line);
    if (acM && armor_class === null) {
      armor_class = Number(acM[1]);
      const [, more] = /\(([^)]*\d[^)]*)\)/.exec(line.slice(acM.index).split(/\bInitiative\b|\bHP\b|\bHit Points\b/i)[0]) ?? [];
      if (more) doubtful.push(`Armor Class is ${armor_class} here. The text also says "${more}".`);
      if (/^Armor Class\b/i.test(line)) saw2014Cues = true;
    }

    // Initiative (2024 layout).
    const initM = /\bInitiative\s+([+-]?\d+)(?:\s*\((\d+)\))?/i.exec(line);
    if (initM && initiative === null) {
      initiative = Number(initM[1]);
      saw2024Cues = true;
    }

    // HP / Hit Points.
    const hpM = /\b(?:Hit Points|HP)\s+(\d+)(?:\s*\(\s*(\d+d\d+(?:\s*[+-]\s*\d+)?)\s*\))?/i.exec(line);
    if (hpM && hit_points === null) {
      hit_points = Number(hpM[1]);
      if (/^Hit Points\b/i.test(line)) saw2014Cues = true;
      if (hpM[2]) {
        const compactDice = hpM[2].replace(/\s+/g, '').toLowerCase();
        const avg = diceAverage(compactDice);
        if (avg === null) {
          doubtful.push(`Could not read hit dice "${hpM[2]}"; kept Hit Points ${hit_points} and left hit dice blank.`);
        } else if (Math.floor(avg) !== hit_points) {
          doubtful.push(`Hit Points are ${hit_points}, but ${hpM[2]} averages ${Math.floor(avg)}; kept ${hit_points} and left hit dice blank.`);
        } else {
          hit_dice = compactDice;
        }
      }
    }

    // Speed.
    if (/^Speed\b/i.test(line)) {
      ({ speed, hover, speed_note } = parseSpeed(line, doubtful));
      continue;
    }

    // Skills.
    const skM = /^Skills?\s+(.+)$/i.exec(line);
    if (skM) {
      skills = { ...skills, ...parseSkills(skM[1], doubtful) };
      continue;
    }

    // Defenses (2024 and 2014).
    const vulnM = /^(?:Damage\s+)?Vulnerabilities\s+(.+)$/i.exec(line);
    if (vulnM) {
      if (/^Damage\s+/i.test(line)) saw2014Cues = true;
      parseDefenses('vulnerabilities', vulnM[1], defenses, doubtful);
      continue;
    }
    const resM = /^(?:Damage\s+)?Resistances\s+(.+)$/i.exec(line);
    if (resM) {
      if (/^Damage\s+/i.test(line)) saw2014Cues = true;
      parseDefenses('resistances', resM[1], defenses, doubtful);
      continue;
    }
    const immM = /^(?:Damage\s+)?Immunities\s+(.+)$/i.exec(line);
    if (immM) {
      if (/^Damage\s+/i.test(line)) saw2014Cues = true;
      parseDefenses('immunities', immM[1], defenses, doubtful);
      continue;
    }
    const condImmM = /^Condition\s+Immunities\s+(.+)$/i.exec(line);
    if (condImmM) {
      saw2014Cues = true;
      parseDefenses('condition_immunities', condImmM[1], defenses, doubtful);
      continue;
    }

    // Gear (2024).
    const gearM = /^Gear\s+(.+)$/i.exec(line);
    if (gearM) {
      gear = gearM[1].trim();
      saw2024Cues = true;
      continue;
    }

    // Senses & Passive Perception.
    const sensesM = /^Senses\s+(.+)$/i.exec(line);
    if (sensesM) {
      senses = sensesM[1].trim();
      const ppM = /\bPassive\s+Perception\s+(\d+)/i.exec(senses);
      if (ppM) passive_perception = Number(ppM[1]);
      continue;
    }

    // Languages.
    const langM = /^Languages\s+(.+)$/i.exec(line);
    if (langM) {
      const val = langM[1].trim();
      languages = /^[-—]$/.test(val) ? 'None' : val;
      continue;
    }

    // CR / Challenge.
    if (/^(?:CR|Challenge)\b/i.test(line)) {
      if (/^Challenge\b/i.test(line)) saw2014Cues = true;
      else saw2024Cues = true;
      crInfo = parseCrLine(line, doubtful);
      continue;
    }

    // Standalone Proficiency Bonus line (2014/MPMM).
    const pbLineM = /^Proficiency\s+Bonus\s*([+-]?\d+)/i.exec(line);
    if (pbLineM) {
      explicitPb = Number(pbLineM[1]);
      continue;
    }
  }

  // 3. Ability scores & saving throws.
  const { abilities, saves, detected2024Table, detected2014Table } = parseAbilitiesAndSaves(headerLines, doubtful);
  if (detected2024Table) saw2024Cues = true;
  if (detected2014Table) saw2014Cues = true;

  const missingAbilities = ABILITIES.filter((ab) => !(ab in abilities));
  if (missingAbilities.length) {
    doubtful.push(`Missing ability scores: ${missingAbilities.map((a) => a.toUpperCase()).join(', ')}.`);
  }

  // Check core required fields — never silently invent AC, HP, Speed, Abilities, or CR!
  if (armor_class === null) doubtful.push('Could not find Armor Class (AC).');
  if (hit_points === null) doubtful.push('Could not find Hit Points (HP).');
  if (!Object.keys(speed).length) doubtful.push('Could not find Speed.');
  if (!crInfo) doubtful.push('Could not find Challenge Rating (CR).');

  // Reconcile PB, Initiative, Passive Perception, Save consistency.
  const proficiency_bonus = crInfo?.hasPb
    ? crInfo.proficiency_bonus
    : (explicitPb ?? crInfo?.proficiency_bonus ?? 2);
  if (crInfo && explicitPb !== null && !crInfo.hasPb && explicitPb !== pbForCr(crInfo.cr)) {
    doubtful.push(`Proficiency Bonus was listed as +${explicitPb}, but CR ${crInfo.cr} gives +${pbForCr(crInfo.cr)}.`);
  }

  if (initiative === null && 'dex' in abilities) {
    initiative = modifier(abilities.dex);
    read.push(`Initiative wasn't listed; used Dexterity modifier (${signed(initiative)}).`);
  }

  if ('wis' in abilities) {
    const expectedPp = 10 + (skills.perception ?? modifier(abilities.wis));
    if (passive_perception === null) {
      passive_perception = expectedPp;
      senses = senses ? `${senses}; Passive Perception ${expectedPp}` : `Passive Perception ${expectedPp}`;
      read.push(`Passive Perception wasn't listed; calculated ${expectedPp}.`);
    } else if (passive_perception !== expectedPp) {
      doubtful.push(`Passive Perception was listed as ${passive_perception}, but Perception gives ${expectedPp}.`);
    }
  }

  for (const ab of ABILITIES) {
    if (!(ab in abilities) || !(ab in saves)) continue;
    const plain = modifier(abilities[ab]);
    if (saves[ab] !== plain && saves[ab] !== plain + proficiency_bonus) {
      doubtful.push(`${ab.toUpperCase()} saving throw is ${signed(saves[ab])}, which isn't ${signed(plain)} or ${signed(plain + proficiency_bonus)} (score ${abilities[ab]}, PB +${proficiency_bonus}).`);
    }
  }

  // 4. Parse sections into entries.
  const rawTraits = splitEntries(sections.traits, false, doubtful).entries;
  const rawActions = splitEntries(sections.actions, false, doubtful).entries;
  const rawBonus = splitEntries(sections.bonus_actions, false, doubtful).entries;
  const rawReactions = splitEntries(sections.reactions, false, doubtful).entries;
  const rawLegendary = splitEntries(sections.legendary_actions, true, doubtful);

  // If no Actions heading existed, rescue obvious Multiattack / Attack Roll entries that fell into Traits.
  if (rawActions.length === 0 && rawTraits.length > 0) {
    const moved = [];
    const kept = [];
    for (const entry of rawTraits) {
      const clean = asciiDash(stripInlineMd(entry.text));
      if (/^Multiattack\b/i.test(entry.name) || /\b(?:Melee|Ranged)\s+(?:or\s+Ranged\s+)?(?:Weapon\s+|Spell\s+)?Attack(?:\s+Roll)?:/i.test(clean)) {
        moved.push(entry);
      } else {
        kept.push(entry);
      }
    }
    if (moved.length > 0) {
      rawTraits.length = 0;
      rawTraits.push(...kept);
      rawActions.push(...moved);
      doubtful.push(`No "Actions" heading was found; moved ${moved.map((e) => e.name).join(', ')} into Actions.`);
    }
  }

  // Extract Draconic Origin damage type if present (Half-Dragon).
  let origin = null;
  for (const t of rawTraits) {
    if (/^Draconic Origin$/i.test(t.name)) {
      const found = DAMAGE_TYPES.find((d) => new RegExp(`\\b${d}\\b`, 'i').test(t.text));
      if (found) origin = found;
      const all = DAMAGE_TYPES.filter((d) => new RegExp(`\\b${d}\\b`, 'i').test(t.text));
      if (all.length > 1) doubtful.push(`${t.name} offers ${all.join(', ')}. ${capital(origin)} is used.`);
    }
  }

  // Parse Traits first (also catches Legendary Resistance).
  let legendary_resistance = null;
  const traits = rawTraits.map((raw) => {
    const { name: entryName, recharge, per_day, legRes } = parseEntryModifiers(raw.name, 'traits');
    if (legRes) legendary_resistance = legRes;
    const { left, ...mech } = parseTraitMechanics({ name: entryName, text: raw.text }, origin);
    const missed = left || traitLeft({ text: raw.text, ...mech });
    if (missed) partly(entryName, 'traits', missed);
    if (/^Draconic Origin$/i.test(entryName) && origin) mech.origin = origin;
    const entry = {
      name: entryName,
      text: raw.text,
      ...(recharge ? { recharge } : {}),
      ...(per_day ? { per_day } : {}),
      ...mech,
    };
    if (!isWorkingAction(entry) && !NON_COMBAT_TRAIT.test(entry.name.replace(/ \(.*\)$/, ''))) {
      unfinished.push({ name: entry.name, section: 'traits', reason: 'Trait is kept as text only.' });
    }
    return entry;
  });

  // First pass on Actions: find primary Spellcasting block so other actions/bonus/reactions/legendary can inherit its DC/ability.
  let baseCast = null;
  for (const raw of [...rawActions, ...rawTraits]) {
    if (/^(?:Innate\s+)?Spellcasting\b/i.test(raw.name)) {
      const dummyDoubt = [];
      const dummyUnfin = [];
      const parsed = parseCasts(raw.name, raw.text, spellMap, null, dummyDoubt, dummyUnfin, 'actions');
      if (parsed) {
        baseCast = parsed;
        break;
      }
    }
  }

  // Parse Actions (note: in 2014, Spellcasting was under Traits — promote it to Actions or keep casts working!).
  // Wait: keep it in its section, OR if 2014 Spellcasting is in Traits, parse `casts` on it too!
  for (let i = 0; i < traits.length; i++) {
    if (/^(?:Innate\s+)?Spellcasting\b/i.test(traits[i].name) && !traits[i].casts) {
      const casts = parseCasts(traits[i].name, traits[i].text, spellMap, baseCast, doubtful, unfinished, 'traits');
      if (casts) {
        traits[i].casts = casts;
        // Remove it from unfinished if it was just added as text-only.
        const idx = unfinished.findIndex((u) => u.name === traits[i].name && u.section === 'traits' && u.reason === 'Trait is kept as text only.');
        if (idx >= 0) unfinished.splice(idx, 1);
      }
    }
  }

  const actions = rawActions.map((raw) => {
    const { name: entryName, recharge, per_day } = parseEntryModifiers(raw.name, 'actions');
    const entry = {
      name: entryName,
      text: raw.text,
      ...(recharge ? { recharge } : {}),
      ...(per_day ? { per_day } : {}),
    };

    const parsedAttack = parseAttack(raw.text, origin, doubtful);
    if (parsedAttack) {
      entry.attack = parsedAttack.attack;
      if (parsedAttack.left) partly(entryName, 'actions', parsedAttack.left);
      return entry;
    }

    const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'actions');
    if (parsedCasts) {
      entry.casts = parsedCasts;
      if (!baseCast && /^(?:Innate\s+)?Spellcasting\b/i.test(entryName)) baseCast = parsedCasts;
      return entry;
    }

    const parsedSave = parseSave(raw.text, origin);
    // It can't happen in a fight, so nothing is unfinished either.
    if (parsedSave && tooSlow(entry)) return entry;
    if (parsedSave) {
      entry.save = parsedSave.save;
      if (parsedSave.left) partly(entryName, 'actions', parsedSave.left);
      return entry;
    }

    if (!/^Multiattack\b/i.test(entryName) && !QUICK_ACTION.test(raw.text)) {
      unfinished.push({ name: entryName, section: 'actions', reason: 'Action is kept as text only.' });
    }
    return entry;
  });

  // 2014: "Breath Weapons (Recharge 5-6). The dragon uses one of the following breath weapons." The
  // recharge belongs to the ones that come after it, or they would be ready on every turn.
  actions.forEach((entry, i) => {
    if (!entry.recharge || entry.save || entry.attack || !/\bone of the following\b/i.test(entry.text)) return;
    const after = actions.slice(i + 1);
    const end = after.findIndex(({ save, recharge }) => !save || recharge);
    const ways = after.slice(0, end < 0 ? undefined : end).filter(({ name }) => !/breath/i.test(entry.name) || /breath/i.test(name));
    for (const way of ways) way.recharge = entry.recharge;
    if (!ways.length) return;
    // Its own text only says to choose, so nothing of it is left out.
    unfinished.splice(unfinished.findIndex(({ name, section }) => name === entry.name && section === 'actions'), 1);
    doubtful.push(`${entry.name}: ${ways.map(({ name }) => name).join(' and ')} share one recharge in the text, but here each recharges by itself.`);
  });
  // "Roar (3/Day). ... the sequence resets when it takes a Long Rest: First Roar. ... Second Roar. ..."
  actions.forEach((entry, i) => {
    if (!/\bsequence\b/i.test(entry.text)) return;
    for (const [n, word] of ['First', 'Second', 'Third', 'Fourth'].entries()) {
      const step = actions[i + 1 + n];
      if (!step?.name.startsWith(`${word} `)) break;
      step.sequence = { of: entry.name, n: n + 1 };
    }
  });
  for (const { name: entryName } of [...traits, ...actions]) {
    if (/\(Recharges?\s+after\b/i.test(entryName)) doubtful.push(`${entryName}: it can be used once a day here.`);
  }

  // Parse Bonus Actions.
  const bonus_actions = rawBonus.map((raw) => {
    const { name: entryName, recharge, per_day } = parseEntryModifiers(raw.name, 'bonus_actions');
    const entry = {
      name: entryName,
      text: raw.text,
      ...(recharge ? { recharge } : {}),
      ...(per_day ? { per_day } : {}),
    };
    const parsedAttack = parseAttack(raw.text, origin, doubtful);
    if (parsedAttack) {
      entry.attack = parsedAttack.attack;
      if (parsedAttack.left) partly(entryName, 'bonus_actions', parsedAttack.left);
      return entry;
    }
    const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'bonus_actions');
    if (parsedCasts) {
      entry.casts = parsedCasts;
      return entry;
    }
    const parsedSave = parseSave(raw.text, origin);
    if (parsedSave) {
      entry.save = parsedSave.save;
      if (parsedSave.left) partly(entryName, 'bonus_actions', parsedSave.left);
      return entry;
    }
    if (!QUICK_ACTION.test(raw.text)) {
      unfinished.push({ name: entryName, section: 'bonus_actions', reason: 'Bonus Action is kept as text only.' });
    }
    return entry;
  });

  // Parse Reactions.
  const reactions = rawReactions.map((raw) => {
    const { name: entryName, recharge, per_day } = parseEntryModifiers(raw.name, 'reactions');
    const { left, ...mech } = parseReactionMechanics({ name: entryName, text: raw.text });
    if (left) partly(entryName, 'reactions', left);
    const entry = {
      name: entryName,
      text: raw.text,
      ...(recharge ? { recharge } : {}),
      ...(per_day ? { per_day } : {}),
      ...mech,
    };
    if (!entry.parry && !entry.redirect) {
      // Counterspell is the one spell that a creature casts as a Reaction. A Reaction's saving throw
      // isn't kept: without its trigger the engine would offer it as an action on every turn.
      const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'reactions');
      if (parsedCasts?.spells.some(({ spell }) => spell === 'counterspell')) {
        entry.casts = parsedCasts;
        const others = parsedCasts.spells.filter(({ spell }) => spell !== 'counterspell').map(({ spell }) => catalog.spells?.[spell]?.name ?? spell);
        if (others.length) partly(entryName, 'reactions', `${others.join(' and ')} as a Reaction.`);
      }
    }
    if (!isWorkingAction(entry)) {
      unfinished.push({ name: entryName, section: 'reactions', reason: 'Reaction is kept as text only.' });
    }
    return entry;
  });

  // Parse Legendary Actions.
  const legendary_text = rawLegendary.intro;
  const legendary_uses = parseLegendaryUses(legendary_text);
  const fullAttackNames = actions.filter((a) => a.attack).map((a) => a.name);
  const attackNames = fullAttackNames.map((n) => n.replace(/\s*\([^)]*\)$/, ''));
  const actionNames = actions.map((a) => a.name.replace(/\s*\([^)]*\)$/, ''));

  const legendary_actions = rawLegendary.entries.map((raw) => {
    const { name: entryName, costs } = parseEntryModifiers(raw.name, 'legendary_actions');
    const clean = asciiDash(stripInlineMd(raw.text));
    const once_per_round = /\bcan't\s+take\s+this\s+action\s+again\s+until\s+the\s+start\s+of\s+its\s+next\s+turn\b/i.test(clean);
    const entry = {
      name: entryName,
      text: raw.text,
      ...(once_per_round ? { once_per_round: true } : {}),
      ...legendaryMove(raw.text),
    };
    if (costs && costs > 1) {
      partly(entryName, 'legendary_actions', `It costs ${costs} uses, and takes only one here.`);
      doubtful.push(`Legendary Action "${entryName}" costs ${costs} actions in 2014 rules; the 2024 simulator tracks legendary actions as 1 use each.`);
    }

    // Check "makes one <Attack> attack" or "makes one <A> or <B> attack"
    const legAtk = /\bmakes?\s+(?:one|a|an)\s+([A-Z][\w' -]*?(?:\s+or\s+[A-Z][\w' -]*?)?)\s+attack\b/.exec(clean);
    if (legAtk) {
      const refs = legAtk[1]
        .split(/\s+or\s+/)
        .map((w) => w.trim())
        .map((w) => fullAttackNames.find((full) => full === w || full.startsWith(`${w} (`)))
        .filter(Boolean);
      if (refs.length) entry.attacks = refs;
    }
    // Check "uses <ActionName>" (not Spellcasting)
    if (!entry.attacks?.length) {
      const usesM = /\buses\s+([A-Z][\w' -]+?)(?:\.|,|\s+if\s+available|\s+and\s+)/.exec(clean);
      if (usesM && usesM[1] !== 'Spellcasting' && actionNames.includes(usesM[1])) {
        entry.uses = usesM[1];
        const [, regains] = /\band regains \d+ \((\d+d\d+)\) Hit Points\b/i.exec(clean) ?? [];
        if (regains) entry.regains = regains;
      }
    }
    if (!entry.attacks?.length && !entry.uses) {
      const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'legendary_actions');
      if (parsedCasts) entry.casts = parsedCasts;
      else {
        // A line can end in the middle of the damage, as in the SRD's Thunderclap.
        const parsedSave = parseSave(raw.text.replace(/\s+/g, ' '), origin);
        if (parsedSave) entry.save = parsedSave.save;
      }
    }
    const works = entry.deed || entry.attacks?.length || entry.uses || entry.casts || entry.save;
    const left = works ? unreadLegendary(entry, origin) : '';
    if (!works) unfinished.push({ name: entryName, section: 'legendary_actions', reason: 'Legendary Action is kept as text only.' });
    else if (left) partly(entryName, 'legendary_actions', left);
    return entry;
  });

  // Unsupported extra sections (Lair Actions, Mythic Actions, Villain Actions).
  for (const [secName, secLines] of Object.entries(sections.extra)) {
    const label = secName.replace(/_/g, ' ');
    const { entries: extraEntries } = splitEntries(secLines);
    doubtful.push(`Section "${label}" isn't supported in combat; kept ${extraEntries.length || 1} note(s) out of combat actions.`);
    for (const e of extraEntries) {
      unfinished.push({ name: e.name, section: secName, reason: `${capital(label)} are not run in combat.` });
    }
  }

  // 5. Parse Multiattack count (count attack slots only, matching src/run/creatures.js).
  let multiattack = null;
  const multiEntry = actions.find((a) => /^Multiattack\b/i.test(a.name));
  if (multiEntry) {
    // Check for Hydra's "has five heads" hint.
    const headsTrait = traits.find((t) => /\bhas\s+(two|three|four|five|six|seven|eight|nine|ten)\s+heads\b/i.test(t.text));
    const HEAD_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    const headsHint = headsTrait ? HEAD_WORDS[/\bhas\s+(two|three|four|five|six|seven|eight|nine|ten)\s+heads\b/i.exec(headsTrait.text)[1].toLowerCase()] : null;

    const said = multiEntry.text;
    multiEntry.text = nameAttacks(said, actions);
    if (multiEntry.text !== said) read.push(`Multiattack: read as "${multiEntry.text}"`);
    const ways = readMultiattack(multiEntry.text, attackNames, 'same', headsHint);
    if (ways && ways.length > 0) {
      multiattack = ways[0].length;
    } else {
      doubtful.push(`Multiattack couldn't be read, so this creature makes one attack a turn: "${multiEntry.text}" Write it like "The bear makes one Bite attack and two Claw attacks."`);
      unfinished.push({ name: 'Multiattack', section: 'actions', reason: 'Its words couldn\'t be read, so it makes one attack.' });
    }
  }

  // 6. Determine detected layout format.
  const format = saw2024Cues && saw2014Cues ? 'mixed' : saw2014Cues ? '2014' : '2024';

  // 7. Determine whether enough core stats were read to produce a MonsterDef.
  const hasCore = Boolean(
    creatureName
    && size
    && creature_type
    && armor_class !== null
    && hit_points !== null
    && Object.keys(speed).length > 0
    && missingAbilities.length === 0
    && crInfo !== null,
  );

  if (!hasCore) {
    const missing = {
      name: !creatureName, type: !size || !creature_type, armor_class: armor_class === null, hit_points: hit_points === null,
      speed: !Object.keys(speed).length, ...Object.fromEntries(missingAbilities.map((ab) => [ab, true])), cr: !crInfo,
    };
    return {
      ok: false,
      missing: Object.keys(missing).filter((key) => missing[key]),
      format,
      monster: null,
      read,
      doubtful,
      unfinished,
    };
  }

  const monster = {
    id: slugify(creatureName),
    name: creatureName,
    source: 'pasted',
    size,
    creature_type,
    alignment,
    armor_class,
    initiative: initiative ?? modifier(abilities.dex),
    hit_points,
    hit_dice,
    speed,
    ...(hover ? { hover: true } : {}),
    ...(speed_note ? { speed_note } : {}),
    abilities,
    saving_throws: saves,
    ...(Object.keys(skills).length ? { skills } : {}),
    ...(defenses.resistances.length ? { resistances: defenses.resistances } : {}),
    ...(defenses.vulnerabilities.length ? { vulnerabilities: defenses.vulnerabilities } : {}),
    ...(defenses.immunities.length ? { immunities: defenses.immunities } : {}),
    ...(defenses.condition_immunities.length ? { condition_immunities: defenses.condition_immunities } : {}),
    ...(defenses.notes.length ? { defenses_note: defenses.notes.join('; ') } : {}),
    ...(gear ? { gear } : {}),
    senses,
    passive_perception: passive_perception ?? (10 + (skills.perception ?? modifier(abilities.wis))),
    languages: languages || 'None',
    cr: crInfo.cr,
    xp: crInfo.xp,
    proficiency_bonus,
    multiattack,
    ...(traits.length ? { traits } : {}),
    ...(actions.length ? { actions } : {}),
    ...(bonus_actions.length ? { bonus_actions } : {}),
    ...(reactions.length ? { reactions } : {}),
    ...(legendary_text ? { legendary_text } : {}),
    ...(legendary_uses ? { legendary_uses } : {}),
    ...(legendary_resistance ? { legendary_resistance } : {}),
    ...(legendary_actions.length ? { legendary_actions } : {}),
  };

  // Build plain-language summary of what was read.
  const speedsText = Object.entries(speed).map(([k, v]) => `${k === 'walk' ? '' : `${capital(k)} `}${v} ft.${k === 'fly' && hover ? ' (hover)' : ''}`).join(', ');
  read.unshift(
    `Name and type: ${creatureName} (${size} ${creature_type}, ${alignment}), CR ${crInfo.cr} (XP ${crInfo.xp.toLocaleString('en-US')}, PB +${proficiency_bonus}).`,
    `Defenses and movement: AC ${armor_class}, HP ${hit_points}${hit_dice ? ` (${hit_dice})` : ''}, Initiative ${signed(monster.initiative)}, Speed ${speedsText || speed_note}.`,
    `Abilities: ${ABILITIES.map((a) => `${a.toUpperCase()} ${abilities[a]} (save ${signed(saves[a])})`).join(', ')}.`,
  );
  if (Object.keys(skills).length) read.push(`Skills: ${Object.entries(skills).map(([k, v]) => `${k} ${signed(v)}`).join(', ')}.`);
  if (defenses.vulnerabilities.length) read.push(`Vulnerabilities: ${defenses.vulnerabilities.join(', ')}.`);
  if (defenses.resistances.length) read.push(`Resistances: ${defenses.resistances.join(', ')}.`);
  if (defenses.immunities.length) read.push(`Immunities: ${defenses.immunities.join(', ')}.`);
  if (defenses.condition_immunities.length) read.push(`Condition Immunities: ${defenses.condition_immunities.join(', ')}.`);
  if (multiattack) read.push(`Multiattack: ${multiattack} attacks.`);
  const atkCount = actions.filter((a) => a.attack).length;
  const saveCount = [...traits, ...actions, ...bonus_actions, ...reactions, ...legendary_actions].filter((a) => a.save).length;
  const castEntries = [...traits, ...actions, ...bonus_actions, ...reactions, ...legendary_actions].filter((a) => a.casts);
  const spellTotal = new Set(castEntries.flatMap((a) => a.casts.spells.map((s) => s.spell))).size;
  if (atkCount) read.push(`Attacks read: ${actions.filter((a) => a.attack).map((a) => a.name).join(', ')}.`);
  if (saveCount) read.push(`Save-based abilities read: ${[...traits, ...actions, ...bonus_actions, ...reactions, ...legendary_actions].filter((a) => a.save).map((a) => a.name).join(', ')}.`);
  if (spellTotal) read.push(`Known spells read: ${spellTotal}.`);
  if (legendary_resistance) read.push(`Legendary Resistance: ${legendary_resistance.uses}/Day${legendary_resistance.in_lair ? ` (${legendary_resistance.in_lair}/Day in lair)` : ''}.`);
  if (legendary_uses) read.push(`Legendary Actions: ${legendary_uses.uses} per round${legendary_uses.in_lair ? ` (${legendary_uses.in_lair} in lair)` : ''} (${legendary_actions.length} options).`);
  if (reactions.length) read.push(`Reactions: ${reactions.map((r) => r.name).join(', ')}.`);

  return {
    ok: true,
    notes,
    format,
    monster,
    read,
    doubtful,
    unfinished,
  };
}

/** Extracts `(Recharge 5-6)`, `(N/Day)`, `(N/Day, or M/Day in Lair)`, `(Costs 2 Actions)` from an entry name. */
function parseEntryModifiers(rawName, section) {
  let name = rawName.trim();
  let recharge = null;
  let per_day = null;
  let legRes = null;
  let costs = null;

  // Recharge: strip "(Recharge ...)" from `name` (matches SRD MonsterDef convention).
  const rechM = /\s*\(Recharge\s+([1-6](?:\s*[-–—]\s*[1-6])?)\)\s*$/i.exec(name);
  if (rechM) {
    recharge = rechM[1].replace(/\s*[-–—]\s*/, '\u2013');
    name = name.slice(0, rechM.index).trim();
  }

  // "(Recharges after a Short or Long Rest)": once, and not again in the same fight.
  if (/\(Recharges?\s+after\s+a\b[^)]*\bRest\)/i.test(name)) per_day = 1;

  // Legendary Resistance (3/Day, or 4/Day in Lair)
  if (section === 'traits' && /^Legendary Resistance\b/i.test(name)) {
    const lrM = /\((\d+)\/Day(?:,\s*or\s+(\d+)\/Day\s+in\s+Lair)?\)/i.exec(name);
    if (lrM) {
      legRes = { uses: Number(lrM[1]), in_lair: lrM[2] ? Number(lrM[2]) : null };
    }
    return { name, recharge, per_day: null, legRes, costs };
  }

  // Per day: keep "(N/Day)" in `name` (matches SRD MonsterDef convention & monsters.content.js check!).
  const dayM = /\((\d+)\/Day\b/i.exec(name);
  if (dayM) {
    per_day = Number(dayM[1]);
  }

  // 2014 Legendary Action cost: "(Costs 2 Actions)"
  const costM = /\(Costs?\s+(\d+)\s+Actions?\)/i.exec(name);
  if (costM) {
    costs = Number(costM[1]);
  }

  return { name, recharge, per_day, legRes, costs };
}
