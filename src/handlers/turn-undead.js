// The Cleric's Turn Undead (SRD 5.2.1, page 37). The engine makes the saves and gives the
// conditions. This carries out the rest: "it tries to move as far from you as it can on its turns".
//
// It is Incapacitated, so it can't Dash. Damage on the way, such as from an Opportunity Attack,
// ends the effect. Then it stops, and the rest of its turn is its own.

import { isDown, memberOf } from '../rules/fight.js';
import { addTask, doNext } from '../rules/moments.js';
import { turnedBy } from '../rules/movement.js';
import { addTurnStep, endTurn } from '../rules/turns.js';
import { areOnMap, goFor, standUp } from './command.js';

addTurnStep((work, who) => {
  const by = turnedBy(work.state, who);
  if (!by || isDown(work.state, memberOf(work.state, who)) || !areOnMap(work.state, who, by)) return;
  work.events.push({ type: 'action', who, does: 'moves away', cause: 'Turn Undead', by });
  standUp(work, who);
  doNext(work, { kind: 'turned-away', who });
  goFor(work, who, by, (feet) => -feet, true);
});

addTask('turned-away', (work, { who }) => {
  const { order, turn } = work.state.encounter;
  if (order[turn] === who && turnedBy(work.state, who)) endTurn(work);
});
