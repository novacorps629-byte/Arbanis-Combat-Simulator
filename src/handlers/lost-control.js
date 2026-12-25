// The turns of a creature that a spell has taken over (SRD 5.2.1, spells). The engine makes the
// saves and rolls Confusion's d10. This carries out what comes of it as the creature starts to act:
//
//   Fear (page 130)              "takes the Dash action and moves away from you by the safest route on
//                                each of its turns unless there is nowhere to move"
//   Confusion (page 117)         1: it moves in a random direction with all its movement. 2 to 6: it does
//                                nothing. 7 or 8: one melee attack on a random creature within reach.
//                                9 or 10: its turn is its own
//   Compulsion (page 117)        moves as far as it can in the designated horizontal direction by the
//                                safest route, then repeats the Wisdom saving throw
//   Dissonant Whispers (p. 124)  immediately uses its Reaction to move as far away from the caster as
//                                it can by the safest route

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { engineCheck, isDown, memberOf, viewOf } from '../rules/fight.js';
import { holdsWeapon } from '../rules/hands.js';
import { addAfter, addTask, doNext } from '../rules/moments.js';
import { feetBetween, moveOptions, spaceOf, startMove } from '../rules/movement.js';
import { addTurnStep, endTurn } from '../rules/turns.js';
import { dash, standUp } from './command.js';

const averageOf = (dice) => (dice ? parseDice(dice).groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, 0) : 0);
const DIRECTIONS = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };

addTask('compulsion-save', (work, { who }) => {
  const { state } = work;
  const me = memberOf(state, who);
  if (!me || isDown(state, me)) return;
  if (!state.encounter.marks.some((m) => m.on === who && m.modifier?.compelled)) return;
  work.act({ type: 'compulsion_save', id: who });
});

addTurnStep((work, who) => {
  const { state } = work;
  const me = memberOf(state, who);
  if (engine.currentCombatant(state.encounter)?.id !== who || isDown(state, me) || !me.position) return;
  if (viewOf(state, who).conditions.includes('incapacitated')) return;
  const mark = (test) => state.encounter.marks.find((m) => m.on === who && test(m));
  const confused = mark(({ kind }) => kind === 'confused');
  const afraid = mark(({ modifier }) => modifier?.flees);
  const compelled = mark(({ modifier, word }) => modifier?.compelled && word);
  if (confused && confused.word !== 'free') confusedTurn(work, who, confused);
  else if (afraid) flee(work, who, afraid);
  else if (compelled) compelMove(work, who, compelled);
});

addAfter((work, { before }) => {
  const { state } = work;
  const had = new Set(
    (before?.encounter.marks ?? [])
      .filter((m) => m.kind === 'flee_reaction')
      .map((m) => `${m.on}:${m.by}`),
  );
  for (const m of state.encounter.marks) {
    if (m.kind !== 'flee_reaction' || had.has(`${m.on}:${m.by}`)) continue;
    const target = memberOf(state, m.on);
    if (!target?.position || isDown(state, target) || !memberOf(state, m.by)?.position) continue;
    const way = wayOut(state, m.on, m.by, { apart: true, furthestFirst: true });
    if (!way) continue;
    work.events.push({ type: 'action', who: m.on, does: 'runs away', cause: m.label, by: m.by });
    startMove(work, way.action, 0);
  }
});

/**
 * Compulsion (SRD p. 117): "must use as much of its movement as possible to move in that direction on
 * its next turn, taking the safest route". So as far that way as it gets comes first, then the
 * dangers on the way, then how straight the way is.
 */
function compelMove(work, who, { word, by, label }) {
  const dx = Number(word.endsWith('east')) - Number(word.endsWith('west'));
  const dy = Number(word.startsWith('south')) - Number(word.startsWith('north'));
  if (!dx && !dy) return;
  work.events.push({ type: 'action', who, does: `moves ${word}`, cause: label, by });
  standUp(work, who);
  const { position: from } = memberOf(work.state, who);
  const dangers = ({ provokes = [], crosses = [] }) => provokes.length + crosses.length;
  // On a diagonal, both ways count, and the shorter of the two is how far it got.
  const progress = (to) => Math.min(...[[to.x - from.x, dx], [to.y - from.y, dy]].filter(([, way]) => way).map(([gone, way]) => gone * way));
  const astray = (path) => Math.max(...path.map((to) => Math.abs((to.x - from.x) * dy - (to.y - from.y) * dx)));
  const [best] = moveOptions(work.state, memberOf(work.state, who))
    .map((option) => ({ option, gain: progress(option.action.path.at(-1)) }))
    .filter(({ option, gain }) => !option.altitude && gain > 0)
    .sort((a, b) => b.gain - a.gain || dangers(a.option) - dangers(b.option)
      || astray(a.option.action.path) - astray(b.option.action.path) || a.option.feet - b.option.feet);
  // Queue repeat save before startMove so it runs after any Opportunity Attacks during movement.
  doNext(work, { kind: 'compulsion-save', who });
  if (best) startMove(work, best.option.action);
}

function confusedTurn(work, who, { word, target, by, label }) {
  const does = { nothing: 'does nothing', strike: target ? `strikes at ${memberOf(work.state, target).name}` : 'finds nobody to strike at' }[word] ?? `wanders ${word}`;
  work.events.push({ type: 'action', who, does, cause: label, by });
  if (word === 'nothing' || (word === 'strike' && !target)) {
    endTurn(work);
    return;
  }
  doNext(work, { kind: 'fled', who });
  if (word === 'strike') {
    const action = strikeAt(work.state, who, target);
    if (action) work.act(action);
    return;
  }
  standUp(work, who);
  const [x, y] = DIRECTIONS[word];
  const { position: from } = memberOf(work.state, who);
  // Straight that way, until something stops it.
  const [best] = moveOptions(work.state, memberOf(work.state, who))
    .map((option) => ({ option, to: option.action.path.at(-1), straight: option.action.path.every((at) => (x ? at.y === from.y : at.x === from.x)) }))
    .filter(({ option, to, straight }) => straight && !option.altitude && (to.x - from.x) * x + (to.y - from.y) * y > 0)
    .sort((a, b) => b.option.feet - a.option.feet);
  if (best) startMove(work, best.option.action);
}

/** Its best melee attack that reaches this creature, whichever side that is on. */
function strikeAt(state, who, target) {
  const feet = feetBetween(state, spaceOf(state, who), spaceOf(state, target));
  const worth = ({ damage_parts: parts }) => parts.reduce((sum, { dice, bonus }) => sum + bonus + averageOf(dice), 0);
  return viewOf(state, who).attacks
    .filter((line) => line.kind === 'melee' && feet <= (line.reach ?? 5))
    .sort((a, b) => worth(b) - worth(a))
    .map(({ name }) => (name === 'Unarmed Strike' ? { type: 'unarmed', id: who, target, option: 'damage' } : { type: 'attack', id: who, attack: name, target }))
    .find((action) => holdsWeapon(state, who, action) && !engineCheck(state, action).length);
}

function flee(work, who, { by, label }) {
  if (!memberOf(work.state, by)?.position) return;
  // Up again first, if there is anywhere to go: a creature that crawls gets half as far.
  if (!wayOut(work.state, who, by)) return;
  work.events.push({ type: 'action', who, does: 'runs away', cause: label, by });
  standUp(work, who);
  dash(work, who, { type: 'dash', id: who });
  const way = wayOut(work.state, who, by);
  if (way) startMove(work, way.action);
}

/**
 * A way to somewhere further from `by`. Fear avoids dangers first; Dissonant Whispers (SRD p. 124,
 * Rulings D141) goes as far away as Speed allows first and uses the safest route to break ties.
 */
function wayOut(state, who, by, opts = {}) {
  const { furthestFirst = false, ...moveOpts } = opts;
  const feet = (at) => feetBetween(state, spaceOf(state, who, at), spaceOf(state, by));
  const now = feet(memberOf(state, who).position);
  const dangers = ({ provokes = [], crosses = [] }) => provokes.length + crosses.length;
  return moveOptions(state, memberOf(state, who), null, moveOpts)
    .map((option) => ({ option, away: feet(option.action.path.at(-1)) }))
    .filter(({ away }) => away > now)
    .sort((a, b) => (furthestFirst
      ? b.away - a.away || dangers(a.option) - dangers(b.option) || a.option.feet - b.option.feet
      : dangers(a.option) - dangers(b.option) || b.away - a.away || a.option.feet - b.option.feet))[0]?.option;
}
