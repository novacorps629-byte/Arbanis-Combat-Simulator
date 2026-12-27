// Checks on creatures that the engine's own format leaves out: numbers that can't be right, and
// numbers that don't match the creature's own text. Every one of the SRD's 330 creatures passes.

import { parseDice } from '../core/dice.js';
import { readMultiattack } from '../rules/multiattack.js';
import { HALF_ON_SUCCESS, readArea } from '../rules/stat-block-effects.js';

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const LISTS = ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions'];
const SIZES = ['Tiny', 'Small', 'Medium', 'Medium or Small', 'Large', 'Huge', 'Gargantuan'];
const CR = /^(0|1\/8|1\/4|1\/2|[1-9]|[12]\d|30)$/;

const modifier = (score) => Math.floor((score - 10) / 2);
const signed = (n) => (n < 0 ? `-${-n}` : `+${n}`);
/** A text with plain minus signs, without its marks for italics, and with "ft." for "feet" where three attacks have that. */
const plainText = (text) => text.replace(/\s+/g, ' ').replace(/[\u2212\u2013]/g, '-').replace(/[_*]/g, '').replace(/\bmagical (?=\w+ damage)/g, '').replace(/(reach|range) ([\d/]+) feet/, '$1 $2 ft.');
const SAVES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const AREA = /(\d+)-foot(?:-radius|-long)?(?:, \d+-foot-(?:high|wide))? (Sphere|Cylinder|Cone|Cube|Line|Emanation)/i;

/** The average of dice text, not rounded. Throws in plain words when the text is wrong. */
function average(text) {
  const { groups, modifier: added } = parseDice(text);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, added);
}

/** Problems with one creature, in plain words. `hasSpell(id)` says whether a spell exists. */
export function checkCreature(creature, hasSpell) {
  const problems = [];
  const range = (name, value, min, max) => {
    if (value < min || value > max) {
      problems.push(`"${name}" is ${value}, which can't be right. It should be from ${min} to ${max}.`);
    }
  };
  /** The dice's average, or null (and a problem) when they can't be read. */
  const averageOf = (name, dice) => {
    try {
      return average(dice);
    } catch (error) {
      problems.push(`${name}: ${error.message}`);
      return null;
    }
  };

  if (!SIZES.includes(creature.size)) {
    problems.push(`"size" is "${creature.size}". The sizes are ${SIZES.join(', ')}.`);
  }
  range('armor_class', creature.armor_class, 5, 30);
  range('hit_points', creature.hit_points, 1, 1000);
  if (creature.hit_dice !== null) {
    const points = averageOf('"hit_dice"', creature.hit_dice);
    if (points !== null && Math.floor(points) !== creature.hit_points) {
      problems.push(
        `"hit_points" is ${creature.hit_points}, but "hit_dice" ${creature.hit_dice} averages ${Math.floor(points)}.`,
      );
    }
  }
  for (const [way, feet] of Object.entries(creature.speed)) {
    range(`speed, ${way}`, feet, 0, 200);
    if (feet % 5 !== 0) problems.push(`"speed, ${way}" is ${feet}. Speeds go in steps of 5 feet.`);
  }

  const bonus = creature.proficiency_bonus;
  if (!CR.test(creature.cr)) {
    problems.push(`"cr" is "${creature.cr}". It should be 0, 1/8, 1/4, 1/2, or a whole number up to 30.`);
  } else {
    // SRD 5.2.1 p. 256: the Proficiency Bonus follows from the Challenge Rating.
    const rating = creature.cr.includes('/') ? 0 : Number(creature.cr);
    const right = 2 + Math.max(0, Math.floor((rating - 1) / 4));
    // A stat block made from a character goes by that character's level instead (P38).
    const level = creature.as_level;
    if (level) {
      const own = 2 + Math.floor((level - 1) / 4);
      if (bonus !== own) problems.push(`"proficiency_bonus" is ${bonus}, but level ${level} gives ${own}.`);
    } else if (bonus !== right) problems.push(`"proficiency_bonus" is ${bonus}, but CR ${creature.cr} gives ${right}.`);
  }
  // Its own Aura of Protection is in its saves (P38).
  const aura = creature.traits.find(({ save_aura: rule }) => rule)?.save_aura.bonus ?? 0;
  for (const ability of ABILITIES) {
    const score = creature.abilities[ability];
    range(`abilities, ${ability}`, score, 1, 30);
    const plain = modifier(score);
    const save = creature.saving_throws[ability] - aura;
    if (save !== plain && save !== plain + bonus) {
      problems.push(
        `"saving_throws, ${ability}" is ${signed(save)}. A score of ${score} gives ${signed(plain)}, or ${signed(plain + bonus)} with proficiency.`,
      );
    }
  }
  const wisdom = modifier(creature.abilities.wis);
  // A Weird Sister adds her Proficiency Bonus to it (P38).
  const observes = creature.traits.some(({ name }) => name === 'Uncanny Observation') ? bonus : 0;
  const passive = 10 + (creature.skills.perception ?? wisdom) + observes;
  if (creature.passive_perception !== passive) {
    problems.push(`"passive_perception" is ${creature.passive_perception}, but Perception gives ${passive}.`);
  }

  // The damage type its Draconic Origin gives it, if it has one.
  const origin = creature.traits.find((trait) => trait.origin)?.origin;
  for (const list of LISTS) {
    for (const action of creature[list]) checkAction(action, averageOf, hasSpell, problems, origin);
  }
  problems.push(...wrongMultiattack(creature));
  return problems;
}

/** "multiattack" counts the attacks of the Multiattack action, so both have to be there and agree. */
function wrongMultiattack({ actions, multiattack, source }) {
  const text = actions.find(({ name }) => name.startsWith('Multiattack'))?.text;
  if (!text) return multiattack === null ? [] : [`"multiattack" is ${multiattack}, but there is no action called Multiattack.`];
  // A pasted creature's Multiattack that can't be read: its results say that it doesn't work.
  if (multiattack === null && source === 'pasted' && !readMultiattack(text, actions.filter(({ attack }) => attack).map(({ name }) => name.replace(/ \(.*\)$/, '')))) return [];
  if (multiattack === null) return ['It has a Multiattack, but "multiattack" doesn\'t say how many attacks that is, so it would make one.'];
  const attacks = actions.filter(({ attack }) => attack).map(({ name }) => name.replace(/ \(.*\)$/, ''));
  const ways = readMultiattack(text, attacks, 'same', multiattack);
  if (!ways) return ['Multiattack: its text can\'t be read, so it wouldn\'t limit which attacks are made. Write it like "The bear makes one Bite attack and two Claw attacks."'];
  const counts = [...new Set(ways.map((way) => way.length))];
  return counts.includes(multiattack) ? [] : [`"multiattack" is ${multiattack}, but the text of its Multiattack gives ${counts.join(' or ')}.`];
}

/** The damage a text deals first, such as "10 (2d6 + 3) Piercing damage plus 3 (1d6) Fire damage", part by part. */
function damageIn(text) {
  const parts = [];
  // The mimic's Bite deals more to those it grapples: "7 (1d8 + 3) Piercing damage-or 12 (2d8 + 3) ...-plus".
  let left = text.replace(/\u2014or [^\u2014]*\u2014/, ' ');
  for (let found; (found = /^[, ]*(?:plus )?(\d+)(?: \((\d+d\d+)(?:\s*([+-])\s*(\d+))?\))? (\w+) damage(?: if the attack roll had Advantage)?/i.exec(left));) {
    const [all, average, dice, sign, added, type] = found;
    parts.push({ average: Number(average), dice: dice ?? null, bonus: Number(`${sign ?? ''}${added ?? 0}`), type: type.toLowerCase() });
    left = left.slice(all.length);
  }
  return parts;
}

function checkAction(action, averageOf, hasSpell, problems, origin) {
  const text = plainText(action.text);
  const mustSay = (words, what, flags = '') => {
    // Whole numbers only: "+1" isn't what "+10" says.
    const [before, after] = [/^\d/.test(words) ? '(?<!\\d)' : '', /\d$/.test(words) ? '(?!\\d)' : ''];
    const exact = new RegExp(before + words.replace(/[^\w\s]/g, '\\$&') + after, flags);
    if (!exact.test(text)) problems.push(`${action.name}: ${what} "${words}", but its text doesn't say that.`);
  };
  /** The damage its text deals has to be the damage here, with nothing left out. */
  const mustDeal = (damage, after) => {
    const [before] = after.exec(text) ?? [];
    if (!before) return;
    const key = ({ average: middle, dice, bonus, type }) => `${middle}${dice ? ` (${dice}${bonus ? ` ${bonus < 0 ? '-' : '+'} ${Math.abs(bonus)}` : ''})` : ''} ${type}`;
    const here = damage.map(key);
    for (const part of damageIn(text.slice(text.indexOf(before) + before.length))) {
      const at = here.indexOf(key(part));
      if (at < 0) problems.push(`${action.name}: its text deals ${key(part)} damage, which is missing here.`);
      else here.splice(at, 1);
    }
    // What it deals in its place, or on top of it, in a certain case: "or 6 (1d8 + 2) Piercing damage if
    // the target is Bloodied", "the target takes an extra 3 (1d6) Slashing damage".
    for (const [, average, dice, sign, added, type] of text.matchAll(/(?:, |\u2014)or (\d+)(?: \((\d+d\d+)(?: ([+-]) (\d+))?\))? (\w+) damage if (?!used with two hands)/g)) {
      const part = key({ average, dice, bonus: Number(`${sign ?? ''}${added ?? 0}`), type: type.toLowerCase() });
      if (!damage.some((one) => one.when && key(one) === part)) problems.push(`${action.name}: its text deals ${part} damage in a certain case, which is missing here.`);
    }
    // The half-dragon's own type is chosen for its Draconic Origin trait.
    for (const [said] of text.matchAll(/\d+ \(\d+d\d+\)(?= damage of the type chosen)/g)) {
      if (!damage.some((one) => key(one).startsWith(`${said} `))) problems.push(`${action.name}: its text deals ${said} damage of the chosen type, which is missing here.`);
    }
    for (const [, average, dice, type] of text.matchAll(/target takes an extra (\d+) \((\d+d\d+)\) (\w+) damage/g)) {
      const part = key({ average, dice, bonus: 0, type: type.toLowerCase() });
      if (!damage.some((one) => one.when && key(one) === part)) problems.push(`${action.name}: its text deals an extra ${part} damage in a certain case, which is missing here.`);
    }
  };
  const { attack, save, aura, casts } = action;
  if (attack) {
    mustSay(signed(attack.bonus), 'the attack bonus is');
    if (attack.reach !== null) mustSay(`reach ${attack.reach} ft`, 'the attack has');
    if (attack.range !== null) mustSay(`range ${attack.range} ft`, 'the attack has');
    for (const way of ['reach', 'range']) {
      const said = new RegExp(`Attack(?: Roll)?:[^:]*\\b${way} ([\\d/]+) ft`).exec(text);
      if (said && attack[way] === null) problems.push(`${action.name}: its text says "${way} ${said[1]} ft.", but "${way}" is missing.`);
    }
    mustDeal(attack.damage, /Hit(?: or Miss)?:\s*/);
  } else if (/Attack Roll:/.test(text)) {
    problems.push(`${action.name}: its text has an attack roll, but "attack" is missing, so it can't be used.`);
  }
  if (save) {
    mustSay(`DC ${save.dc}`, 'the save is');
    mustSay(`${SAVES[save.ability]}${save.or ? ` or ${SAVES[save.or]}` : ''} Saving Throw`, 'the save is a', 'i');
    mustDeal(save.damage, /Failure:\s*/);
    // "If the target has 20 Hit Points or fewer, ... Otherwise, the target takes 18 (4d8) Psychic damage."
    mustDeal(save.damage, /Otherwise, the target takes |It otherwise takes /);
    const half = HALF_ON_SUCCESS.test(text);
    if (half !== (save.on_success === 'half')) {
      problems.push(`${action.name}: a successful save ${half ? 'halves the damage in its text, but not here' : 'halves the damage here, but not in its text'}.`);
    }
    const written = readArea(text);
    const [, feet, shape] = AREA.exec(text) ?? [null, written?.size, written?.shape];
    // "any creature that starts its turn within 20 feet of the mouther": an aura all the same.
    // The 2014 rules write "each creature within 10 feet of the oracle".
    const within = save.area?.shape === 'emanation' && !shape && new RegExp(`\\bwithin ${save.area.size} feet`).test(text);
    if (save.area && !within && (save.area.shape !== shape?.toLowerCase() || save.area.size !== Number(feet))) {
      problems.push(`${action.name}: the area is a ${save.area.size}-foot ${save.area.shape}, but its text ${shape ? `says ${feet}-foot ${shape}` : 'has no area'}.`);
    }
  }
  for (const part of [attack, save, aura]) {
    for (const damage of part?.damage ?? []) {
      const type = damage.type[0].toUpperCase() + damage.type.slice(1);
      if (damage.dice === null) {
        mustSay(`${damage.average} ${type}`, 'the damage is', 'i');
        continue;
      }
      const added = damage.bonus === 0 ? '' : ` ${damage.bonus < 0 ? '-' : '+'} ${Math.abs(damage.bonus)}`;
      const middle = averageOf(`${action.name}, damage`, damage.dice);
      if (middle === null) continue;
      const right = Math.max(1, Math.floor(middle + damage.bonus));
      if (damage.average !== right) {
        problems.push(`${action.name}: the damage average is ${damage.average}, but ${damage.dice}${added} averages ${right}.`);
      }
      // The half-dragon's own type: "7 (2d6) damage of the type chosen for the Draconic Origin trait".
      const chosen = damage.type === origin && text.includes(`${damage.average} (${damage.dice}${added}) damage of the type chosen`);
      const compactAdded = damage.bonus === 0 ? '' : `${damage.bonus < 0 ? '-' : '+'}${Math.abs(damage.bonus)}`;
      const matchesCompact = compactAdded && new RegExp(`(?<!\\d)${damage.average} \\(${damage.dice}${compactAdded.replace(/[+-]/g, '\\$&')}\\) ${type}`, 'i').test(text);
      if (!chosen && !matchesCompact) mustSay(`${damage.average} (${damage.dice}${added}) ${type}`, 'the damage is', 'i');
    }
  }
  for (const { spell } of casts?.spells ?? []) {
    if (!hasSpell(spell)) problems.push(`${action.name}: there is no spell called "${spell}".`);
  }
}
