// Reads a plain-text monster stat block (2024 SRD 5.2.1 layout or 2014 5e layout, including messy
// pastes) and turns it into the simulator's MonsterDef format. Pure module: no files, clock, or I/O.
//
// Design rule: never guess silently. Every field that was read, anything missing or doubtful, and
// every ability that stays as text because it couldn't be made to work is returned explicitly.

import { parseDice } from '../core/dice.js';
import { readMultiattack } from './multiattack.js';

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
  + 'perfor' + 'mance persuasion religion sleight-of-hand stealth survival'
).split(' ');
const SKILL_SET = new Set(SKILLS);

const SIZES = ['Medium or Small', 'Small or Medium', 'Gargantuan', 'Medium', 'Large', 'Small', 'Huge', 'Tiny'];
const SIZE_RE = new RegExp(`^(${SIZES.join('|')})\\s+(.+?)(?:,\\s*(.+))?$`, 'i');

// SRD 5.2.1 p. 256: Challenge Rating -> XP and Proficiency Bonus.
const CR_XP = {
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
  'reflects_spells',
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
    .replace(/\u2212/g, '-');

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
    if (spell?.item_power) continue;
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
  const rawLines = text.split('\n').map((l) => l.replace(/^>\s*/, '').trim());
  const nonEmpty = rawLines.filter((l) => l !== '' && !/^[-=_*]{3,}$/.test(l));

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
    const clean = stripMd(line);

    const heading = isSectionHeading(line);
    if (heading) {
      currentSection = heading;
      if (!(heading in sections)) sections.extra[heading] ??= [];
      continue;
    }

    if (currentSection !== null) {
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

  return { name, sizeLine, headerLines, sections };
}

// --- Header field parsers --------------------------------------------------------------------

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
    const expectedMod = modifier(score);
    if (mod !== expectedMod) {
      doubtful.push(`${ab.toUpperCase()} modifier was listed as ${signed(mod)}, but a score of ${score} gives ${signed(expectedMod)}.`);
    }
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
          if (!(ab in abilities)) abilities[ab] = Number(pairs[i][1]);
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
        detected2014Table = true;
      }
    }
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
      notes.push(part);
      continue;
    }

    const m = /^(?:(Burrow|Climb|Fly|Swim|Walk)\s+)?(\d+)\s*(?:ft\.?|feet)(\s*\(hover\))?$/i.exec(part);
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
  const m = /^(?:CR|Challenge)\s+(0|1\/8|1\/4|1\/2|\d+)(?:\s*\(([^)]*)\))?/i.exec(line);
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

const SUB_LABEL_RE = /^(?:Melee\b|Ranged\b|Hit\b|Miss\b|Failure\b|Success\b|Failure or Success\b|Trigger\b|Response\b|At Will\b|Cantrips\b|\d+\/Day\b|\d+(?:st|nd|rd|th)[- ]level\b|First-Level|Second-Level|Third-Level|Fourth-Level|Fifth-Level)/i;

/**
 * Splits a section's raw lines into `[{ name, text }]` entries (plus `intro` for Legendary Actions).
 */
function splitEntries(lines, isLegendary = false) {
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
    if (starter) {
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
  return parseEntryStart(line, prevLine) !== null;
}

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
    || /^(?:At Will|Cantrips|\d+\/Day(?:\s+Each)?|\d+(?:st|nd|rd|th)[- ]level)\s*[:(]/i.test(prevClean);
  if (!prevEnded) return null;

  // Never split spell list frequency lines or numbered roll table rows ("1–4.", "5–6.") as separate entries.
  const stripped = stripInlineMd(line);
  if (SUB_LABEL_RE.test(stripped) || /^\d/.test(stripped)) return null;

  const plain = /^([A-Z][A-Za-z0-9'’/, -]{0,55}(?:\s*\([^)]{1,45}\))?)\.(?:\s+([\s\S]+))?$/.exec(line);
  if (!plain) return null;
  const candidate = stripInlineMd(plain[1]).trim();
  const body = (plain[2] ?? '').trim();

  if (SUB_LABEL_RE.test(candidate)) return null;
  // Reject ordinary sentences masquerading as names (too many lowercase words or ending in common prose words).
  const withoutParen = candidate.replace(/\s*\([^)]*\)$/, '').trim();
  const words = withoutParen.split(/\s+/);
  if (words.length > 7) return null;
  const connectors = new Set('a an and at by for from in of on or the to with'.split(' '));
  const badWord = words.some((w, idx) => idx > 0 && !connectors.has(w.toLowerCase()) && !/^[A-Z0-9]/.test(w));
  if (badWord) return null;
  // Reject "The monster..." sentences accidentally matched as a short sentence.
  if (/^(?:The|It|If|When|While|Each|A|An|On|In|At|This|That|Any|No|One|Two|Three|Four)\s+[a-z]/.test(withoutParen)) return null;

  return { name: candidate, body };
}

function finalizeEntry({ name, lines }) {
  // Keep spell-list lines ("At Will:", "1/Day Each:", "Cantrips...", "1st level...") on their own newlines!
  const parts = [];
  for (const line of lines) {
    if (!line) continue;
    const clean = stripInlineMd(line);
    if (parts.length > 0 && /^(?:At Will|Cantrips|\d+\/Day(?:\s+Each)?|\d+(?:st|nd|rd|th)[- ]level)\s*[:(]/i.test(clean)) {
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
    const m = /^[\s,—-]*(?:plus\s+|and\s+)?(\d+)(?:\s*\((\d+d\d+)(?:\s*([+-])\s*(\d+))?\))?\s+(?:(\w+)\s+damage|damage\s+of\s+the\s+type\s+chosen\b)/i.exec(rest);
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
  const header = /\b(Melee\s+or\s+Ranged|Melee|Ranged)\s+(?:(Weapon|Spell)\s+)?Attack(?:\s+Roll)?:\s*([+-]?\d+)(?:\s*to\s+hit)?(?:\s*\([^)]+\))?,\s*([^.\n]+(?:\.[^.\n]*)?)/i.exec(clean);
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
  const attack = {
    kind,
    bonus,
    reach,
    range,
    damage,
    ...(chargeM && damage.some((d) => d.when === 'charge') ? { charge: Number(chargeM[1]) } : {}),
    ...(isSpellAttack ? { spell_attack: true } : {}),
  };

  // Detect if there is meaningful non-damage rider text (for unfinished reporting).
  // Versatile two-handed wording ("or 10 (1d10 + 4) slashing damage if used with two hands") isn't modeled as a rider.
  const hasUnmodeledRider = Boolean(
    extraTail
    && !/^if\s+the\s+attack\s+roll\s+had\s+Advantage\.?$/i.test(extraTail)
    && !/^or\s+\d+\s*\([^)]+\)\s+\w+\s+damage\s+if\s+used\s+with\s+two\s+hands/i.test(extraTail),
  );
  if (/^or\s+\d+\s*\([^)]+\)\s+\w+\s+damage\s+if\s+used\s+with\s+two\s+hands/i.test(extraTail)) {
    doubtful.push('Two-handed versatile attack damage was noted; the simulator uses the one-handed damage.');
  }

  return { attack, hasUnmodeledRider, extraTail };
}

/** Parses a 2024 or 2014 saving throw action (breath weapon, gaze, aura save, etc.) into `MonsterAction.save`. */
function parseSave(text, origin, { isTrait = false } = {}) {
  const clean = asciiDash(stripInlineMd(text));

  // 2024: "Dexterity Saving Throw: DC 15, each creature in a 30-foot Cone."
  let ability = null;
  let dc = null;
  const m2024 = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+Saving\s+Throw:\s*DC\s*(\d+)/i.exec(clean);
  if (m2024) {
    ability = ABILITY_MAP[m2024[1].toLowerCase()];
    dc = Number(m2024[2]);
  } else {
    // 2014: "must make a DC 15 Dexterity saving throw" / "must succeed on a DC 14 Constitution saving throw"
    const m2014 = /\bDC\s*(\d+)\s+(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+saving\s+throw\b/i.exec(clean);
    if (!m2014) return null;
    dc = Number(m2014[1]);
    ability = ABILITY_MAP[m2014[2].toLowerCase()];
  }

  // Area of effect (2024 and 2014 phrasings).
  let area = null;
  const area2024 = /(\d+)-foot(?:-radius|-long)?(?:,\s*(\d+)-foot-(wide|high))?\s+(Cone|Cube|Cylinder|Emanation|Line|Sphere)\b/i.exec(clean);
  if (area2024) {
    const shape = area2024[4].toLowerCase();
    area = {
      shape,
      size: Number(area2024[1]),
      width: area2024[3]?.toLowerCase() === 'wide' ? Number(area2024[2]) : 5,
      ...(area2024[3]?.toLowerCase() === 'high' ? { height: Number(area2024[2]) } : {}),
    };
  } else {
    // 2014 line width phrasing: "60-foot line that is 5 feet wide" or "line that is 60 feet long and 5 feet wide"
    const line2014 = /\bline\s+that\s+is\s+(\d+)\s+feet\s+long\s+and\s+(\d+)\s+feet\s+wide\b/i.exec(clean);
    if (line2014) {
      area = { shape: 'line', size: Number(line2014[1]), width: Number(line2014[2]) };
    }
  }
  // Check 2014 trailing line width: "60-foot line that is 10 feet wide"
  if (area?.shape === 'line') {
    const extraW = /\bline\s+that\s+is\s+(\d+)\s+feet\s+wide\b/i.exec(clean);
    if (extraW) area.width = Number(extraW[1]);
  }
  // Check trait turn_start aura phrasing: "any creature that starts its turn within 20 feet"
  if (!area && isTrait) {
    const auraWithin = /\bstarts?\s+its\s+turn\s+within\s+(\d+)\s+feet\b/i.exec(clean);
    if (auraWithin) area = { shape: 'emanation', size: Number(auraWithin[1]), width: 5 };
  }

  // Range: "within 90 feet" / "range 120 feet" (but not a Cone/Line from self without a target point).
  let range = null;
  const preFailure = clean.split(/\bFailure:|\bFirst Failed Save:/i)[0];
  const pointWithin = /\b(?:centered\s+on\s+a\s+point|point)[^.]{0,50}?\bwithin\s+(\d+)\s+feet\b/i.exec(preFailure);
  const creatureWithin = /\bwithin\s+(\d+)\s+feet\b/i.exec(preFailure);
  if (pointWithin) {
    range = Number(pointWithin[1]);
  } else if (creatureWithin && !(area?.shape === 'emanation' && area.size === Number(creatureWithin[1]))) {
    if (!area || area.shape === 'sphere' || area.shape === 'cube' || area.shape === 'cylinder') {
      range = Number(creatureWithin[1]);
    }
  } else if (!area && /\bin\s+the\s+[\w\s'-]+'s\s+space\b/i.test(preFailure)) {
    range = 0;
  }

  // Damage on failure.
  let damage = [];
  const failM = /\b(?:First Failed Save|First Failure|Failure):\s*/i.exec(clean);
  if (failM) {
    const failBody = clean.slice(failM.index + failM[0].length);
    damage = parseDamageList(failBody, origin).damage;
    if (!damage.length) {
      // Fallback: "Otherwise, the target takes 18 (4d8) Psychic damage."
      const otherwise = /\b(?:Otherwise,\s+the\s+target\s+takes|It\s+otherwise\s+takes)\s+/i.exec(failBody);
      if (otherwise) damage = parseDamageList(failBody.slice(otherwise.index + otherwise[0].length), origin).damage;
    }
  } else {
    // 2014: "taking 28 (8d6) fire damage on a failed save" / "takes 14 (4d6) poison damage"
    const take2014 = /\b(?:taking|takes)\s+(\d+(?:\s*\(\d+d\d+(?:\s*[+-]\s*\d+)?\))?\s+\w+\s+damage(?:\s+(?:plus|and)\s+\d+(?:\s*\(\d+d\d+(?:\s*[+-]\s*\d+)?\))?\s+\w+\s+damage)*)/i.exec(clean);
    if (take2014) {
      damage = parseDamageList(take2014[1], origin).damage;
    }
  }

  // Half damage on success?
  const on_success = /\bSuccess:\s*Half\s+damage\b|\bhalf\s+as\s+much\s+damage\s+on\s+a\s+successful\b/i.test(clean)
    ? 'half'
    : 'none';

  // Conditions inflicted on initial failure (stop before secondary-save escalations or Success).
  const conditions = [];
  const failSection = (failM ? clean.slice(failM.index + failM[0].length) : clean)
    .split(/\bSecond Failed Save:|\bSecond Failure:|\bFailure by \d+ or More:|\bSuccess:|\bFailure or Success:|\bOn a second failed save\b|\bIf the target fails\b|\bIf the save fails by\b|\bWhile (?:Restrained|Incapacitated|Poisoned) in this way, the target repeats\b/i)[0];
  // 2024: "has the Frightened condition", "has the Prone and Grappled conditions", "target is cursed"
  for (const m of failSection.matchAll(/\bhas\s+the\s+([A-Za-z]+)(?:\s+and\s+([A-Za-z]+))?\s+conditions?\b/gi)) {
    for (const raw of [m[1], m[2]]) {
      const c = raw?.toLowerCase();
      if (c && SAVE_CONDITIONS.has(c) && !conditions.includes(c)) conditions.push(c);
    }
  }
  if (/\b(?:target|creature)\s+is\s+cursed\b/i.test(failSection) && !conditions.includes('cursed')) {
    conditions.push('cursed');
  }
  // 2014: "is frightened", "is paralyzed", "becomes poisoned", "knocked prone", "falls prone"
  if (!conditions.length) {
    for (const cond of CONDITIONS) {
      const re = new RegExp(`\\b(?:is|becomes?|falls?|knocked|pushed\\s+\\d+\\s+feet\\s+and\\s+knocked)\\s+${cond}\\b`, 'i');
      if (re.test(failSection) && !conditions.includes(cond)) conditions.push(cond);
    }
  }

  return {
    ability,
    dc,
    damage,
    on_success,
    conditions,
    area,
    range,
  };
}

/**
 * Parses a Spellcasting / Innate Spellcasting / single-spell entry into `MonsterAction.casts`.
 * `baseCast` is the monster's primary Spellcasting block (for "using the same spellcasting ability as Spellcasting").
 */
function parseCasts(entryName, text, spellMap, baseCast, doubtful, unfinished, section) {
  const clean = asciiDash(stripInlineMd(text));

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
  const groupRe = /(?:^|\n)\s*(At\s+Will|Cantrips\s*\(at\s+will\)|(\d+)\/Day(?:\s+Each)?|(\d+)(?:st|nd|rd|th)[- ]level\s*\((\d+)\s+slots?\))\s*:\s*([^\n]+)/gi;
  const groups = [...clean.matchAll(groupRe)];
  if (groups.length > 0) {
    let converted2014Slots = false;
    for (const g of groups) {
      const label = g[1];
      let per_day = null;
      let level = null;
      if (g[2]) per_day = Number(g[2]);
      else if (g[3] && g[4]) {
        per_day = Number(g[4]);
        level = Number(g[3]);
        converted2014Slots = true;
      }
      const rawItems = splitTopLevel(g[5], /,/);
      for (const rawItem of rawItems) {
        const parsed = parseOneSpellItem(rawItem, spellMap, per_day, level);
        if (!parsed) continue;
        if (parsed.unknown) {
          unknownSpells.push(parsed.unknown);
        } else {
          spells.push(parsed.entry);
        }
      }
    }
    if (converted2014Slots) {
      doubtful.push(`${entryName}: converted 2014 spell slots into per-day casts because the 2024 simulator tracks monster spells per day.`);
    }
  } else {
    // Mode 2: Inline cast ("casts _Counterspell_ or _Shield_", "uses Spellcasting to cast _Guiding Bolt_ (level 2 version)", "casts _Invisibility_ on itself")
    const castClause = /\bcasts?\s+(?:the\s+)?(.+?)(?:\s+in\s+response\b|\s+spell\b|,\s*(?:requiring|using|and\s+it\s+can)\b|\.|$)/i.exec(clean);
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
    out.save = traitSave;
    if (/\bdies\b|\breduced\s+to\s+0\s+Hit\s+Points\b/i.test(cleanText)) out.trigger = 'death';
    else if (/\bstarts?\s+its\s+turn\b/i.test(cleanText)) out.trigger = 'turn_start';
    else if (/\bat\s+the\s+end\s+of\s+the\s+[\w\s'-]+'s\s+turn\b/i.test(cleanText)) out.trigger = 'own_turn_end';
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
  const parryM = /\badds?\s+(\d+)\s+to\s+its\s+AC\s+against\s+that\s+attack\b/i.exec(clean);
  if (parryM && /\bmelee\s+attack\b/i.test(clean)) {
    out.parry = Number(parryM[1]);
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

/** Checks whether an ability entry has a working mechanical field. */
function isWorkingAction(entry) {
  if (entry.attacks?.length) return true;
  return WORKING_KEYS.some((key) => {
    const val = entry[key];
    return Array.isArray(val) ? val.length > 0 : Boolean(val);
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
 * }}
 */
export function readStatBlock(rawText, catalog = {}) {
  const read = [];
  const doubtful = [];
  const unfinished = [];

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
  const { name, sizeLine, headerLines, sections } = splitDocument(normalized);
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
    }
  }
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
  if (!Object.keys(speed).length && !speed_note) doubtful.push('Could not find Speed.');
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
  const rawTraits = splitEntries(sections.traits).entries;
  const rawActions = splitEntries(sections.actions).entries;
  const rawBonus = splitEntries(sections.bonus_actions).entries;
  const rawReactions = splitEntries(sections.reactions).entries;
  const rawLegendary = splitEntries(sections.legendary_actions, true);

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
    }
  }

  // Parse Traits first (also catches Legendary Resistance).
  let legendary_resistance = null;
  const traits = rawTraits.map((raw) => {
    const { name: entryName, recharge, per_day, legRes } = parseEntryModifiers(raw.name, 'traits');
    if (legRes) legendary_resistance = legRes;
    const mech = parseTraitMechanics({ name: entryName, text: raw.text }, origin);
    if (/^Draconic Origin$/i.test(entryName) && origin) mech.origin = origin;
    const entry = {
      name: entryName,
      text: raw.text,
      ...(recharge ? { recharge } : {}),
      ...(per_day ? { per_day } : {}),
      ...mech,
    };
    if (!isWorkingAction(entry) && !NON_COMBAT_TRAIT.test(entry.name)) {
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
      if (parsedAttack.hasUnmodeledRider) {
        unfinished.push({
          name: `${entryName} (extra hit effect)`,
          section: 'actions',
          reason: `Attack deals damage, but extra text wasn't modeled: ${parsedAttack.extraTail}`,
        });
      }
      return entry;
    }

    const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'actions');
    if (parsedCasts) {
      entry.casts = parsedCasts;
      if (!baseCast && /^(?:Innate\s+)?Spellcasting\b/i.test(entryName)) baseCast = parsedCasts;
      return entry;
    }

    const parsedSave = parseSave(raw.text, origin);
    if (parsedSave) {
      entry.save = parsedSave;
      return entry;
    }

    if (!/^Multiattack\b/i.test(entryName) && !QUICK_ACTION.test(raw.text)) {
      unfinished.push({ name: entryName, section: 'actions', reason: 'Action is kept as text only.' });
    }
    return entry;
  });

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
      return entry;
    }
    const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'bonus_actions');
    if (parsedCasts) {
      entry.casts = parsedCasts;
      return entry;
    }
    const parsedSave = parseSave(raw.text, origin);
    if (parsedSave) {
      entry.save = parsedSave;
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
    const mech = parseReactionMechanics({ name: entryName, text: raw.text });
    const entry = {
      name: entryName,
      text: raw.text,
      ...(recharge ? { recharge } : {}),
      ...(per_day ? { per_day } : {}),
      ...mech,
    };
    if (!entry.parry && !entry.redirect) {
      const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'reactions');
      if (parsedCasts) entry.casts = parsedCasts;
      else {
        const parsedSave = parseSave(raw.text, origin);
        if (parsedSave) entry.save = parsedSave;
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
    };
    if (costs && costs > 1) {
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
      }
    }
    if (!entry.attacks?.length && !entry.uses) {
      const parsedCasts = parseCasts(entryName, raw.text, spellMap, baseCast, doubtful, unfinished, 'legendary_actions');
      if (parsedCasts) entry.casts = parsedCasts;
      else {
        const parsedSave = parseSave(raw.text, origin);
        if (parsedSave) entry.save = parsedSave;
      }
    }
    unfinished.push({ name: entryName, section: 'legendary_actions', reason: 'Legendary Actions are kept as text and reported as unfinished in quick fights.' });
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

    const ways = readMultiattack(multiEntry.text, attackNames, 'same', headsHint);
    if (ways && ways.length > 0) {
      multiattack = ways[0].length;
    } else {
      doubtful.push(`Multiattack text couldn't be read cleanly: "${multiEntry.text}"`);
      unfinished.push({ name: 'Multiattack', section: 'actions', reason: 'Multiattack phrasing could not be parsed automatically.' });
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
    && (Object.keys(speed).length > 0 || speed_note)
    && missingAbilities.length === 0
    && crInfo !== null,
  );

  if (!hasCore) {
    return {
      ok: false,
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
