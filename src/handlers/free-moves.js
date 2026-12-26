// Moves that come with something else, besides a turn's own movement (SRD 5.2.1). Each is asked as
// a moment, `free_move { who, from, why }`, with every place it can go as a choice:
//
//   pounce     Instinctive Pounce (page 29): "As part of the Bonus Action you take to enter your
//              Rage, you can move up to half your Speed." It provokes like any other move.
//   shift      Tactical Shift (page 48): "Whenever you activate your Second Wind with a Bonus
//              Action, you can move up to half your Speed without provoking Opportunity Attacks."
//   withdraw   Cunning Strike (page 62): "Immediately after the attack, you move up to half your
//              Speed without provoking Opportunity Attacks."
//   forceful   Forceful Blow (page 29): "You can then move up to half your Speed straight toward the
//              target without provoking Opportunity Attacks."
//   avenger    Relentless Avenger (oath-of-vengeance.json): half its Speed, after an Opportunity
//              Attack that hits, as part of the same Reaction.
//   inspired   Inspiring Movement (college-of-dance.json): the Bard's Reaction, and an ally's.
//   mantle     Mantle of Inspiration (college-of-glamour.json): an ally's Reaction, for its whole Speed.
//   maneuver   Maneuvering Attack (maneuvering-attack.json): an ally's Reaction, for half its Speed.
//
// Boon of Dimensional Travel (page 87) is here too, as `blink { who }`: "Immediately after you take
// the Attack action or the Magic action, you can teleport up to 30 feet to an unoccupied space you
// can see." It is asked once the last attack of the action has been made.

import * as engine from '../../engine/dist/index.js';
import { squareName } from '../core/grid.js';
import { around, context, engineCheck, isDown, memberOf, viewOf } from '../rules/fight.js';
import { feetBetween, moveOptions, spaceOf, startMove } from '../rules/movement.js';
import { onTheWay } from '../rules/monster-options.js';
import { addAfter, addReaction, addTask, ask, noteOnMoment, wouldAsk } from '../rules/moments.js';

const canGo = (state, me) => Boolean(me?.position) && !isDown(state, me) && !viewOf(state, me.id).conditions.includes('incapacitated');

function places(state, { who, from, why, target, moved }) {
  const me = memberOf(state, who);
  if (moved || !canGo(state, me) || me.position.x !== from.x || me.position.y !== from.y) return [];
  const { budgets } = engine.moverOf(state.encounter, context(state), me, { extra: 0 });
  const half = why === 'mantle' ? budgets.walk : Math.floor(budgets.walk / 2);
  if (half < 5) return [];
  if (why === 'pounce') return moveOptions(state, me, null, { apart: true }).filter(({ feet }) => feet <= half);
  const free = moveOptions(state, me, half).filter(({ id }) => !id.endsWith(':short'));
  if (why !== 'forceful') return free;
  if (!memberOf(state, target)?.position) return [];
  // Straight there: every step of the way is on the line too.
  return free.filter(({ action }) => action.path.every((at) => onTheWay(state, who, target, at)));
}

addReaction({
  id: 'free-move',
  moment: 'free_move',
  choices: (state, who, moment) => (who !== moment.who ? [] : places(state, moment).map((option) => {
    const { to, feet, label, crosses, provokes, id } = option;
    return { id: id.replace(/^move:/, ''), label, to, feet, cost: 'free', ...(crosses ? { crosses } : {}), ...(provokes ? { provokes } : {}) };
  })),
  take(work, who, moment, choice) {
    const { action } = places(work.state, moment).find(({ id }) => id.replace(/^move:/, '') === choice);
    noteOnMoment(work, { moved: true });
    if (moment.why === 'pounce') startMove(work, action, 0);
    else work.act(action);
  },
});

/** The ways to step out of one place and into another. */
function landings(state, who) {
  const me = memberOf(state, who);
  if (!me?.blinks || me.attacks_left > 0 || !canGo(state, me)) return [];
  const { build, state: now } = state.characters[me.character];
  if (viewOf(state, who).conditions.includes('blinded')) return [];
  const feature = engine.computePlaySheet(build, now, around(state).catalog).actions.find(({ teleports }) => teleports);
  if (!feature) return [];
  const { encounter } = state;
  const { map, grid } = around(state);
  const own = spaceOf(state, who);
  const steps = feature.teleports / 5;
  const found = [];
  for (let x = Math.max(0, me.position.x - steps); x <= Math.min(map.width - own.size, me.position.x + steps); x++) {
    for (let y = Math.max(0, me.position.y - steps); y <= Math.min(map.height - own.size, me.position.y + steps); y++) {
      const at = { x, y };
      const space = { ...own, position: at, altitude: 0 };
      if ((x === me.position.x && y === me.position.y) || feetBetween(state, own, space) > feature.teleports) continue;
      if (grid.standBlocked(at, own.size) || engine.spaceTakenBy(encounter, context(state), me, at)) continue;
      // "to an unoccupied space you can see"
      if (!engine.seesSpace(encounter, context(state), me, { ...me, position: at, altitude: 0 })) continue;
      found.push({ to: squareName(at), feet: feetBetween(state, own, space), action: { type: 'feature', id: who, feature: feature.key, area: { point: at } } });
    }
  }
  return found;
}

addReaction({
  id: 'blink-steps',
  moment: 'blink',
  choices: (state, who, moment) => (who !== moment.who ? [] : landings(state, who).map(({ to, feet }) => ({ id: to, label: `Teleport to ${to} (${feet} feet)`, to, feet, cost: 'free' }))),
  take(work, who, moment, choice) {
    const { action } = landings(work.state, who).find(({ to }) => to === choice);
    if (!engineCheck(work.state, action).length) work.act(action);
    else noteOnMoment(work, { who: null });
  },
});

addTask('went', () => {});

/** What an action that has just been done lets its creature move for, as moments. */
function movesFrom(state, { action, events, before }) {
  const { id: who } = action;
  if (action.type === 'feature') {
    const { rules } = viewOf(state, who);
    const why = action.feature.endsWith(':rage') && rules.includes('instinctive_pounce') ? 'pounce'
      : action.feature.endsWith(':second-wind') && rules.includes('tactical_shift') ? 'shift' : null;
    // "with a Bonus Action": Tactical Mind's use of Second Wind isn't one.
    return why ? [{ why }] : [];
  }
  if (action.type !== 'attack' || !events.some(({ type, who: by, hit }) => type === 'attack' && by === who && hit)) return [];
  return [
    ...(action.cunning?.includes('withdraw') ? [{ why: 'withdraw' }] : []),
    ...(action.brutal?.includes('forceful') && memberOf(before, action.target) ? [{ why: 'forceful', target: action.target }] : []),
  ];
}

addAfter((work, done) => {
  const { state } = work;
  // What the engine gave someone, who needn't be the one who acted.
  for (const { id, free_move: given, position } of state.encounter.combatants) {
    if (!given || !position) continue;
    const [why, target] = given.split(/:(.*)/);
    const moment = { kind: 'free_move', who: id, from: { ...position }, why, ...(target ? { target } : {}) };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'went' });
  }
  const { id: who } = done.action;
  const me = who === undefined ? undefined : memberOf(state, who);
  if (!me?.position || me.character === null) return;
  if (me.blinks && !me.attacks_left) {
    const moment = { kind: 'blink', who };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'went' });
  }
  for (const move of movesFrom(state, done)) {
    const moment = { kind: 'free_move', who, from: { ...me.position }, ...move };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'went' });
  }
});
