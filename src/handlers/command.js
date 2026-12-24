// The Command spell (SRD 5.2.1, spells). The engine makes the save and leaves a "commanded" mark
// with the word on a creature that fails it. This carries the word out at the start of that
// creature's next turn:
//
//   approach   moves toward the caster as directly as it can, and its turn ends within 5 feet
//   drop       drops what it holds, and its turn ends
//   flee       spends its turn moving away as fast as it can, with the Dash action
//   grovel     falls Prone, and its turn ends
//   halt       does nothing, and its turn ends

import * as engine from '../../engine/dist/index.js';
import { around, context, engineCheck, isDown, memberOf, viewOf } from '../rules/fight.js';
import { addTask, doNext } from '../rules/moments.js';
import { feetBetween, moveOptions, quickActions, spaceOf, startMove } from '../rules/movement.js';
import { addTurnStep, endTurn } from '../rules/turns.js';

const tell = (work, who, does) => work.events.push({ type: 'action', who, does });

/** Whether it still holds the weapon of an attack: what it drops stays down until its next turn. */
export const holdsWeapon = (state, who, attack) => !state.dropped?.includes(who) || !isWeapon(state, who, attack);

/** A stat block names a weapon it holds as the weapons table does; claws and teeth aren't there. */
function isWeapon(state, who, attack) {
  if (memberOf(state, who).monster === null) return viewOf(state, who).attacks.some(({ name, weapon }) => name === attack && weapon);
  return Object.values(around(state).catalog.weapons).some(({ name }) => attack.startsWith(name));
}

addTurnStep((work, who) => {
  const { state } = work;
  if (state.dropped?.includes(who)) state.dropped = state.dropped.filter((id) => id !== who);
  const mark = state.encounter.marks.find(({ kind, on }) => kind === 'commanded' && on === who);
  if (!mark || isDown(state, memberOf(state, who))) return;
  // A creature that can't act or move anyway has nothing to obey with.
  if (viewOf(state, who).conditions.includes('incapacitated')) return;
  tell(work, who, `obeys the Command "${mark.word}"`);
  obey[mark.word](work, who, mark.by);
});

const obey = {
  halt: (work) => endTurn(work),
  grovel(work, who) {
    if (!viewOf(work.state, who).conditions.includes('prone')) {
      work.act({ type: 'effects', id: who, actions: [{ type: 'add_condition', condition: 'prone' }] });
    }
    endTurn(work);
  },
  drop(work, who) {
    if (work.state.settings['command.drop'] === 'next_turn') work.state.dropped = [...(work.state.dropped ?? []), who];
    endTurn(work);
  },
  approach(work, who, by) {
    standUp(work, who);
    doNext(work, { kind: 'approached', who, by });
    goFor(work, who, by, (feet) => feet);
  },
  flee(work, who, by) {
    standUp(work, who);
    dash(work, who, { type: 'dash', id: who });
    if (quickActions(work.state, who).includes('dash')) dash(work, who, { type: 'dash', id: who, bonus_action: true });
    doNext(work, { kind: 'fled', who });
    goFor(work, who, by, (feet) => -feet);
  },
};

addTask('approached', (work, { who, by }) => {
  if (isCurrent(work, who) && feet(work.state, who, by) <= 5) endTurn(work);
});
addTask('fled', (work, { who }) => {
  if (isCurrent(work, who)) endTurn(work);
});
const isCurrent = ({ state }, who) => state.encounter.order[state.encounter.turn] === who;

const feet = (state, who, by, at) => feetBetween(state, spaceOf(state, who, at), spaceOf(state, by));

function standUp(work, who) {
  const stand = { type: 'stand', id: who };
  if (viewOf(work.state, who).conditions.includes('prone') && !engineCheck(work.state, stand).length) work.act(stand);
}

/** Dashes with whichever of its Speeds is the fastest. */
function dash(work, who, action) {
  const ways = ['fly', 'climb', undefined].map((speed) => ({ ...action, ...(speed ? { speed } : {}) }));
  const { budgets } = engine.moverOf(work.state.encounter, context(work.state), memberOf(work.state, who), { extra: 0 });
  const speedOf = ({ speed = 'walk' }) => budgets[speed];
  const best = ways.filter((way) => !engineCheck(work.state, way).length).sort((a, b) => speedOf(b) - speedOf(a))[0];
  if (best) work.act(best);
}

/** Moves to the place it can reach where `score` of the feet to the caster is the least. */
function goFor(work, who, by, score) {
  const { state } = work;
  const now = score(feet(state, who, by));
  const { position: goal } = spaceOf(state, by);
  const straight = ({ x, y }) => Math.hypot(x - goal.x, y - goal.y);
  const best = moveOptions(state, memberOf(state, who))
    .map((option) => ({ option, value: score(feet(state, who, by, option.action.path.at(-1))) }))
    .filter(({ value }) => value < now)
    // The most direct way, even when it isn't the safest.
    .sort((a, b) => a.value - b.value || a.option.feet - b.option.feet ||
      score(straight(a.option.action.path.at(-1))) - score(straight(b.option.action.path.at(-1))))[0];
  if (best) startMove(work, best.option.action);
}
