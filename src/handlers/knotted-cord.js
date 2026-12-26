// The witch's Knotted Cord and Iron Nail (witch_build_kit_rules.md V4), which answer an enemy's step:
//
//   Knotted Cord: when an enemy moves into or out of her reach of 5 feet, it makes a Strength save,
//     or its Speed is 0 until the start of its next turn.
//   Iron Nail: when a Fey, Fiend or Undead moves into her reach, it takes 3d8 Piercing damage and its
//     Speed is 0 until the start of its next turn.
//
// Each costs a charm charge and her Reaction.
//
// D20: coming in is answered in the square it has just stepped into, and going out just before it
// leaves. Being pushed or pulled never brings either moment (movement.js). It isn't an Opportunity
// Attack, so Disengage doesn't stop it. Against someone under her Marked Fate, a Seer can spend a
// use of that instead of the Reaction.

import * as engine from '../../engine/dist/index.js';
import { around, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addReaction } from '../rules/moments.js';
import { crosses } from '../rules/movement.js';

const REACH = 5;

function ways(state, who, moment, charm) {
  const { mover, charmed = [] } = moment;
  const me = memberOf(state, who);
  if (me.character === null || charmed.includes(`${who}:${charm}`) || isDown(state, me) || me.side === memberOf(state, mover).side) return [];
  if (crosses(state, who, moment, REACH) !== (moment.kind === 'enters_reach' ? 'in' : 'out')) return [];
  const { build, state: now } = state.characters[me.character];
  const own = engine.computePlaySheet(build, now, around(state).catalog).actions.find(({ key }) => key.endsWith(`:${charm}`));
  if (!own) return [];
  const action = { type: 'feature', id: who, feature: own.key, target: mover };
  const label = `${own.name} on ${memberOf(state, mover).name}`;
  return [
    { id: 'reaction', label, action },
    { id: 'fate', label: `${label} (Marked Fate, no Reaction)`, cost: 'free', action: { ...action, fate: true } },
  ].filter((way) => engineCheck(state, way.action).length === 0);
}

for (const [charm, kind, name] of [
  ['knotted-cord', 'enters_reach', 'knotted-cord-in'],
  ['knotted-cord', 'leaves_reach', 'knotted-cord-out'],
  ['iron-nail', 'enters_reach', 'iron-nail'],
]) {
  addReaction({
    id: name,
    moment: kind,
    choices: (state, who, moment) => ways(state, who, moment, charm).map(({ action, ...way }) => ({ ...way, target: moment.mover })),
    take(work, who, moment, choice) {
      const { action } = ways(work.state, who, moment, charm).find(({ id }) => id === choice);
      // One step is one chance: with Marked Fate she would still have her Reaction for another.
      const { asking } = work.state;
      const top = asking.at(-1);
      work.state.asking = [...asking.slice(0, -1), { ...top, moment: { ...moment, charmed: [...(moment.charmed ?? []), `${who}:${charm}`] } }];
      work.act(action);
    },
  });
}
