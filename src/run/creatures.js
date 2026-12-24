// Checks on creatures that the engine's own format leaves out: numbers that can't be right, and
// numbers that don't match the creature's own text. Every one of the SRD's 330 creatures passes.

import { parseDice } from '../core/dice.js';

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const LISTS = ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions'];
const SIZES = ['Tiny', 'Small', 'Medium', 'Medium or Small', 'Large', 'Huge', 'Gargantuan'];
const CR = /^(0|1\/8|1\/4|1\/2|[1-9]|[12]\d|30)$/;

const modifier = (score) => Math.floor((score - 10) / 2);
const signed = (n) => (n < 0 ? `-${-n}` : `+${n}`);
const plainMinus = (text) => text.replace(/[\u2212\u2013]/g, '-');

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
    if (bonus !== right) problems.push(`"proficiency_bonus" is ${bonus}, but CR ${creature.cr} gives ${right}.`);
  }
  for (const ability of ABILITIES) {
    const score = creature.abilities[ability];
    range(`abilities, ${ability}`, score, 1, 30);
    const plain = modifier(score);
    const save = creature.saving_throws[ability];
    if (save !== plain && save !== plain + bonus) {
      problems.push(
        `"saving_throws, ${ability}" is ${signed(save)}. A score of ${score} gives ${signed(plain)}, or ${signed(plain + bonus)} with proficiency.`,
      );
    }
  }
  const wisdom = modifier(creature.abilities.wis);
  const passive = 10 + (creature.skills.perception ?? wisdom);
  if (creature.passive_perception !== passive) {
    problems.push(`"passive_perception" is ${creature.passive_perception}, but Perception gives ${passive}.`);
  }

  for (const list of LISTS) {
    for (const action of creature[list]) checkAction(action, averageOf, hasSpell, problems);
  }
  return problems;
}

function checkAction(action, averageOf, hasSpell, problems) {
  const text = plainMinus(action.text);
  const mustSay = (words, what) => {
    // Whole numbers only: "+1" isn't what "+10" says.
    const [before, after] = [/^\d/.test(words) ? '(?<!\\d)' : '', /\d$/.test(words) ? '(?!\\d)' : ''];
    const exact = new RegExp(before + words.replace(/[^\w\s]/g, '\\$&') + after);
    if (!exact.test(text)) problems.push(`${action.name}: ${what} "${words}", but its text doesn't say that.`);
  };
  const { attack, save, aura, casts } = action;
  if (attack) {
    mustSay(signed(attack.bonus), 'the attack bonus is');
    if (attack.reach !== null) mustSay(`reach ${attack.reach} ft`, 'the attack has');
    if (attack.range !== null) mustSay(`range ${attack.range} ft`, 'the attack has');
  }
  if (save) mustSay(`DC ${save.dc}`, 'the save is');
  for (const part of [attack, save, aura]) {
    for (const damage of part?.damage ?? []) {
      if (damage.dice === null) continue;
      const added = damage.bonus === 0 ? '' : ` ${damage.bonus < 0 ? '-' : '+'} ${Math.abs(damage.bonus)}`;
      const middle = averageOf(`${action.name}, damage`, damage.dice);
      if (middle === null) continue;
      const right = Math.max(1, Math.floor(middle + damage.bonus));
      if (damage.average !== right) {
        problems.push(`${action.name}: the damage average is ${damage.average}, but ${damage.dice}${added} averages ${right}.`);
      }
      mustSay(`${damage.average} (${damage.dice}${added})`, 'the damage is');
    }
  }
  for (const { spell } of casts?.spells ?? []) {
    if (!hasSpell(spell)) problems.push(`${action.name}: there is no spell called "${spell}".`);
  }
}
