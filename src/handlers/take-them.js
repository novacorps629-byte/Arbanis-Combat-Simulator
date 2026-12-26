// Take Them!, the Reaction of a Knuckle (sheets of 25 December 2026, D178): "when a creature within
// 30 ft. misses with an attack, one trooper within 30 ft. can use its Reaction to move half its Speed
// toward that creature and use Seize."
//
// It is asked as a moment, `missed { who }`, after the attack. The trooper walks the safest way to a
// place beside the creature. The text doesn't spare it Opportunity Attacks, so its move provokes like
// any other. A trooper that is beside the creature already stays where it is.

import { blockOf, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addAfter, addReaction, addTask, ask, doNext, wouldAsk } from '../rules/moments.js';
import { feetBetween, moveOptions, spaceOf, speedsOf, startMove } from '../rules/movement.js';
import { canReact, canSee } from '../rules/senses.js';

/** The nearest way for `x` to get beside `target` with half its Speed: null when there is none. */
function wayBeside(state, x, target) {
  const to = spaceOf(state, target);
  if (feetBetween(state, spaceOf(state, x.id), to) <= 5) return { path: [], feet: 0 };
  const half = Math.floor(speedsOf(state, x).walk / 2);
  const ways = moveOptions(state, x, null, { apart: true })
    .filter(({ feet, action }) => feet <= half && feetBetween(state, spaceOf(state, x.id, action.path.at(-1)), to) <= 5)
    .sort((a, b) => (a.provokes?.length ?? 0) - (b.provokes?.length ?? 0) || a.feet - b.feet);
  return ways.length ? { path: ways[0].action.path, feet: ways[0].feet } : null;
}

/** Whom `who` can call on, with the way each of them would go. */
function calls(state, who, { who: missed }) {
  const me = memberOf(state, who);
  const target = memberOf(state, missed);
  if (me.monster === null || !me.position || !target?.position || me.side === target.side || isDown(state, me) || isDown(state, target)) return [];
  const line = blockOf(state, me)?.reactions.find(({ reacts }) => reacts?.to === 'miss');
  if (!line || !canReact(state, who) || !canSee(state, who, missed)) return [];
  return state.encounter.combatants.flatMap((x) => {
    if (x.id === who || x.side !== me.side || x.monster === null || !x.position || isDown(state, x) || !canReact(state, x.id)) return [];
    // The trooper's ability, and not another Knuckle's, who gives the orders.
    const block = blockOf(state, x);
    if (!block?.actions.some(({ name }) => name === line.reacts.uses) || block.reactions.some(({ reacts }) => reacts?.to === 'miss')) return [];
    const action = { type: 'deed', id: who, ability: line.name, ally: x.id, target: missed };
    if (engineCheck(state, action).length) return [];
    const way = wayBeside(state, x, missed);
    return way ? [{ x, way, action, uses: line.reacts.uses }] : [];
  });
}

addReaction({
  id: 'take-them',
  moment: 'missed',
  choices: (state, who, moment) => calls(state, who, moment)
    .sort((a, b) => a.way.feet - b.way.feet)
    .map(({ x, action, uses }) => ({ id: x.id, label: `${action.ability}: ${x.name} uses ${uses} on ${memberOf(state, moment.who).name}`, target: moment.who })),
  take(work, who, moment, choice) {
    const { way, action, uses } = calls(work.state, who, moment).find(({ x }) => x.id === choice);
    work.act(action);
    doNext(work, { kind: 'called', id: choice, ability: uses, target: moment.who });
    if (way.path.length) startMove(work, { type: 'move', id: choice, path: way.path }, 0);
  },
});

/** Once it is there: an Opportunity Attack may have stopped it on the way. */
addTask('called', (work, { id, ability, target }) => {
  const action = { type: 'deed', id, ability, target };
  if (!engineCheck(work.state, action).length) work.act(action);
});
addTask('missed', () => {});

addAfter((work, { events }) => {
  const { state } = work;
  for (const who of new Set(events.filter(({ type, hit }) => type === 'attack' && !hit).map((event) => event.who))) {
    const moment = { kind: 'missed', who };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'missed' });
  }
});
