// Who can see whom, and who can take a Reaction, in a fight.

import * as engine from '../../engine/dist/index.js';
import { context, isDead, isDown } from './fight.js';

const find = (state, id) => state.encounter.combatants.find((c) => c.id === id);

/**
 * Whether one creature can see another: past walls, smoke and darkness, not Blinded, and through
 * the Invisible condition only with Blindsight or Truesight (pages 177, 184 and 190).
 */
export const canSee = (state, viewer, target) =>
  engine.canSee(state.encounter, context(state), find(state, viewer), find(state, target));

/**
 * Whether a creature has hidden from another. Hiding gives the Invisible condition (page 183), and
 * Blindsight and Truesight see through that, so whoever has them there still knows where it is.
 * The Humming don't notice someone who stays still too far away either (P38). A Stillhand who reads
 * the ground knows where whoever walks on it is.
 */
export const isHiddenFrom = (state, viewer, target) =>
  (find(state, target).hidden !== null || engine.isUnnoticed(state.encounter, context(state), find(state, viewer), find(state, target))) && !canSee(state, viewer, target) && !kinOf(state, viewer).some((x) => canSee(state, x.id, target)) && !feels(state, viewer, target);

/** Whether a Stillhand knows by its steps where a creature is (stillhand.json). */
export const feels = (state, viewer, target) =>
  engine.feelsThroughGround(state.encounter, context(state), find(state, viewer), find(state, target));

/** Those whose every sight a creature shares (Of One Mind; P38): its kind, on its own side. */
function kinOf(state, id) {
  const isOfOneMind = (x) => engine.statBlockOf(context(state), x)?.traits.some((trait) => trait.one_mind);
  const me = find(state, id);
  return isOfOneMind(me) ? state.encounter.combatants.filter((x) => x !== me && x.side === me.side && !isDown(state, x) && isOfOneMind(x)) : [];
}

/**
 * Whom a berserk golem attacks: "the nearest creature it can see" (pages 274 and 285), on whatever
 * side. More than one when they are as near, and null when it isn't berserk or sees nobody.
 */
export function preyOf(state, id) {
  const me = find(state, id);
  if (!me.berserk || !me.position) return null;
  const { encounter } = state;
  const feet = (x) => engine.feetApart(context(state), me, x);
  const seen = encounter.combatants.filter((x) => x.id !== id && x.position && !isDead(state, x) && (state.settings.attackDowned || !isDown(state, x)) && canSee(state, id, x.id));
  const nearest = Math.min(...seen.map(feet));
  return seen.length ? seen.filter((x) => feet(x) === nearest).map((x) => x.id) : null;
}

/** What a mark such as Shocking Grasp's stops: no Opportunity Attacks for now. */
export const mayStrikeAway = (state, id) =>
  !state.encounter.marks.some(({ kind, on }) => on === id && ['staggered', 'no_opportunity_attacks'].includes(kind));

/**
 * Whether a creature is Charmed by another, which it then can't attack (page 178). With Charm Person
 * or Suggestion it leaves the caster's whole side alone.
 */
export const isCharmedBy = (state, who, charmer) =>
  // Whom a False Face fools can't attack it either, and it isn't Charmed (P38).
  state.encounter.effects.some((x) => x.condition === 'false-face' && x.target === who && x.source === charmer) || (state.encounter.effects.some((x) => x.condition === 'charmed' && x.target === who && x.source === charmer) ||
    state.encounter.marks.some(({ on, by, modifier }) => on === who && modifier?.charmed && modifier.charmed !== 'charmer' && find(state, by)?.side === find(state, charmer)?.side))
  // It has no effect in an Aura of Devotion (page 56).
  && !state.encounter.marks.some(({ on, modifier }) => on === who && modifier?.unaffected_by?.includes('charmed'));

/** Whether a Suggestion has told a creature to leave. */
export const isSentAway = (state, id) => state.encounter.marks.some(({ on, modifier }) => on === id && modifier?.charmed === 'leaves');

/** Whether a creature could take a Reaction now: it has one left, and isn't Incapacitated or dead. */
export const canReact = (state, id) => engine.canReact(state.encounter, context(state), id);
