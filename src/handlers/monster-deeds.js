// What monsters do that takes a creature somewhere, and what comes after it (P31, SRD 5.2.1):
//
//   Leap, Charge, Rampage   a move of their own that provokes like any other
//   Swoop, Prowl            "without provoking Opportunity Attacks"
//   Swoop                   "the roc ... drops the Grappled creature"
//   Pursuit                 `move_ended { who }`: someone in sight ends a move within 120 feet
//   Ink Cloud               `inked { who }`: it took damage; or `turn_ends { who }` of someone near it
//   Whirlwind of Sand       `whirls { who }`: the second half of the Reaction, after the attack
//
// It also walks whoever hears a harpy's Luring Song toward it at the start of their turns.

import { key, squareName } from '../core/grid.js';
import { blockOf, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addAfter, addReaction, addTask, ask, doNext, wouldAsk } from '../rules/moments.js';
import { abilityOf, carriedBy, swimsTo, wayTo } from '../rules/monster-options.js';
import { feetBetween, moveOptions, spaceOf, startMove } from '../rules/movement.js';
import { canReact, canSee } from '../rules/senses.js';
import { squaresToAppear } from '../rules/spell-options.js';
import { addTurnStep } from '../rules/turns.js';
import { areOnMap, goFor, standUp } from './command.js';

/** Does a deed, and the move that belongs to it. */
export function startDeed(work, action) {
  const { state } = work;
  const me = memberOf(state, action.id);
  const { deed } = abilityOf(state, me, action.ability) ?? {};
  const way = deed?.do === 'move' && action.to ? wayTo(state, me, action) : null;
  const held = deed?.carrying ? carriedBy(state, me) : [];
  const { to, ...stays } = action;
  // Command the Pack (P38): what it tells one of its pack to do, with that one's own Reaction.
  if (deed?.do === 'command') {
    const { ally, attack, target } = action;
    const path = attack ? null : moveOptions(state, memberOf(state, ally), null, { apart: true })
      .find(({ action: { path: way } }) => squareName(way.at(-1)) === squareName(to) && (way.at(-1).altitude ?? 0) === (to.altitude ?? 0))?.action.path;
    if (!attack && !path) throw new Error(`${memberOf(state, ally).name} can't get there.`);
    doNext(work, { kind: 'told', id: ally, attack, target, path });
    work.act(stays);
    return;
  }
  work.act(deed?.do === 'move' ? stays : action);
  // A tree that walks is no tree on the map any more, for the next treant.
  if (action.trees) work.state.uprooted = [...(state.uprooted ?? []), ...action.trees.map(({ x, y }) => key(x, y))];
  // The shadow hides with the same Bonus Action.
  if (deed?.do === 'actions' && deed.actions.includes('hide')) doNext(work, { kind: 'deed-hides', id: me.id });
  if (!way) return;
  if (held.length) doNext(work, { kind: 'deed-drops', id: me.id, held });
  const move = { type: 'move', id: me.id, path: way.path, ...(way.drags ? { drags: way.drags } : {}) };
  if (deed.safe) doNext(work, { kind: 'deed-moves', move: { ...move, apart: 0 } });
  else startMove(work, move, deed.feet ? undefined : 0);
}

addTask('told', (work, { id, attack, target, path }) => {
  // Whoever was told can be gone by now, or on another plane.
  if (!areOnMap(work.state, id)) return;
  if (path) return void startMove(work, { type: 'move', id, path }, 0);
  const strike = { type: 'attack', id, attack, target, reaction: true };
  if (!engineCheck(work.state, strike).length) work.act(strike);
});
addTask('deed-moves', (work, { move }) => {
  // Whoever it carries has to find room beside its new space (Swoop), such as at the edge of the map: without that, it
  // stops short. To look at this for each of its hundreds of places beforehand would take most of a fight's time.
  let { path } = move;
  while (path.length && engineCheck(work.state, { ...move, path }).length) path = path.slice(0, -1);
  if (path.length) work.act({ ...move, path });
  if (path.length < move.path.length) work.events.push({ type: 'stopped', who: move.id, at: squareName(memberOf(work.state, move.id).position), short: squareName(move.path.at(-1)) });
});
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

// --- Ink Cloud ------------------------------------------------------------------------------------

/** An octopus's Ink Cloud in the water, and where it can swim to after it: its own square is one of them. */
function inks(state, who, when, by) {
  const me = memberOf(state, who);
  if (!me || me.monster === null || !me.position || isDown(state, me) || !canReact(state, who)) return [];
  if (by && !areOnMap(state, by)) return [];
  const line = blockOf(state, me)?.reactions.find(({ reacts }) => reacts?.to === 'inks' && reacts.when === when);
  if (!line || (by && feetBetween(state, spaceOf(state, who), spaceOf(state, by)) > line.reacts.within)) return [];
  const action = { type: 'deed', id: who, ability: line.name };
  if (engineCheck(state, action).length) return [];
  const stays = { to: squareName(me.position), feet: 0 };
  return [stays, ...swimsTo(state, me)].map((place) => ({ ...place, action }));
}

const inksAt = (id, moment, when, by) => addReaction({
  id,
  moment,
  choices: (state, who, about) => (when === 'damage' && who !== about.who ? [] : inks(state, who, when, by?.(about)))
    .filter(() => who !== by?.(about))
    .map(({ to, feet, action }) => ({ id: to, label: `${action.ability}: ${feet ? `swim to ${to}` : 'stay in it'}`, to, feet })),
  take(work, who, about, choice) {
    const { path, action } = inks(work.state, who, when, by?.(about)).find(({ to }) => to === choice);
    work.act(action);
    if (path) startMove(work, { type: 'move', id: who, path }, 0);
  },
});
inksAt('ink-hurt', 'inked', 'damage');
inksAt('ink', 'turn_ends', 'turn_end', ({ who }) => who);

addTask('inked', () => {});
addAfter((work, { events }) => {
  const { state } = work;
  const hurt = new Set(events.filter(({ type, from, to, temporary }) => type === 'hp' && (from > to || temporary > 0)).map(({ who }) => who));
  for (const who of hurt) {
    const moment = { kind: 'inked', who };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'inked' });
  }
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
  if (!by || !areOnMap(state, who, by.id) || isDown(state, memberOf(state, who)) || feetBetween(state, spaceOf(state, who), spaceOf(state, by.id)) <= 5) return;
  work.events.push({ type: 'action', who, does: `walks toward ${by.name}`, cause: song.label, by: by.id });
  // "The target doesn't avoid Opportunity Attacks" (page 302).
  standUp(work, who);
  goFor(work, who, by.id, (feet) => feet);
});

