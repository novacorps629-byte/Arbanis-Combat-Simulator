// Reads dice text, such as "2d6+3", and rolls it.

import { rollDie } from './rng.js';

/** Every die size printed in SRD 5.2.1. The d3 appears in magic items, such as p. 215. */
export const DIE_SIZES = Object.freeze([3, 4, 6, 8, 10, 12, 20, 100]);

const MAX_DICE = 1000;

/**
 * Turns dice text into its parts. "2d6+3" becomes
 * { groups: [{ sign: 1, count: 2, sides: 6 }], modifier: 3 }.
 * Several groups ("1d8+2d6"), subtraction, spaces and the SRD's long minus sign all work.
 * Bad text throws an error that says what is wrong in plain words.
 */
export function parseDice(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new SyntaxError('Dice must be written as text, such as "2d6+3".');
  }
  const bad = (why) => new SyntaxError(`Can't read the dice "${text}": ${why}`);

  const groups = [];
  let modifier = 0;
  // Split in front of each sign, so every piece after the first starts with one.
  const pieces = text.trim().replaceAll('\u2212', '-').split(/(?=[+-])/);

  for (const piece of pieces) {
    const match = /^([+-]?)\s*(?:(\d*)d(\d+)|(\d+))\s*$/i.exec(piece);
    if (!match) throw bad('write it like "2d6+3".');
    const sign = match[1] === '-' ? -1 : 1;

    if (match[4] !== undefined) {
      modifier += sign * Number(match[4]);
      continue;
    }
    const count = match[2] === '' ? 1 : Number(match[2]);
    const sides = Number(match[3]);
    if (count < 1 || count > MAX_DICE) throw bad(`the number of dice must be from 1 to ${MAX_DICE}.`);
    if (!DIE_SIZES.includes(sides)) {
      throw bad(`there is no d${sides}. The dice are ${DIE_SIZES.map((size) => `d${size}`).join(', ')}.`);
    }
    groups.push({ sign, count, sides });
  }

  if (!Number.isSafeInteger(modifier)) throw bad('the number added is too large.');
  return { groups, modifier };
}

/**
 * Rolls dice and shows the working, so the log can list every die.
 * @param {object} rng a generator from rng.js, which this changes
 * @param {string|object} dice dice text, or the result of parseDice
 * @returns {{ groups: { sign: number, sides: number, rolls: number[] }[], modifier: number, total: number }}
 */
export function rollDice(rng, dice) {
  const { groups, modifier } = typeof dice === 'string' ? parseDice(dice) : dice;
  let total = modifier;
  const rolled = groups.map(({ sign, count, sides }) => {
    const rolls = [];
    for (let i = 0; i < count; i++) {
      const roll = rollDie(rng, sides);
      rolls.push(roll);
      total += sign * roll;
    }
    return { sign, sides, rolls };
  });
  return { groups: rolled, modifier, total };
}
