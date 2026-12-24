// The witch's Knotted Cord (witch_build_kit_rules.md V4): when an enemy moves into or out of her
// reach of 5 feet, she can spend a charm charge and her Reaction. The enemy makes a Strength save,
// or its Speed is 0 until the start of its next turn.
//
// D20: coming in is answered in the square it has just stepped into, and going out just before it
// leaves. Being pushed or pulled never brings either moment (movement.js). It isn't an Opportunity
// Attack, so Disengage doesn't stop it. Against someone under her Marked Fate, a Seer can spend a
// use of that instead of the Reaction.

import * as engine from '../../engine/dist/index.js';
import { around, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addReaction } from '../rules/moments.js';
import { crosses } from '../rules/movement.js';

const CORD = 'knotted-cord';
const REACH = 5;

function ways(state, who, moment) {
  const { mover, corded = [] } = moment;
  const me = memberOf(state, who);
  if (me.character === null || corded.includes(who) || isDown(state, me) || me.side === memberOf(state, mover).side) return [];
  if (crosses(state, who, moment, REACH) !== (moment.kind === 'enters_reach' ? 'in' : 'out')) return [];
  const { build, state: now } = state.characters[me.character];
  const cord = engine.computePlaySheet(build, now, around(state).catalog).actions.find(({ key }) => key.endsWith(`:${CORD}`));
  if (!cord) return [];
  const action = { type: 'feature', id: who, feature: cord.key, target: mover };
  const label = `${cord.name} on ${memberOf(state, mover).name}`;
  return [
    { id: 'reaction', label, action },
    { id: 'fate', label: `${label} (Marked Fate, no Reaction)`, cost: 'free', action: { ...action, fate: true } },
  ].filter((way) => engineCheck(state, way.action).length === 0);
}

for (const [kind, name] of [['enters_reach', `${CORD}-in`], ['leaves_reach', `${CORD}-out`]]) {
  addReaction({
    id: name,
    moment: kind,
    choices: (state, who, moment) => ways(state, who, moment).map(({ action, ...way }) => ({ ...way, target: moment.mover })),
    take(work, who, moment, choice) {
      const { action } = ways(work.state, who, moment).find(({ id }) => id === choice);
      // One step is one chance: with Marked Fate she would still have her Reaction for another.
      const { asking } = work.state;
      const top = asking.at(-1);
      work.state.asking = [...asking.slice(0, -1), { ...top, moment: { ...moment, corded: [...(moment.corded ?? []), who] } }];
      work.act(action);
    },
  });
}
