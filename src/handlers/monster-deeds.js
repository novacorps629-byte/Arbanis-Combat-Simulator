// What monsters do that takes a creature somewhere, and what comes after it (P31, SRD 5.2.1):
//
//   Leap, Charge, Rampage   a move of their own that provokes like any other
//   Swoop, Prowl            "without provoking Opportunity Attacks"
//   Swoop                   "the roc ... drops the Grappled creature"
//   Pursuit                 `move_ended { who }`: someone in sight ends a move within 120 feet
//   Whirlwind of Sand       `whirls { who }`: the second half of the Reaction, after the attack
//
// It also walks whoever hears a harpy's Luring Song toward it at the start of their turns.

import { squareName } from '../core/grid.js';
import { blockOf, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addAfter, addReaction, addTask, ask, doNext, wouldAsk } from '../rules/moments.js';
import { abilityOf, carriedBy, wayTo } from '../rules/monster-options.js';
import { feetBetween, spaceOf, startMove } from '../rules/movement.js';
import { canReact, canSee } from '../rules/senses.js';
import { squaresToAppear } from '../rules/spell-options.js';
import { addTurnStep } from '../rules/turns.js';
import { goFor, standUp } from './command.js';

/** Does a deed, and the move that belongs to it. */
export function startDeed(work, action) {
  const { state } = work;
  const me = memberOf(state, action.id);
  const { deed } = abilityOf(state, me, action.ability) ?? {};
  const way = deed?.do === 'move' && action.to ? wayTo(state, me, action) : null;
  const held = deed?.carrying ? carriedBy(state, me) : [];
  const { to, ...stays } = action;
  work.act(deed?.do === 'move' ? stays : action);
  // The shadow hides with the same Bonus Action.
  if (deed?.do === 'actions' && deed.actions.includes('hide')) doNext(work, { kind: 'deed-hides', id: me.id });
  if (!way) return;
  if (held.length) doNext(work, { kind: 'deed-drops', id: me.id, held });
  const move = { type: 'move', id: me.id, path: way.path, ...(way.drags ? { drags: way.drags } : {}) };
  if (deed.safe) doNext(work, { kind: 'deed-moves', move: { ...move, apart: 0 } });
  else startMove(work, move, deed.feet ? undefined : 0);
}

addTask('deed-moves', (work, { move }) => work.act(move));
addTask('deed-hides', (work, { id }) => {
  const hide = { type: 'hide', id };
  if (!engineCheck(work.state, hide).length) work.act(hide);
});
addTask('deed-drops', (work, { id, held }) => {
  for (const { id: effect, target } of work.state.encounter.effects) {
    if (!held.includes(target)) continue;
    const drop = { type: 'let_go', id, effect };
    if (!engineCheck(work.state, drop).length) return void (doNext(work, { kind: 'deed-drops', id, held: held.filter((x) => x !== target) }), work.act(drop));
  }
});

// --- Pursuit --------------------------------------------------------------------------------------

/** Where a nalfeshnee can appear beside someone who has just stopped. */
function besides(state, who, moment) {
  const me = memberOf(state, who);
  if (who === moment.who || me.monster === null || !me.position || isDown(state, me)) return [];
  const line = blockOf(state, me)?.reactions.find(({ reacts }) => reacts?.to === 'moved');
  const mover = memberOf(state, moment.who);
  if (!line || !mover?.position || !canReact(state, who) || !canSee(state, who, mover.id)) return [];
  const { within, uses, beside } = line.reacts;
  if (feetBetween(state, spaceOf(state, who), spaceOf(state, mover.id)) > within) return [];
  const { deed } = abilityOf(state, me, uses);
  return squaresToAppear(state, me, deed.feet)
    .filter((at) => feetBetween(state, spaceOf(state, who, at), spaceOf(state, mover.id)) <= beside)
    .map((at) => ({ at, action: { type: 'deed', id: who, ability: line.name, target: mover.id, to: at } }));
}

addReaction({
  id: 'pursuit',
  moment: 'move_ended',
  choices: (state, who, moment) => besides(state, who, moment)
    .map(({ at, action }) => ({ id: squareName(at), label: `${action.ability}: teleport to ${squareName(at)}, beside ${memberOf(state, moment.who).name}`, to: squareName(at), feet: 0 })),
  take: (work, who, moment, choice) => work.act(besides(work.state, who, moment).find(({ at }) => squareName(at) === choice).action),
});

// --- Whirlwind of Sand ----------------------------------------------------------------------------

/** The Reaction of a creature that still has to say where it goes. */
const owing = (state, me) => (me.monster === null || !me.owed ? undefined : blockOf(state, me)?.reactions.find(({ name, reacts }) => name === me.owed && reacts?.teleports));

addReaction({
  id: 'whirls',
  moment: 'whirls',
  choices(state, who, moment) {
    const me = memberOf(state, who);
    const line = who === moment.who && !isDown(state, me) && me.position && owing(state, me);
    return !line ? [] : squaresToAppear(state, me, line.reacts.teleports)
      .map((at) => ({ id: squareName(at), label: `${line.name}: teleport to ${squareName(at)}`, to: squareName(at), feet: 0, cost: 'free' }));
  },
  take(work, who, moment, choice) {
    const me = memberOf(work.state, who);
    const { name, reacts } = owing(work.state, me);
    const to = squaresToAppear(work.state, me, reacts.teleports).find((at) => squareName(at) === choice);
    work.act({ type: 'deed', id: who, ability: name, to });
  },
});

addAfter((work) => {
  const { state } = work;
  for (const me of state.encounter.combatants) {
    if (!owing(state, me) || state.asking.some(({ then }) => then.kind === 'whirled' && then.who === me.id)) continue;
    const moment = { kind: 'whirls', who: me.id };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'whirled', who: me.id });
    else doNext(work, { kind: 'whirled', who: me.id });
  }
});

/** It stays where it is after all. */
addTask('whirled', (work, { who }) => {
  const me = memberOf(work.state, who);
  const line = me && owing(work.state, me);
  if (line && !isDown(work.state, me)) work.act({ type: 'deed', id: who, ability: line.name });
});

// --- Luring Song ----------------------------------------------------------------------------------

addTurnStep((work, who) => {
  const { state } = work;
  const song = state.encounter.effects.find(({ target, lures }) => target === who && lures);
  const by = song && memberOf(state, song.source);
  if (!by?.position || isDown(state, memberOf(state, who)) || feetBetween(state, spaceOf(state, who), spaceOf(state, by.id)) <= 5) return;
  work.events.push({ type: 'action', who, does: `walks toward ${by.name}`, cause: song.label, by: by.id });
  // "The target doesn't avoid Opportunity Attacks" (page 302).
  standUp(work, who);
  goFor(work, who, by.id, (feet) => feet);
});

