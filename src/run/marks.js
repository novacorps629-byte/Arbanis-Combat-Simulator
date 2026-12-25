// Turns that Allen marked on the replay page. The page gives them as text to paste. Each one becomes
// a file in test/ai/marks, with the fight as it stood at that moment and what should have happened in
// Allen's words. test/ai/marks.rules.js plays every one of them again, for good.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { whoDecides } from '../rules/fight.js';
import { playPlan } from './day.js';
import { contentFor, preparePlan, seedOf } from './fight.js';
import { listing, slug } from './names.js';
import { fingerprint } from './page.js';

export const MARKS = fileURLToPath(new URL('../../test/ai/marks/', import.meta.url));
/** What the machine-readable line of the page's text starts with. */
export const START = 'arbanis-marks:';

/** The marks in some text: { fights: [reference], marks: [{ fight, part, event, turn, who, round, says }] }. */
export function readMarks(text) {
  const found = [];
  for (let at = text.indexOf(START); at >= 0; at = text.indexOf(START, at + 1)) {
    const line = text.slice(at + START.length).split('\n')[0].trim();
    let data;
    try {
      data = JSON.parse(line);
    } catch {
      throw new Error(`The line that starts with "${START}" is cut off or changed. Copy the marks from the page again.`);
    }
    if (!Array.isArray(data.fights) || !Array.isArray(data.marks) || data.marks.some(({ fight }) => !data.fights[fight])) throw new Error(`The line that starts with "${START}" isn't one that the replay page made.`);
    found.push(data);
  }
  if (!found.length) throw new Error(`There are no marks in this text. The page's "Copy my marks" button gives a line that starts with "${START}".`);
  return found;
}

/** The plan of a fight, made again from what a mark says about it. */
function planOf(content, { id, kind, changes }) {
  const how = { set: [], add: [], without: [], kind };
  for (const change of changes) {
    const [, word, rest] = /^(add|without) (.*)$/.exec(change) ?? [];
    if (word) how[word].push(rest);
    else how.set.push(change);
  }
  return preparePlan(content, id, how);
}

/**
 * Plays the marked fights again and saves each marked moment.
 * @param {string} text what the page gave
 * @param {object} content from loadContent
 * @param {string} [folder]
 * @returns {{ file: string, says: string, isNew: boolean }[]}
 */
export function saveMarks(text, content, folder = MARKS) {
  const saved = [];
  for (const { fights, marks } of readMarks(text)) {
    for (const [i, reference] of fights.entries()) {
      const wanted = marks.filter(({ fight }) => fight === i);
      if (!wanted.length) continue;
      const plan = planOf(content, reference);
      const moments = new Map();
      const parts = playPlan(plan, contentFor(content, plan), seedOf(reference.seed, reference.fight), reference.tactics, (state, part) => {
        for (const mark of wanted) {
          // The choice itself, or the first one of the turn.
          const isIt = mark.event ? state.events + 1 === mark.event : !moments.has(mark) && state.events >= mark.turn;
          if (part === mark.part && isIt && whoDecides(state) === mark.who) moments.set(mark, state);
        }
      });
      if (fingerprint(parts) !== reference.events) {
        throw new Error(`${plan.name}, number ${reference.fight}, doesn't go the way it did on the page any more. The page came from simulator ${reference.simulator}. Save the marks with the code the page was made with.`);
      }
      for (const mark of wanted) {
        const state = moments.get(mark);
        if (!state) throw new Error(`${mark.who} had no choice to make at that moment in round ${mark.round}, so that mark can't be tested: "${mark.says}"`);
        const name = [reference.id, reference.seed, reference.fight, ...(reference.kind === 'day' ? [`part-${mark.part}`] : []), `round-${mark.round}`, mark.who, mark.event ? `choice-${mark.event}` : 'turn'].map(slug).join('-');
        const file = join(folder, `${name}.json`);
        const isNew = !existsSync(file);
        if (isNew) {
          mkdirSync(folder, { recursive: true });
          const { opening, ...position } = state;
          const data = {
            says: mark.says, who: mark.who, round: mark.round, whole: !mark.event, tactics: reference.tactics,
            from: { ...reference, part: mark.part, event: mark.event ?? mark.turn },
            // Whoever saves a mark writes these: how a test can tell that it goes right now.
            expect: null,
            profiles: plan.profiles, state: { ...position, opening: [] },
          };
          writeFileSync(file, `{\n${Object.entries(data).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')}\n}\n`);
        }
        saved.push({ file, says: mark.says, isNew });
      }
    }
  }
  return saved;
}

/** What a test may expect of a turn, or of one choice. Every part that is given has to hold. */
const EXPECT = {
  does: ({ ids }, starts) => starts.every((start) => ids.some((id) => id.startsWith(start))),
  doesOneOf: ({ ids }, starts) => starts.some((start) => ids.some((id) => id.startsWith(start))),
  never: ({ ids }, starts) => !starts.some((start) => ids.some((id) => id.startsWith(start))),
  first: ({ ids }, start) => ids.find((id) => !id.startsWith('move:'))?.startsWith(start) ?? false,
  endsIn: ({ at }, squares) => squares.includes(at),
  endsOutOf: ({ at }, squares) => !squares.includes(at),
};

/** What is wrong with an `expect`, in plain words, or null. */
export function checkExpect(expect) {
  if (!expect || !Object.keys(expect).length) return 'It has no "expect" yet, so nothing tests it.';
  const unknown = Object.keys(expect).filter((key) => !Object.hasOwn(EXPECT, key));
  if (unknown.length) return `"expect" can't have ${listing(unknown)}. It knows ${listing(Object.keys(EXPECT))}.`;
  const wrong = Object.entries(expect).filter(([key, value]) => (key === 'first' ? typeof value !== 'string' || !value : !Array.isArray(value) || !value.length || value.some((x) => typeof x !== 'string' || !x)));
  return wrong.length ? `${listing(wrong.map(([key]) => `"${key}"`))} should be ${wrong[0][0] === 'first' ? 'the start of an option\'s id' : 'a list of words'}.` : null;
}

/** Whether a turn went as expected. @param {{ ids: string[], at: string }} turn the ids of the options it took, and where it ended */
export const meets = (turn, expect) => Object.entries(expect).every(([key, value]) => EXPECT[key](turn, value));
