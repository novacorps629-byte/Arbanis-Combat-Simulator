// P02 engine trial: how long do lists of legal options and tried-out actions take?
//
//   node test/engine-trial/options.js [fights] [rounds of each]

import { applyEncounterAction, checkAction, combatantOptions, currentCombatant, reachableSquares } from '../../engine/dist/node.js';
import { setUpFight1, takeTurn } from './fight.js';

const FIGHTS = Number(process.argv[2] ?? 3);
const ROUNDS = Number(process.argv[3] ?? 4);

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const time = (work) => {
  const started = performance.now();
  work();
  return performance.now() - started;
};

const actions = [];
const lists = { character: [], monster: [] };
const moves = [];
const tries = [];
const checks = [];
for (let seed = 1; seed <= FIGHTS; seed++) {
  const fight = setUpFight1(seed);
  const act = fight.act;
  fight.act = function (action) {
    const started = performance.now();
    const r = act.call(this, action);
    actions.push(performance.now() - started);
    return r;
  };
  while (!fight.winner() && fight.encounter.round <= ROUNDS) {
    const c = currentCombatant(fight.encounter);
    if (!fight.isDown(c)) {
      const { encounter } = fight;
      const kind = c.character ? 'character' : 'monster';
      lists[kind].push(time(() => combatantOptions(encounter, c.id, fight.context())));
      moves.push(time(() => reachableSquares(encounter, c.id, fight.context())));
      if (c.id === 'wizard') {
        // 200 different things this Wizard could try from here: every square and every target.
        const possible = [
          ...reachableSquares(encounter, c.id, fight.context()).squares.map(({ x, y }) => ({ type: 'move', id: c.id, to: { x, y } })),
          ...fight.standing('enemies').map((x) => ({ type: 'cast', id: c.id, spell: 'fire-bolt', targets: [x.id] })),
        ];
        const some = Array.from({ length: 200 }, (_, i) => possible[(i * 7) % possible.length]);
        // The dice of a try are thrown away: the fight's own dice must not move.
        const context = { ...fight.context(), rng: { int: (min, max) => Math.floor((min + max) / 2) } };
        tries.push(time(() => some.forEach((action) => {
          try {
            applyEncounterAction(encounter, action, context);
          } catch (error) {
            if (error.name !== 'EncounterError') throw error;
          }
        })));
        checks.push(time(() => some.forEach((action) => checkAction(encounter, action, context))));
      }
    }
    takeTurn(fight);
    if (!fight.winner()) fight.act({ type: 'next_turn' });
  }
}

const show = (what, list) =>
  console.log(`${what}: ${middle(list).toFixed(1)} ms in the middle, ${Math.max(...list).toFixed(1)} ms at most (${list.length} timed)`);
show('One action applied', actions);
show("A list of legal options, for a character's turn", lists.character);
show("A list of legal options, for a monster's turn", lists.monster);
show('Squares it can move to', moves);
show('200 possible actions tried from one position', tries);
show('200 possible actions only checked for legality', checks);
