// Answer for It, the Reaction of Commander Holm (sheets of 25 December 2026, D178): "when an ally he
// sees within 30 ft. drops to 0 HP, he moves up to his Speed toward whoever did it and makes one Mace
// attack."
//
// His move provokes like any other, because the text says nothing else. When he can't get near enough,
// he only comes closer.

import { blockOf, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addReaction, addTask, doNext } from '../rules/moments.js';
import { wayNearer } from '../rules/monster-options.js';
import { feetBetween, spaceOf, startMove } from '../rules/movement.js';
import { canReact, canSee } from '../rules/senses.js';

function answer(state, who, { who: fallen, by }) {
  const [me, friend, them] = [who, fallen, by].map((id) => memberOf(state, id));
  if (me.monster === null || who === fallen || !them?.position || !friend?.position || !me.position) return null;
  if (friend.side !== me.side || them.side === me.side || isDown(state, me) || isDown(state, them)) return null;
  const line = blockOf(state, me)?.reactions.find(({ reacts }) => reacts?.to === 'ally_drops');
  if (!line || !canReact(state, who) || !canSee(state, who, fallen) || feetBetween(state, spaceOf(state, who), spaceOf(state, fallen)) > line.reacts.within) return null;
  const strike = { type: 'attack', id: who, attack: line.reacts.uses, target: by, reaction: true, by_reaction: line.name };
  if (!engineCheck(state, strike).length) return { line, strike, path: [] };
  const way = wayNearer(state, me, [them]);
  return way && { line, strike, path: way.action.path };
}

addReaction({
  id: 'answer-for-it',
  moment: 'dropped',
  choices(state, who, moment) {
    const found = answer(state, who, moment);
    return found ? [{ id: found.line.reacts.uses, label: `${found.line.name}: ${found.path.length ? 'go for' : 'strike'} ${memberOf(state, moment.by).name}`, target: moment.by }] : [];
  },
  take(work, who, moment) {
    const { strike, path } = answer(work.state, who, moment);
    if (!path.length) return void work.act(strike);
    doNext(work, { kind: 'answers', strike });
    startMove(work, { type: 'move', id: who, path }, 0);
  },
});

/** Once he is there, or as near as he gets: the attack, or a Reaction spent on the way alone. */
addTask('answers', (work, { strike }) => {
  const me = memberOf(work.state, strike.id);
  if (!me || isDown(work.state, me) || me.used.reaction) return;
  if (!engineCheck(work.state, strike).length) return void work.act(strike);
  const spent = { type: 'use', id: strike.id, what: 'reaction' };
  if (!engineCheck(work.state, spent).length) work.act(spent);
});
