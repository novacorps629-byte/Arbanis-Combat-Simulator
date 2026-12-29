// Moments between a fight's steps when someone may react, such as a creature about to leave a
// reach. The fight stops, asks everyone with a matching Reaction in turn, and then carries on.
//
// What is still to be done is a stack in the state, `asking`, as plain JSON:
//
//   { moment, queue, then }   ask those in `queue` about `moment`, first to last, then do `then`
//   { queue: [], then }       just do `then`
//
// The top of the stack comes first, so a Reaction can be answered by another one: an Opportunity
// Attack stops for its own moments before the move it interrupted goes on. Choices in the middle
// of a roll are the engine's own (`pending`), and come before anything here.
//
// This file knows nothing about any one rule. A rule adds itself in its own file, with
// addReaction and addTask, and fight.js imports that file.

import { currentCombatant } from '../../engine/dist/index.js';

const reactions = [];
const tasks = new Map();
const afterwards = [];

/**
 * Adds something to look at after every action on the engine, such as a free move that comes with
 * it. What it asks about last is asked first.
 * @param {(work, done: { action: object, events: object[], before: object }) => void} step `before`
 *   is the state from before the action
 */
export const addAfter = (step) => afterwards.push(step);
export const lookAfter = (work, done) => { for (const step of afterwards) step(work, done); };

/**
 * Adds something a creature can do at a moment.
 * @param {object} reaction
 * @param {string} reaction.id
 * @param {string} reaction.moment the kind of moment it answers
 * @param {(state, who: string, moment: object) => { id: string, label: string }[]} reaction.choices
 *   the ways this creature can use it now, or none. It is asked again when the creature's turn to
 *   answer comes, and once more after each use, so a use must leave fewer choices than before
 *   (by spending its Reaction, for example). Extra fields are passed on with the option.
 * @param {(work, who: string, moment: object, choice: string, how: object) => void} reaction.take does
 *   it. `how` has what was changed of it, as the choice's `choose` allows: its `area` or `targets`
 * @param {(state, who: string, moment: object, choice: string, how: object) => string|null} [reaction.refuses]
 *   why it can't be changed like that. Without it, nothing can be changed
 */
export function addReaction(reaction) {
  if (reactions.some(({ id }) => id === reaction.id)) throw new Error(`There are two Reactions called "${reaction.id}".`);
  reactions.push(reaction);
}

/** Adds a way to carry on: `run(work, then)` is called for a `then` of this kind. */
export function addTask(kind, run) {
  if (tasks.has(kind)) throw new Error(`There are two tasks called "${kind}".`);
  tasks.set(kind, run);
}

function choicesOf(state, who, moment) {
  // A summoned creature that drops is gone from the fight at once. Killed by whoever was asked first,
  // it sets off nothing more with its step, and it answers nothing itself.
  const isHere = (id) => state.encounter.combatants.some((c) => c.id === id);
  if (![who, moment.mover, moment.who].every((id) => id === undefined || isHere(id))) return [];
  return reactions
    .filter((reaction) => reaction.moment === moment.kind)
    .flatMap((reaction) =>
      reaction.choices(state, who, moment).map((choice) => ({ ...choice, id: `${reaction.id}:${choice.id}`, choice: choice.id, reaction })),
    );
}

/** The last answer of question() for each thing being asked. It is wanted several times a choice. */
const asked = new WeakMap();

/** What is being asked now: `{ who, moment, choices }`, or null when nothing is. */
export function question(state) {
  const top = state.asking.at(-1);
  if (!top?.queue.length) return null;
  const { encounter, characters } = state;
  const known = asked.get(top);
  if (known?.encounter === encounter && known.characters === characters) return known.answer;
  const [who] = top.queue;
  const answer = { who, moment: top.moment, choices: choicesOf(state, who, top.moment) };
  asked.set(top, { encounter, characters, answer });
  return answer;
}

/** Whether anyone would be asked about this moment. */
export const wouldAsk = (state, moment) => queueFor(state, moment).length > 0;

/** Everyone who could react now, in initiative order from the creature whose turn it is. */
function queueFor(state, moment) {
  const { order } = state.encounter;
  const first = Math.max(0, order.indexOf(currentCombatant(state.encounter)?.id));
  return [...order.slice(first), ...order.slice(0, first)].filter((who) => choicesOf(state, who, moment).length);
}

/**
 * Asks about a moment, and does `then` afterwards. Both must be plain JSON.
 * @param {object} work what an option is changing: its `state`, and act() to run the engine
 */
export function ask(work, moment, then) {
  work.state.asking = [...work.state.asking, { moment, queue: queueFor(work.state, moment), then }];
}

/** Why the answer can't be this one, or null. */
export function answerRefusal(state, used, how) {
  const { who, moment, choices } = question(state);
  const chosen = choices.find(({ id }) => id === used);
  if (!chosen) return used === null ? null : `"${used}" isn't one of the choices.`;
  const { choose = {}, reaction, choice } = chosen;
  const wrong = Object.keys(how).find((key) => !Object.hasOwn(choose, key));
  if (wrong) return `An answer can't set "${wrong}".`;
  return Object.keys(how).length ? reaction.refuses?.(state, who, moment, choice, how) ?? null : null;
}

/** Changes the moment that is being asked about: a Reaction notes there that it has been used. */
export function noteOnMoment(work, more) {
  const top = work.state.asking.at(-1);
  replaceTop(work.state, { ...top, moment: { ...top.moment, ...more } });
}

/** Does `then` once everything added to the stack after it is done. */
export function doNext(work, then) {
  work.state.asking = [...work.state.asking, { queue: [], then }];
}

const replaceTop = (state, top) => {
  state.asking = [...state.asking.slice(0, -1), top];
};

/**
 * Takes the answer of the creature that is being asked.
 * @param {string|null} used the id of a choice from question(), or null to do nothing
 * @param {object} [how] what was changed of it
 */
export function answer(work, used, how = {}) {
  const { who, moment, choices } = question(work.state);
  const chosen = choices.find(({ id }) => id === used);
  if (!chosen) {
    const top = work.state.asking.at(-1);
    replaceTop(work.state, { ...top, queue: top.queue.slice(1) });
    return;
  }
  chosen.reaction.take(work, who, moment, chosen.choice, how);
}

/** Goes on until someone has to choose, or nothing is left to do. */
export function carryOn(work) {
  const { state } = work;
  while (state.asking.length && !state.over && !state.encounter.pending) {
    const top = state.asking.at(-1);
    if (top.queue.length) {
      if (question(state).choices.length) return;
      replaceTop(state, { ...top, queue: top.queue.slice(1) });
      continue;
    }
    state.asking = state.asking.slice(0, -1);
    const run = tasks.get(top.then.kind);
    if (!run) throw new Error(`Nothing knows how to go on with "${top.then.kind}".`);
    run(work, top.then);
  }
  if (state.over) state.asking = [];
}
