// Small fights for the tests of the rules and the log, and dice that show chosen faces.

import { readFileSync } from 'node:fs';
import { createCatalog } from '../../engine/dist/index.js';
import { srdPack } from '../../engine/dist/srd.js';
import { createRng, rollDie } from '../../src/core/rng.js';
import { applyOption, createFight, isOver, legalOptions, restoreFight, whyNot } from '../../src/rules/fight.js';
import { loadContent } from '../../src/run/content.js';
import { character } from '../engine-trial/fight.js';

export const content = await loadContent();
content.characters.set('fighter', character('Fighter', 'fighter', 'soldier', { str: 2, con: 1 }, ['defense', 'greatsword']));
content.characters.set('cleric', character('Cleric', 'cleric', 'acolyte', { wis: 2, cha: 1 }, ['hold-person']));
content.characters.set('ranger', character('Ranger', 'ranger', 'criminal', { dex: 2, con: 1 }, ['archery', 'longbow']));

/** A fight from two lists such as ["bandit C3", "zombie C4"]. */
export function fight(left, right, { seed = 1, map = 'open-field-20x12', changes, from = content, ...setup } = {}) {
  const members = (list) => list.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] }));
  const sides = [{ name: 'left', members: members(left) }, { name: 'right', members: members(right) }];
  return begun(createFight({ id: 'test', map, sides, ...setup }, from, seed, changes));
}

/** The fight as it is once nobody has used Prescience on an Initiative roll. */
export function begun(state) {
  while (state.encounter.pending?.about?.moment === 'initiative_declared') {
    const { opening } = state;
    const done = applyOption(state, legalOptions(state).at(-1));
    state = done.state;
    state.opening = [...opening, ...done.events];
  }
  return state;
}

/** The same state with something changed by hand, such as a creature's HP. */
export function changed(state, change, from = content) {
  const copy = structuredClone(state);
  change(copy, (id) => copy.encounter.combatants.find((c) => c.id === id));
  return restoreFight(copy, from);
}

/** The state as it would be on this creature's turn, with nothing used yet. */
export const onTurnOf = (state, id, change = () => {}, from = content) =>
  changed(
    state,
    (copy, get) => {
      copy.encounter.turn = copy.encounter.order.indexOf(id);
      change(copy, get);
    },
    from,
  );

const sequences = new Map();
/** A generator whose next dice are these: [[20, 14], [6, 3]] is a d20 showing 14 and a d6 showing 3, and [6, null] a d6 showing anything. */
function loaded(dice) {
  const wanted = JSON.stringify(dice);
  for (let seed = 0; !sequences.has(wanted); seed++) {
    const rng = createRng(seed, 'loaded');
    const start = { ...rng };
    if (dice.every(([sides, face]) => [rollDie(rng, sides), null].includes(face))) sequences.set(wanted, start);
  }
  return { ...sequences.get(wanted) };
}
export const withDice = (state, ...dice) => withDiceIn(content, state, ...dice);
/** The same for a fight with other content. */
export const withDiceIn = (from, state, ...dice) =>
  changed(state, (copy) => {
    copy.rng.fight = loaded(dice);
  }, from);

/**
 * What is asked now, or [] when nobody has to answer. legalOptions lists these before it tries
 * anything, so this is the same list without trying every option of a turn that nobody looks at.
 */
export function answersTo(state) {
  const options = legalOptions(state, { tried: false, moves: false });
  return ['choice', 'reaction'].includes(options[0]?.kind) ? options : [];
}
/**
 * The option with this id, as legalOptions gives it, or undefined. It tries only that one on the
 * engine. When that one is refused, the whole list decides, because a later option can have its id.
 * So it does for an id with a number at the end, which counts only the options that are allowed.
 */
export function optionCalled(state, id) {
  const quick = /:\d+$/.test(id) ? undefined : legalOptions(state, { tried: false, moves: id.startsWith('move') }).find((o) => o.id === id);
  // Nothing more is tried for an answer or a way to move. Standing up is a "move" that is.
  const listed = quick && (['choice', 'reaction'].includes(quick.kind) || (quick.kind === 'move' && quick.action.type !== 'stand'));
  if (quick && (listed || !whyNot(state, quick).length)) return quick;
  return legalOptions(state).find((o) => o.id === id);
}

/** The option for an attack with this name at this creature. */
export function attack(state, name, target) {
  const found = legalOptions(state, { tried: false, moves: false }).find((o) => o.kind === 'attack' && o.action.attack === name && o.target === target && !whyNot(state, o).length);
  if (!found) throw new Error(`${name} at ${target} isn't an option.`);
  return found;
}
export const strike = (state, name, target) => applyOption(state, attack(state, name, target));
export const endTurn = (state) => applyOption(state, optionCalled(state, 'end-turn'));

/** Takes an option, and then nobody reacts. */
export function calmly(state, option) {
  const done = applyOption(state, option);
  for (let answers; done.state.asking.length && (answers = answersTo(done.state))[0]?.kind === 'reaction';) {
    const { state: next, events } = applyOption(done.state, answers.at(-1));
    done.state = next;
    done.events.push(...events);
  }
  return done;
}

/** Plays to the end. `choose` picks from the options. */
export function play(state, choose) {
  const events = [...state.opening];
  while (!isOver(state).over) {
    const done = applyOption(state, choose(legalOptions(state), state));
    events.push(...done.events);
    state = done.state;
  }
  return { state, events };
}

/** Reacts and attacks if it can, else walks toward the nearest enemy, else ends its turn. */
export function simple(options, state) {
  const [{ who, kind }] = options;
  if (kind === 'choice' || kind === 'reaction') return options[0];
  const all = state.encounter.combatants;
  const me = all.find((c) => c.id === who);
  const best = options.find((o) => o.kind === 'attack' && o.action.type === 'attack');
  if (best) return best;
  const feet = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const foes = all.filter((c) => c.side !== me.side && !c.defeated && c.position);
  const near = (at) => Math.min(...foes.map((c) => feet(at, c.position)));
  const steps = options
    .filter((o) => o.kind === 'move' && o.to)
    .map((o) => ({ o, left: near(o.action.path.at(-1)) }))
    .sort((a, b) => a.left - b.left || a.o.feet - b.o.feet);
  return steps.length && steps[0].left < near(me.position) ? steps[0].o : options.at(-1);
}

/** Freezes a state all the way down, so that changing it throws. */
export function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

/**
 * The content with rules made up for one test: `features` everyone among the characters has, and
 * `spells` whose mechanics are given here because the engine has only their text.
 */
export function homebrew({ features = [], spells = {} }) {
  const read = (name) => JSON.parse(readFileSync(new URL(`../../content/srd/${name}.json`, import.meta.url)));
  const patches = [
    ...(features.length ? [{ target: 'species/human', op: 'set', path: 'grants.actions', value: features }] : []),
    ...Object.entries(spells).map(([id, value]) => ({ target: `spells/${id}`, op: 'set', path: 'mechanics', value })),
  ];
  const catalog = createCatalog(
    srdPack,
    { name: 'srd', manifest: read('pack'), patches: read('patches') },
    { name: 'test', manifest: { id: 'test', version: '1', requires: ['srd-5.2.1'] }, patches },
  );
  return { ...content, catalog };
}
