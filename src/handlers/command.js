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
import { context, engineCheck, isDown, memberOf, viewOf } from '../rules/fight.js';
import { dropWeapons, reachForWeapons } from '../rules/hands.js';
import { addTask, doNext } from '../rules/moments.js';
import { feetBetween, moveOptions, quickActions, spaceOf, startMove } from '../rules/movement.js';
import { addTurnStep, endTurn } from '../rules/turns.js';

/** Whether these are all still in the fight, and on its map. */
export const areOnMap = (state, ...ids) => ids.every((id) => memberOf(state, id)?.position);

const tell = (work, who, does, by) => work.events.push({ type: 'action', who, does, cause: 'Command', by });

addTurnStep((work, who) => {
  const { state } = work;
  const mark = state.encounter.marks.find(({ kind, on }) => kind === 'commanded' && on === who);
  // A creature that can't act or move anyway has nothing to obey with.
  const able = !isDown(state, memberOf(state, who)) && !viewOf(state, who).conditions.includes('incapacitated');
  reachForWeapons(state, who, able && !STOPS.includes(mark?.word));
  if (!mark || !able) return;
  // With the caster gone, or one of them on another plane, there is nobody to approach or to flee from.
  if (['approach', 'flee'].includes(mark.word) && !areOnMap(state, who, mark.by)) return;
  tell(work, who, `obeys the Command "${mark.word}"`, mark.by);
  obey[mark.word](work, who, mark.by);
});

/** The words that end its turn before it can do anything, even pick something up. */
const STOPS = ['halt', 'grovel', 'drop'];

const obey = {
  halt: (work) => endTurn(work),
  grovel(work, who) {
    if (!viewOf(work.state, who).conditions.includes('prone')) {
      work.act({ type: 'effects', id: who, actions: [{ type: 'add_condition', condition: 'prone' }] });
    }
    endTurn(work);
  },
  drop(work, who) {
    if (work.state.settings['command.drop'] === 'next_turn') dropWeapons(work.state, who);
    endTurn(work);
  },
  approach(work, who, by) {
    standUp(work, who);
    doNext(work, { kind: 'approached', who, by });
    goFor(work, who, by, (feet) => feet);
  },
  flee(work, who, by) {
    standUp(work, who);
    // Each step waits for what the one before it asks, such as Hand Signal after Cunning Action.
    doNext(work, { kind: 'fled', who });
    doNext(work, { kind: 'flees', who, by });
    doNext(work, { kind: 'dashes-again', who });
    dash(work, who, { type: 'dash', id: who });
  },
};

addTask('dashes-again', (work, { who }) => {
  if (isCurrent(work, who) && quickActions(work.state, who).includes('dash')) dash(work, who, { type: 'dash', id: who, bonus_action: true });
});
addTask('flees', (work, { who, by }) => {
  if (isCurrent(work, who)) goFor(work, who, by, (feet) => -feet);
});

addTask('approached', (work, { who, by }) => {
  if (isCurrent(work, who) && areOnMap(work.state, who, by) && feet(work.state, who, by) <= 5) endTurn(work);
});
addTask('fled', (work, { who }) => {
  if (isCurrent(work, who)) endTurn(work);
});
const isCurrent = ({ state }, who) => state.encounter.order[state.encounter.turn] === who;

const feet = (state, who, by, at) => feetBetween(state, spaceOf(state, who, at), spaceOf(state, by));

export function standUp(work, who) {
  const stand = { type: 'stand', id: who };
  if (viewOf(work.state, who).conditions.includes('prone') && !engineCheck(work.state, stand).length) work.act(stand);
}

/** Dashes with whichever of its Speeds is the fastest. */
export function dash(work, who, action) {
  const ways = ['fly', 'climb', 'swim', undefined].map((speed) => ({ ...action, ...(speed ? { speed } : {}) }));
  const { budgets } = engine.moverOf(work.state.encounter, context(work.state), memberOf(work.state, who), { extra: 0 });
  const speedOf = ({ speed = 'walk' }) => budgets[speed];
  const best = ways.filter((way) => !engineCheck(work.state, way).length).sort((a, b) => speedOf(b) - speedOf(a))[0];
  if (best) work.act(best);
}

/** Moves to the place it can reach where `score` of the feet to the caster is the least. */
export function goFor(work, who, by, score, turned = false) {
  const { state } = work;
  if (!areOnMap(state, who, by)) return;
  const now = score(feet(state, who, by));
  const { position: goal } = spaceOf(state, by);
  const straight = ({ x, y }) => Math.hypot(x - goal.x, y - goal.y);
  const best = moveOptions(state, memberOf(state, who))
    .map((option) => ({ option, value: score(feet(state, who, by, option.action.path.at(-1))) }))
    .filter(({ value }) => value < now)
    // The most direct way, even when it isn't the safest.
    .sort((a, b) => a.value - b.value || a.option.feet - b.option.feet ||
      score(straight(a.option.action.path.at(-1))) - score(straight(b.option.action.path.at(-1))))[0];
  if (best) startMove(work, best.option.action, undefined, turned);
}
