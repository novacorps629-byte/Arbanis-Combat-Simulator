// No Farther, the Reaction of a Tomb Knight (sheets of 25 December 2026, D178): "when a creature it
// can see moves within 5 ft. of it, one Longsword attack. On a hit, that creature's Speed is 0 until
// the end of the turn."
//
// It is asked in the square that the creature has just stepped into. It isn't an Opportunity Attack,
// so Disengage doesn't stop it. Being pushed or pulled there never brings the moment (movement.js).

import { blockOf, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addReaction } from '../rules/moments.js';
import { crosses } from '../rules/movement.js';
import { canReact, canSee } from '../rules/senses.js';

function strikes(state, who, moment) {
  const [me, them] = [memberOf(state, who), memberOf(state, moment.mover)];
  if (me.monster === null || !them?.position || me.side === them.side || isDown(state, me) || isDown(state, them)) return [];
  const line = blockOf(state, me)?.reactions.find(({ reacts }) => reacts?.to === 'enters');
  if (!line || !canReact(state, who) || !canSee(state, who, moment.mover) || crosses(state, who, moment, line.reacts.within) !== 'in') return [];
  const action = { type: 'attack', id: who, attack: line.reacts.uses, target: moment.mover, reaction: true, by_reaction: line.name };
  return engineCheck(state, action).length ? [] : [{ id: line.reacts.uses, label: `${line.name}: ${line.reacts.uses} at ${them.name}`, action }];
}

addReaction({
  id: 'no-farther',
  moment: 'enters_reach',
  choices: (state, who, moment) => strikes(state, who, moment).map(({ id, label }) => ({ id, label, target: moment.mover })),
  take: (work, who, moment) => work.act(strikes(work.state, who, moment)[0].action),
});
