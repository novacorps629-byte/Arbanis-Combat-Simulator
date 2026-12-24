// The fast tactics: chooses one option at a time, from what the creature's side can see.
//
//   decide(state, profiles)  the option to take now, with the reasons in its `thinking`
//
// Nothing is remembered between two choices. After each step the whole turn is thought through
// again, so a miss, a Reaction or a friend falling changes the plan. Looking ahead is another
// piece (P12), and so is planning a caster's whole turn.

import { legalOptions, observe, whoDecides, whyNot } from '../rules/fight.js';
import { distance } from '../core/grid.js';
import { fullProfile } from './profile.js';
import { answerFor } from './react.js';
import { feetOut, goalOf, likedRange, placesOf, placeWorth, plansFor, usesOf, wayHarm, waysOut } from './options.js';
import { dangerAt, harm, lookAt, price, ruleWorth, worth, worthOn } from './score.js';

/** Below this, something isn't worth doing. */
const LITTLE = 0.05;
const round = (value) => Math.round(value * 100) / 100;

/** The profile of a creature: the one of its own, of its kind, or an ordinary one. */
const profileOf = (state, id, profiles) => fullProfile(profiles?.get(state.profiles[id]));

/**
 * @param {object} state the fight
 * @param {Map<string, object>} [profiles] the tactics profiles by name (content.profiles). To
 *   change someone's settings during a fight, give another map
 * @returns {object} an option for applyOption
 */
export function decide(state, profiles) {
  const who = whoDecides(state);
  if (who === null) throw new Error('The fight is over, so there is nothing to choose.');
  const { side } = state.encounter.combatants.find(({ id }) => id === who);
  const scene = lookAt(observe(state, side), who, profileOf(state, who, profiles));
  if (scene.view.choice) return answerFor(scene, legalOptions(state));
  return takeTurn(state, scene);
}

function takeTurn(state, scene) {
  const { me, profile } = scene;
  const end = { id: 'end-turn', who: me.id, kind: 'end-turn', cost: 'none', label: 'End the turn', action: { type: 'next_turn' } };
  if (!scene.view.can.length && !me.speed) return end;
  // Every step it could take now, with what it is worth.
  const steps = [];
  const add = (value, option, why) => {
    if (value > LITTLE) steps.push({ value, option: { who: me.id, ...option }, why });
  };
  const acted = me.used.action && !me.attacksLeft;
  const mayAct = !me.used.action;
  const { bonusAction } = me.used;

  const fleeing = flees(scene);
  const out = fleeing ? waysOut(scene) : [];
  // With nowhere to run to, it fights on.
  const runs = out.length > 0;
  // Whoever runs keeps its action for running, and not for one more attack.
  const uses = usesOf(scene).filter(({ slot }) => !runs || slot !== 'main');
  const goal = scene.standing.length ? goalOf(scene, uses) : null;
  const range = likedRange(scene);
  const worthOf = runs
    ? (space) => -feetOut(scene, out, space) / 5 - harm(scene, dangerAt(scene, me, space))
    : (space) => placeWorth(scene, space, goal, range);

  // Where to drag someone it has Grappled is not something these tactics can judge.
  const listed = legalOptions(state, { tried: false }).filter(({ drags }) => !drags);
  const others = listed.filter(({ to }) => !to);
  const prone = me.conditions.includes('prone');
  if (runs && others.some(({ id }) => id === 'move:leave')) {
    add(1000, others.find(({ id }) => id === 'move:leave'), 'leaves the fight');
  }
  if (prone) {
    // Standing first makes everything after it better, unless there is nothing left to do.
    const stand = others.find(({ action }) => action.type === 'stand');
    if (stand && scene.standing.length) add(900, stand, 'gets up');
  }

  const canMove = me.moved < me.speed || (me.speed > 0 && me.moved === 0);
  const moves = canMove && !(prone && steps.length) ? listed.filter(({ to }) => to) : [];
  const places = placesOf(scene, isMindless(profile) ? shortest(moves) : moves);
  const { here, plans } = plansFor(scene, uses, places, worthOf);
  const [best] = plans;

  for (const slot of ['free', 'bonus', 'main']) {
    // Every use it has from here, not only the best, so that the next best can be tried.
    for (const use of uses.filter((u) => u.slot === slot)) {
      for (const target of use.targets) {
        const one = plansFor(scene, [{ ...use, targets: [target] }], [places[0]], () => 0).here.does[slot];
        if (!one) continue;
        const whole = here.does[slot]?.use === use && here.does[slot].target === target ? here.does[slot] : one;
        // What helps the attacks after it, such as Hunter's Mark, comes first.
        const { mark, modifiers } = use.entry.does;
        const early = slot !== 'main' && (mark || modifiers) && whole.value > LITTLE ? here.does.main?.value ?? 0 : 0;
        add(whole.value + early, optionOf(whole), 'from here');
      }
    }
  }
  const mainHere = here.does.main?.value ?? 0;
  const mainBest = best.does.main?.value ?? 0;

  // Moving is worth what the best place gives over this one. When this place is as good for what
  // it wants to do, it does that first and moves afterwards.
  if (best !== here && best.place.move) {
    const gain = best.value - here.value;
    const first = mainHere + (here.does.bonus?.value ?? 0);
    const there = mainBest + (best.does.bonus?.value ?? 0);
    const patient = first > LITTLE && first >= there - LITTLE;
    if (gain > LITTLE) add(patient ? Math.min(gain, first / 2) : gain + first, best.place.move, `${describe(best)}`);
  }

  if (scene.standing.length) {
    const reached = mainBest > LITTLE;
    const threat = harm(scene, dangerAt(scene, me, me.space));
    // Getting away without being struck at.
    const away = (cost) => {
      if (me.disengaged || profile.cunning < 0.3 || !moves.some(({ provokes }) => provokes)) return;
      const safe = places.map((p) => worthOf(p.space) + wayHarm(scene, null) - wayHarm(scene, p.move, true));
      const risky = places.map((p) => worthOf(p.space) - wayHarm(scene, p.move));
      const gain = Math.max(...safe) - Math.max(...risky);
      const option = others.find(({ action, cost: c }) => action.type === 'disengage' && (cost === 'main' ? c === 'action' : c === 'bonus_action'));
      if (option) add(gain, option, 'to get away safely');
    };
    if (!bonusAction && (acted || !reached)) away('bonus');
    if (mayAct && !reached) away('main');
    // Going further, when there is nothing to do where it can get to.
    const wantsMore = runs || (goal && !reached && feetWanted(scene, goal, range) > 0);
    const spent = me.moved > 0 || !moves.length;
    for (const cost of ['bonus_action', 'action']) {
      if (!wantsMore || !spent || (cost === 'action' ? !mayAct || reached : bonusAction)) continue;
      const option = others.find((o) => o.action.type === 'dash' && o.cost === cost);
      if (option) add((worth(me) / 12) * (runs ? 3 : 0.4 + profile.aggression) + 0.2, option, runs ? 'to run away' : `to reach ${goal.name}`);
    }
    if (mayAct && !reached) {
      const option = others.find(({ action }) => action.type === 'dodge');
      if (option) add(0.4 * threat + 0.06, option, 'nothing better to do');
    }
    if (!bonusAction && acted && profile.cunning >= 0.5) {
      const option = others.find(({ action, cost }) => action.type === 'hide' && cost === 'bonus_action');
      if (option && !scene.standing.some((x) => x.near <= 5)) add(0.1 * worth(me) + 0.3 * threat, option, 'to be hard to find');
    }
    // Another action, once the first is spent and there is still something to use it on.
    for (const entry of scene.view.can) {
      if (!entry.does.extraAction || !me.used.action || me.attacksLeft) continue;
      const again = bestStrike(scene, places);
      const rule = ruleWorth(scene, entry, null);
      const value = again - price(scene, entry.does) + (again > 0 ? rule : 0);
      add(value, others.find(({ id }) => id === entry.id) ?? { id: entry.id, kind: entry.kind, cost: entry.cost, label: titleOf(entry), action: entry.action }, 'to act again');
    }
    // An attack that a feature gives for a Bonus Action, such as War Priest's.
    for (const entry of scene.view.can) {
      if (!entry.does.grants || entry.cost !== 'bonus_action' || bonusAction || runs) continue;
      const option = others.find(({ id }) => id === entry.id);
      const extra = bestStrike(scene, places.slice(0, 1));
      if (option && extra > 0) add(extra - price(scene, entry.does) + ruleWorth(scene, entry, null), option, 'to attack once more');
    }
  }
  // What other files add to the list, such as drinking a potion, says what it does itself.
  for (const option of others) {
    if (!option.does || scene.view.can.some(({ id }) => option.id.startsWith(id))) continue;
    // Something for several at once, such as Preserve Life, says what it does to each.
    const parts = (option.does.parts ?? [{ target: option.target ?? me.id, does: option.does }])
      .map(({ target, does }) => ({ does, x: [...scene.friends, ...scene.foes].find(({ id }) => id === target) }))
      .filter(({ x }) => x);
    if (!parts.length) continue;
    const does = parts.reduce((sum, part) => sum + worthOn(scene, part.does, part.x), 0);
    const rule = Math.max(...parts.map((part) => ruleWorth(scene, { ...option, does: part.does }, part.x)));
    add(does + rule - price(scene, option.does), option, 'from here');
  }

  steps.sort((a, b) => b.value - a.value);
  const refused = new Set();
  const thinking = (chosen) => {
    const rest = steps.filter((step) => !refused.has(step) && step.option.id !== chosen.option.id).slice(0, 2);
    return {
      chosen: chosen.option.label,
      score: round(chosen.value),
      why: chosen.why,
      next: rest.map(({ option, value }) => ({ label: option.label, score: round(value) })),
    };
  };
  for (const step of steps) {
    const option = allowed(state, step.option);
    if (option) return { ...option, thinking: thinking(step) };
    refused.add(step);
  }
  return end;
}

/** A use from a place, as an option for applyOption. */
function optionOf({ use, target, targets, area }) {
  const { entry } = use;
  const action = { ...entry.action, ...target.change };
  const { id: aimedAt, name } = target.x;
  const aimed = !area && entry.aim !== 'self';
  if (['spell', 'ability'].includes(entry.kind)) action.targets = aimed ? targets : [];
  else if (aimed) action.target = aimedAt;
  if (area) action.area = area;
  return {
    id: aimed ? `${entry.id}:${aimedAt}` : entry.id,
    kind: entry.kind,
    cost: entry.cost,
    label: aimed ? `${titleOf(entry)} at ${name}` : titleOf(entry),
    ...(aimed ? { target: aimedAt } : {}),
    action,
  };
}

/** The option if it can be taken, without the extras if those are what is refused, or null. */
function allowed(state, option) {
  if (option.kind === 'move' && option.to) return option; // the list of moves is never a guess
  if (!whyNot(state, option).length) return option;
  const { riders, two_handed: twoHanded, ...plain } = option.action;
  if (!riders && !twoHanded) return null;
  for (const action of [{ ...plain, ...(riders ? { riders } : {}) }, plain]) {
    if (!whyNot(state, { ...option, action }).length) return { ...option, action };
  }
  return null;
}

const titleOf = ({ does, action, kind, label }) => {
  if (label) return label;
  if (kind === 'attack') return `${does.attack}${action.thrown ? ' (thrown)' : ''}`;
  const words = (action.spell ?? action.ability ?? action.feature.split(':').at(-1)).replaceAll('-', ' ');
  return `${words[0].toUpperCase()}${words.slice(1)}`;
};
const describe = ({ does, place }) => {
  const { main, bonus } = does;
  const what = main ?? bonus;
  return what ? `for ${titleOf(what.use.entry)} at ${what.target.x.name}` : place.move.provokes ? 'despite the danger' : 'for a better place';
};

/** Fearless and without a thought: it takes the shortest way, whatever stands beside it. */
const isMindless = ({ cunning, priorities }) => cunning < 0.1 && priorities.survive === 0;
function shortest(moves) {
  const quick = new Map();
  for (const move of moves) {
    const name = `${move.to}/${move.altitude ?? 0}`;
    if (!quick.has(name) || move.feet < quick.get(name).feet) quick.set(name, move);
  }
  return [...quick.values()];
}

const feetWanted = (scene, goal, range) => distance(scene.grid, scene.me.space, goal.space) - range[1];

/** The best attack it could still make this turn, had it another action. */
function bestStrike(scene, places) {
  const { me } = scene;
  let best = 0;
  for (const s of me.strikes) {
    const does = { roll: 'attack', bonus: s.bonus, critical: 20, melee: s.melee, damage: { dice: s.damage, flat: 0, types: [] } };
    const reach = s.melee ? s.reach : s.range;
    for (const x of scene.standing) {
      if (places.some(({ space }) => distance(scene.grid, space, x.space) <= reach)) best = Math.max(best, worthOn(scene, does, x, { attacks: me.attacksPerAction }));
    }
  }
  return best;
}

/** Whether its profile says it has had enough. */
function flees(scene) {
  const { me, profile } = scene;
  const { whenHpBelow, whenLeaderFalls } = profile.retreat;
  return me.left < whenHpBelow * me.max || (whenLeaderFalls && leaderless(scene));
}
/** The leader is whoever looks most dangerous on its side, if that is only one. */
function leaderless({ view, me }) {
  const side = view.creatures.filter((x) => x.side === me.side);
  const top = Math.max(...side.map(({ looks }) => looks ?? 0));
  const leaders = side.filter(({ looks }) => looks === top);
  return leaders.length === 1 && leaders[0].id !== me.id && side.length > 1 && (leaders[0].down || leaders[0].dead);
}
