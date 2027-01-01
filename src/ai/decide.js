// The tactics: chooses one option at a time, from what the creature's side can see.
//
//   decide(state, profiles)            the option to take now, with the reasons in its `thinking`
//   decide(state, profiles, 'full')    the same, after playing the best few turns forward
//
// Both weigh whole turns: where to stand, the action, the Bonus Action and what is free. The fast
// tactics take the turn with the best odds. The full ones look ahead first (ahead.js), and only do so
// when there is more than one turn worth comparing.
//
// Nothing is remembered between two choices. After each step the whole turn is thought through
// again, so a miss, a Reaction or a friend falling changes the plan.

import { legalOptions, observe, whoDecides, whyNot } from '../rules/fight.js';
import { distance, parseSquare } from '../core/grid.js';
import { coverFrom } from '../core/sight.js';
import { fullProfile } from './profile.js';
import { arcaneSteps, changesFor } from './arcane.js';
import { arbanisSteps } from './arbanis.js';
import { bardWarlockSteps } from './bard-warlock.js';
import { brewSteps } from './brews.js';
import { doorSteps } from './doors.js';
import { holySteps } from './holy.js';
import { itemSteps } from './items.js';
import { martialSteps } from './martial.js';
import { bloodHawkSteps } from './blood-hawk.js';
import { inkedDebtSteps } from './inked-debt.js';
import { cantSteps } from './cant.js';
import { fallenSpireSteps } from './fallen-spire.js';
import { firstSongSteps, shelterAt } from './first-song.js';
import { lampSteps } from './lampbearer.js';
import { ledgerSteps } from './ledger-keeper.js';
import { atImage, mirageSteps } from './mirage.js';
import { spellwiseSteps } from './spellwise.js';
import { wyrmguardSteps } from './wyrmguard.js';
import { stillhandSteps } from './stillhand.js';
import { departures, fromAfar, highestSteps, inStoppedTime } from './highest.js';
import { wildSteps } from './wild.js';
import { wildNightSteps } from './wild-night.js';
import { monsterSteps } from './monsters.js';
import { answerFor } from './react.js';
import { inOrder, playForward, rousedBy, undoes } from './ahead.js';
import { aidOf, bestFrom, endsOther, extrasOf, feetOut, goalOf, goesWith, likedRange, slotOf, placesOf, placeWorth, plansFor, turnsFor, usesOf, wayHarm, waysOut } from './options.js';
import { dangerAt, harm, lookAt, price, ruleWorth, shareLost, worth, worthOn } from './score.js';

/** Below this, something isn't worth doing. */
const LITTLE = 0.05;
/** How many whole turns are played forward. */
const COMPARED = 8;
/** More than any score: what one of the profile's "always" rules asks for (score.js). */
const ALWAYS = 500;
/** More than several of those rules together. */
const FIRST = 10000;
/** The feet that most creatures can't cross in a turn and still strike. */
const AWAY = 45;
/** How much of the first impression counts beside what looking ahead says. */
const IMPRESSION = 0.25;
const round = (value) => Math.round(value * 100) / 100;

/** The profile of a creature: the one of its own, of its kind, or an ordinary one. */
const profileOf = (state, id, profiles) => fullProfile(profiles?.get(state.profiles[id]));

/** What a Dreadful Step does to everyone beside it, a friend counting for more than an enemy (archfey-patron.json). */
const dreadful = (scene) => {
  const { me, friends, standing } = scene;
  if (!me.dreadful) return 0;
  const beside = (x) => x.space && distance(scene.grid, me.space, x.space) <= 5;
  const hurt = (list) => list.filter(beside).reduce((sum, x) => sum + worthOn(scene, me.dreadful, x), 0);
  return hurt(standing) - 1.5 * hurt(friends.filter((x) => x !== me && !x.down));
};

/**
 * @param {object} state the fight
 * @param {Map<string, object>} [profiles] the tactics profiles by name (content.profiles). To
 *   change someone's settings during a fight, give another map
 * @param {'fast'|'full'} [tactics] whether to look ahead
 * @returns {object} an option for applyOption
 */
export function decide(state, profiles, tactics = 'fast') {
  if (!['fast', 'full'].includes(tactics)) throw new Error(`There are no "${tactics}" tactics. They are "fast" or "full".`);
  const who = whoDecides(state);
  if (who === null) throw new Error('The fight is over, so there is nothing to choose.');
  const { side } = state.encounter.combatants.find(({ id }) => id === who);
  const scene = lookAt(observe(state, side), who, profileOf(state, who, profiles));
  const ahead = tactics === 'full';
  if (scene.view.choice) {
    const options = legalOptions(state);
    const answer = answerFor(scene, options, ahead);
    // A Legendary Action with its own targets or place is a guess. As it was listed, it always works.
    const changed = answer.action.targets || answer.action.area;
    return changed && whyNot(state, answer).length ? options.find(({ id }) => id === answer.id) : answer;
  }
  return takeTurn(state, scene, ahead);
}

/**
 * Whether staying out of reach, in the air or under the ground, would only put the fight off (P28):
 * it has nothing that reaches farther than its claws, and nobody on its side fights on the ground
 * meanwhile. Nothing that reaches far works from under the ground.
 */
const isStuckApart = ({ me, friends }, uses) => (me.flies || me.idled || me.space.altitude !== 0)
  && (me.space.altitude < 0 || !uses.some(({ reach, targets }) => reach >= 15 && targets.some(({ x }) => !x.friend)) && !(me.idled && me.flies && me.strikes.some(({ melee }) => !melee)))
  && !friends.some((x) => x !== me && !x.down && x.space && !(x.space.altitude >= 10) && !(x.space.altitude < 0));

function takeTurn(state, scene, ahead) {
  const { me, profile } = scene;
  const end = { id: 'end-turn', who: me.id, kind: 'end-turn', cost: 'none', label: 'End the turn', action: { type: 'next_turn' } };
  // Banished, it has nowhere to go and nobody to reach. In a Maze or a Magic Jar it has something to do.
  if (!me.space) return fromAfar(scene, legalOptions(state)) ?? end;
  if (!scene.view.can.length && !me.speed && !me.raging) return end;
  // Every step it could take now, with what it is worth.
  const steps = [];
  const add = (value, option, why) => {
    if (value > LITTLE) steps.push({ value, option: { who: me.id, ...option }, why });
  };
  const acted = me.used.action && !me.attacksLeft;
  // Whoever is Incapacitated can't take any action or Bonus Action, and falls out of the air. It can still
  // move: Stunned leaves its Speed alone as well.
  const isOut = me.conditions.includes('incapacitated');
  const mayAct = !me.used.action && !isOut;
  const bonusAction = me.used.bonusAction || isOut;
  // Supreme Sneak needs everyone to look past Three-Quarters Cover or more.
  if (me.isHidden) scene.tucked = scene.standing.every((x) => ['three-quarters', 'total'].includes(coverFrom(scene.grid, x.space, me.space).degree));

  const fleeing = flees(scene);
  const out = fleeing ? waysOut(scene) : [];
  // With nowhere to run to, or held where it stands, it fights on.
  const runs = out.length > 0 && me.speed > 0;
  scene.runs = runs;
  // Whoever runs keeps its action for running, and not for one more attack.
  // Where to drag someone it has Grappled is not something these tactics can judge.
  const listed = legalOptions(state, { tried: false }).filter(({ drags }) => !drags);
  const others = listed.filter(({ to }) => !to);
  const uses = isOut ? [] : usesOf(scene, extrasOf(scene, others)).filter(({ slot }) => !runs || slot !== 'main')
    .map((use) => inStoppedTime(scene, use)).filter(({ targets }) => targets.length);
  // Once it has come to the ground in vain, it waits there, or the other side would find nobody again.
  scene.mustMeet = !runs && (mayAct || me.idled) && isStuckApart(scene, uses);
  const goal = scene.standing.length ? goalOf(scene, uses) : null;
  const aid = scene.standing.length ? aidOf(scene, uses) : null;
  const range = likedRange(scene);
  const worthOf = runs
    ? (space) => -feetOut(scene, out, space) / 5 - harm(scene, dangerAt(scene, me, space))
    // A familiar is there to Help, and minds the danger less than its few Hit Points say.
    // So does a witch's, which attacks: it comes back after the fight (P35).
    : (space) => (me.helper ? 0.3 : me.huntsFor ? 0.6 : 1) * placeWorth(scene, space, goal, range, aid) + shelterAt(scene, space);

  const prone = me.conditions.includes('prone');
  if (runs && others.some(({ id }) => id === 'move:leave')) {
    add(1000, others.find(({ id }) => id === 'move:leave'), 'leaves the fight');
  }
  // Out of everyone's reach first, and then on its way (Etherealness, Ethereal Stride).
  if (runs && mayAct && !me.ethereal && scene.standing.some(({ near }) => near <= 60)) {
    const beyond = others.find(({ action }) => action.type === 'deed' && !action.targets && /^Ethereal(ness| Stride)/.test(action.ability));
    if (beyond) add(950, beyond, 'to get out of reach');
  }
  // Away from all of it at once, with whoever stands beside it (Teleport, Plane Shift).
  if (fleeing) for (const { value, option, why } of departures(scene, others)) add(value, option, why);
  if (prone) {
    // Standing first makes everything after it better, unless there is nothing left to do. So it comes
    // before what an "always" rule asks for as well, but not before running away.
    const stand = others.find(({ action }) => action.type === 'stand');
    if (stand && scene.standing.length) add(runs ? 900 : FIRST, stand, 'gets up');
  }

  const canMove = me.moved < me.speed || (me.speed > 0 && me.moved === 0);
  // Having only just walked away from somewhere, it doesn't walk back before it has done anything. What it
  // thinks of a place can change once it stands there, and it would go to and fro until its Speed is gone.
  const isBack = ({ to, altitude = 0 }) => me.been.some((at) => at.to === to && at.altitude === altitude);
  const moves = canMove && !(prone && steps.length) ? listed.filter((option) => option.to && !isBack(option) && !(isOut && option.altitude > 0)) : [];
  const places = placesOf(scene, isMindless(profile) ? shortest(moves) : moves);
  const { here, plans } = plansFor(scene, uses, places, worthOf);
  const [best] = plans;
  // What is free can be spent already, such as Marked Fate, which works once a round.
  const isLeft = (use) => use.slot !== 'free' || use.targets.some((target) => !whyNot(state, { who: me.id, ...optionOf({ use, target, targets: [target.x.id] }) }).length);
  // To Disengage first, and do what is left of the turn from somewhere that it would be struck at on the way to.
  const slips = !runs && !prone && scene.standing.length ? slipsAway(scene, { others, uses: uses.filter(isLeft), places, worthOf }) : [];
  const compared = ahead && !runs && scene.standing.length ? compare(scene, uses.filter(isLeft), plansFor(scene, uses.filter(isLeft), places, worthOf).plans, slips) : [];

  // What the action is still worth after this. One that would end its Concentration again doesn't count:
  // a ranger went to and fro between Hunter's Mark and Faerie Fire.
  const mainBeside = (first) => (endsOther(here.does.main, first)
    ? bestFrom(scene, uses.filter(({ slot, entry }) => slot === 'main' && !entry.does.concentration), me.space, true).main : here.does.main)?.value ?? 0;
  for (const slot of ['free', 'bonus', 'main']) {
    // Every use it has from here, not only the best, so that the next best can be tried.
    for (const use of uses.filter((u) => u.slot === slot)) {
      const { everyone } = use.entry.does;
      for (const target of everyone ? use.targets.slice(0, 1) : use.targets) {
        // An area can be worth its price for everyone it catches, and not for this one alone.
        const planned = here.does[slot]?.use === use && here.does[slot].target.x === target.x;
        const whole = planned ? here.does[slot] : plansFor(scene, [everyone ? use : { ...use, targets: [target] }], [places[0]], () => 0).here.does[slot];
        if (!whole || !goesWith(whole, here.does.main)) continue;
        // What helps the attacks after it, such as Hunter's Mark, comes first.
        const { mark, modifiers, boost, hastens, flies, cures } = use.entry.does;
        // So does what holds an enemy for them (P31).
        const holds = slot === 'free' && use.entry.action?.multiattack;
        const early = planned && slot !== 'main' && (mark || modifiers || boost || hastens || flies || holds || (cures && target.x === scene.me)) && whole.value > LITTLE ? mainBeside(whole) : 0;
        // A smite is for the hit it has just made, and what is free can still come after it.
        const now = planned && use.entry.does.smites && others.some(({ id }) => id === optionOf(whole).id || id === use.entry.id) ? here.does.free?.value ?? 0 : 0;
        // A charm that the attacks would end comes after them.
        if (slot === 'main' && rousedBy(here.does.bonus, whole)) add(Math.min(whole.value, here.does.bonus.value / 2), optionOf(whole), 'from here');
        else if (undoes(here.does.main, whole)) add(Math.min(whole.value, here.does.main.value / 2), optionOf(whole), 'from here');
        else add(whole.value + early + now, optionOf(whole), 'from here');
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
    // Stoop (P38): straight at someone, for the strike that comes with it.
    const straight = moves.filter(({ straight: at }) => at && scene.standing.some(({ id }) => id === at))
      .sort((a, b) => Number(b.straight === (best.does.main ?? best.does.bonus)?.target.x.id) - Number(a.straight === (best.does.main ?? best.does.bonus)?.target.x.id) || a.feet - b.feet)[0];
    if (gain > LITTLE) add(patient ? Math.min(gain, first / 2) : gain + first, straight ?? best.place.move, `${describe(best)}`);
  }

  // A phantasm hurts it every turn until it sees through it (Phantasmal Force).
  const doubt = others.find(({ id }) => id.startsWith('action:study:phantasm'));
  if (mayAct && doubt) add(doubt.chance * shareLost(18, Math.max(1, me.left), me.max) * worth({ power: Math.max(me.power, 4) }), doubt, 'to see through what hurts it');
  // Nothing to aim at but an image: it looks at that more closely.
  const image = others.find(({ action }) => action.type === 'study' && action.zone && !scene.view.images?.some(({ id }) => id === action.zone));
  if (mayAct && !runs && image && mainBest <= LITTLE) add(image.chance * 0.2 * worth(me) + LITTLE, image, 'to see whether it is real');

  // Someone has hidden, and there is nobody else to strike: it looks for them (page 183).
  if (mayAct && !runs && mainBest <= LITTLE) {
    const option = others.find(({ action }) => action.type === 'search');
    if (option) add((scene.standing.length ? 0.06 : 0.25) * worth(me) + LITTLE, option, 'to find who is hiding');
  }
  // Misty Step, a steed's Fey Step, or a Cape of the Mountebank: a better place without walking there, or without being struck at on the way.
  // So are a monster's Teleport, Leap or Charge (P31), whose list says what is struck at on the way.
  const hops = others.filter(({ action, choose }) => ['cast', 'steed'].includes(action.type) && choose?.to?.squares);
  const free = hops.find(({ action }) => action.free);
  const cast = free ?? hops[0];
  // Steps of the Fey: something more with each Misty Step, Temporary Hit Points or a Dreadful Step.
  const more = cast?.action.spell === 'misty-step' && me.feySteps ? Math.max(dreadful(scene), shareLost(Math.min(5.5, dangerAt(scene, me, me.space)), Math.max(1, me.left), me.max) * worth(me)) : 0;
  const deeds = others.filter(({ action, target, choose }) => action.type === 'deed' && !target && choose?.to?.ways);
  for (const step of scene.standing.length && !runs ? [cast, ...deeds].filter(Boolean) : []) {
    // A Fuming spirit has Advantage on its next attack after its Fey Step, so that comes before the attack (P53).
    const beside = ({ space }) => scene.standing.some((x) => x.space && distance(scene.grid, space, x.space) <= 5);
    const aims = step.steadies && mayAct && mainBest > LITTLE;
    const spots = [places[0], ...(step.choose.to.ways?.map(({ to, at, ...move }) => ({ space: { position: { x: at.x, y: at.y }, size: me.size, altitude: at.altitude ?? 0 }, move, feet: 0 }))
      ?? step.choose.to.squares.map((name) => ({ space: { position: parseSquare(name), size: me.size, altitude: 0 }, move: null, feet: 0 })))];
    const takes = slotOf(step);
    const without = uses.filter(({ slot, entry }) => slot !== takes && !(step.kind === 'spell' && entry.kind === 'spell' && entry.does.level > 0));
    // A Dimension Door gets it away from whoever would drop it. That is no time to save spell slots.
    const nearest = ({ space }) => Math.min(...scene.standing.map((x) => distance(scene.grid, space, x.space)));
    const last = step.action.spell === 'dimension-door' && nearest(me) <= 10 && dangerAt(scene, me, me.space) >= me.left;
    const far = last ? spots.filter((spot) => nearest(spot) >= AWAY) : [];
    const { plans } = plansFor(scene, without, far.length ? far : spots, worthOf);
    // What comes with the step can be reason enough to go to the next best place.
    const to = (aims && plans.find(({ place }) => place !== spots[0] && beside(place))) || (step === cast && more > 0 && plans.find(({ place }) => place !== spots[0])) || plans[0];
    const { plans: afoot } = plansFor(scene, without, places, worthOf);
    const saved = far.length ? 0.5 * worth({ power: Math.max(me.power, 8) }) : 0;
    const gain = to.value - afoot[0].value + saved + (step === cast ? more : 0) + (aims && beside(to.place) ? 0.32 * me.power : 0) - price(scene, step.kind === 'ability' ? { limited: /\/Day|Recharge/.test(step.action.ability) } : step.action.type === 'steed' || step.kind === 'item' ? { limited: true } : step === free && me.feySteps ? { limited: true, share: 1 / me.feySteps } : { level: step.action.slot_level ?? 2 }) * (last ? 0.4 : 1);
    if (to.place !== spots[0]) add(gain, { ...step, action: { ...step.action, to: { ...to.place.space.position, ...(to.place.space.altitude ? { altitude: to.place.space.altitude } : {}) } } }, 'to be somewhere better at once');
  }
  // Nobody it can walk to: a Charge or a Leap first, and then the rest of the way (P31).
  if (mayAct && !runs && goal && mainBest <= LITTLE) {
    const left = me.speed - me.moved + range[1];
    for (const step of deeds.filter(({ cost }) => cost === 'bonus_action')) {
      const near = step.choose.to.ways.map((way) => ({ way, feet: distance(scene.grid, { position: way.at, size: me.size, altitude: way.at.altitude }, goal.space) }))
        .filter(({ feet }) => feet <= left).sort((a, b) => a.feet - b.feet || a.way.feet - b.way.feet)[0];
      if (near) add(Math.max(best.value - here.value, 0) + 0.8 * me.power + LITTLE, { ...step, action: { ...step.action, to: near.way.at } }, `to get to ${goal.name}`);
    }
  }
  // Shut in by a wall that can be broken, it breaks it.
  const batter = others.find(({ action }) => action.type === 'batter' && action.section);
  if (batter && scene.standing.length && mainBest <= LITTLE) add(0.5 * worth(me) / 12 + 0.1, batter, 'to break out');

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
    // Before it has struck, the whole turn has to be better for it. Looking ahead has compared that already.
    const top = Math.max(0, ...steps.map(({ value }) => value));
    // Without looking ahead, giving up the action for it would look better than it is: the enemy comes after it.
    // What it can do as well from here it does first, and it slips away afterwards.
    const better = ({ slips: { cost }, does }) => cost === 'bonus_action' && does.main?.value > mainHere + LITTLE;
    if (reached && !ahead) for (const slip of slips.filter(better)) if (slip.value > best.value + LITTLE) add(top + slip.value - best.value, slip.slips, 'to get away safely');
    // The options say whether there is a Bonus Action left: the Monk's Fleet Step comes on top of one.
    if (acted || !reached) away('bonus');
    if (mayAct && !reached) away('main');
    // Going further, when there is nothing to do where it can get to.
    const wantsMore = runs || (goal && !reached && feetWanted(scene, goal, range) > 0);
    const spent = me.moved > 0 || !moves.length;
    for (const cost of ['bonus_action', 'action']) {
      // With a Speed of 0, a Dash adds nothing (page 179).
      if (!wantsMore || !spent || !me.speed || (cost === 'action' && (!mayAct || reached))) continue;
      // Expeditious Retreat is a Dash as well, for a spell slot.
      const option = others.find((o) => o.action.type === 'dash' && o.cost === cost) ?? others.find((o) => o.dashes && o.cost === cost);
      if (option) add((option.dashes ? -price(scene, { level: 1, concentration: true }) : 0) + (worth(me) / 12) * (runs ? 3 : 0.4 + profile.aggression) + 0.2, option, runs ? 'to run away' : `to reach ${goal.name}`);
    }
    // To Dodge up there for ever ends nothing, when it could go and strike instead (P28).
    if (mayAct && !reached && !(scene.mustMeet && best.does.main?.value > 0)) {
      // Whoever runs away and stands among its enemies gets out, instead of Dodging there until it falls.
      const slip = runs && !me.disengaged && profile.cunning >= 0.3 && moves.some(({ provokes }) => provokes)
        && Math.min(...places.map(({ space }) => feetOut(scene, out, space))) < feetOut(scene, out, me.space)
        && others.find(({ action, cost }) => action.type === 'disengage' && cost === 'action');
      const option = slip || others.find(({ action }) => action.type === 'dodge');
      if (option) add(0.4 * threat + 0.06, option, slip ? 'to get away safely' : 'nothing better to do');
    }
    if (!bonusAction && acted && profile.cunning >= 0.5) {
      const option = others.find(({ action, cost }) => action.type === 'hide' && cost === 'bonus_action');
      if (option && !scene.standing.some((x) => x.near <= 5)) add(0.1 * worth(me) + 0.3 * threat, option, 'to be hard to find');
    }
    // A beast with Exceptional Training Dodges with its Bonus Action once it has struck (P53).
    const guard = acted && others.find(({ action, cost }) => action.type === 'dodge' && cost === 'bonus_action');
    if (guard) add(0.4 * threat + 0.03, guard, 'to be harder to hit');
    // Another action, once the first is spent and there is still something to use it on.
    for (const entry of scene.view.can) {
      if (!entry.does.extraAction || !me.used.action || me.attacksLeft) continue;
      // Not to wake the only ones left, whom it has just dazed itself.
      if (scene.standing.every((x) => x.dazed && me.keeps?.some(({ on, condition }) => on === x.id && condition))) continue;
      const again = bestStrike(scene, places);
      const rule = ruleWorth(scene, entry, null);
      const value = again - price(scene, entry.does) + (again > 0 ? rule : 0);
      add(value, others.find(({ id }) => id === entry.id) ?? { id: entry.id, kind: entry.kind, cost: entry.cost, label: titleOf(entry), action: entry.action }, 'to act again');
    }
    // An attack that a feature gives for a Bonus Action, such as War Priest's.
    for (const entry of scene.view.can) {
      if (!entry.does.grants || entry.cost !== 'bonus_action' || bonusAction || runs) continue;
      const option = others.find(({ id }) => id === entry.id);
      const extra = bestStrike(scene, places.slice(0, 1), entry.does.grants);
      if (option && extra > 0) add(extra - price(scene, entry.does) + ruleWorth(scene, entry, null), option, 'to attack once more');
    }
  }

  if (!runs) {
    const attacksOnly = uses.filter(({ entry, slot }) => entry.kind === 'attack' && slot === 'main');
    const strikes = (how, anywhere = false) => {
      const mine = { ...me, ...how };
      const there = { ...scene, me: mine, friends: scene.friends.map((y) => (y === me ? mine : y)) };
      return Math.max(0, ...(anywhere ? places.map(({ space }) => space) : [me.space]).map((space) => bestFrom(there, attacksOnly, space, !anywhere).main?.value ?? 0));
    };
    const top = Math.max(0, best.value, ...steps.map(({ value }) => value), ...compared.map(({ value }) => value));
    // The best turn may have a spell in it, or something else that isn't an attack.
    const [{ does: { main: next } = {} } = {}] = compared;
    const known = { casts: Boolean(next && next.use.entry.kind !== 'attack'), options: others, strikes, elsewhere: best.value, main: mainHere, stay: here.stand, acted, reached: mainHere > LITTLE };
    // For a steed's Dash and Disengage: nobody it can get to, or no way there without being struck at.
    const wants = goal !== null && mayAct && mainBest <= LITTLE && feetWanted(scene, goal, range) > 0;
    const unsafe = !me.disengaged && best !== here && Boolean(best.place.move?.provokes?.length);
    for (const { first, value, option, why } of [
      ...martialSteps(scene, known),
      ...bloodHawkSteps(scene, known),
      ...inkedDebtSteps(scene, known),
      ...fallenSpireSteps(scene, known),
      ...firstSongSteps(scene, { ...known, best }),
      ...lampSteps(scene, { options: others, bonus: [here, best].map(({ does }) => does.bonus).reduce((a, b) => ((b?.value ?? 0) > (a?.value ?? 0) ? b : a)) }),
      ...ledgerSteps(scene, { ...known, bonus: Math.max(0, ...[best, here].map(({ does }) => does.bonus?.value ?? 0)) }),
      ...mirageSteps(scene, { options: others, uses, best, plans, worthOf, main: mainHere, bound: boundFor(me, steps), bonus: [here, best].map(({ does }) => does.bonus).reduce((a, b) => ((b?.value ?? 0) > (a?.value ?? 0) ? b : a)) }),
      ...spellwiseSteps(scene, known),
      ...wyrmguardSteps(scene, known),
      ...cantSteps(scene, known),
      ...stillhandSteps(scene, known),
      ...wildNightSteps(scene, known),
      ...holySteps(scene, { options: others, wants, unsafe }),
      ...arcaneSteps(scene, { options: others, elsewhere: mainBest, wants }),
      ...arbanisSteps(scene, { options: others, bonus: Math.max(0, ...[best, here].map(({ does }) => does.bonus?.value ?? 0)) }),
      ...wildSteps(scene, { options: others, elsewhere: mainBest, acted }),
      ...bardWarlockSteps(scene, { options: others, elsewhere: mainBest }),
      ...highestSteps(scene, { options: others, uses, elsewhere: mainBest }),
      ...itemSteps(scene, { options: others }),
      ...brewSteps(scene, { options: others, uses, bonus: Math.max(0, ...[best, here].map(({ does: { bonus } }) => (bonus?.use.entry.action?.item === 'fleetfoot-tonic' ? 0 : bonus?.value ?? 0))) }),
      ...monsterSteps(scene, { options: others, here: mainHere, acted, moves }),
    ]) {
      add(first && value > LITTLE ? top + value : value, option, why);
    }
  }

  // Whoever runs away gets out from beside an enemy with a Step, and walks on from there.
  if (runs) {
    const top = Math.max(0, ...steps.map(({ value }) => value));
    for (const { value, option, why } of top < 900 ? mirageSteps(scene, { options: others, uses, best, plans, worthOf, main: 0, bonus: null, runs }) : []) add(top + value, option, why);
  }

  // A closed door on its way, when it can't do anything to anyone without opening it.
  if (scene.standing.length) {
    const top = Math.max(0, ...steps.map(({ value }) => value));
    for (const { value, option, why } of doorSteps(scene, { options: others, moves, uses, goal, out: runs ? out : null, busy: !runs && mainBest > LITTLE })) add(top + value, option, why);
  }

  steps.sort((a, b) => b.value - a.value);
  if (compared.length) {
    // Other things, such as getting up or acting again, keep their turn when they are worth more.
    const rest = steps.find(({ why }) => !PLANNED.test(why));
    for (const [i, turn] of compared.entries()) {
      if (rest?.value > Math.max(turn.value, 0) + LITTLE) break;
      const step = stepOf(scene, turn, here, me);
      const option = step && allowed(state, step);
      if (option) return { ...option, thinking: comparison(option, compared.slice(i)) };
    }
  }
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
  // Every enemy left is banished, and there is nothing more to get ready: it brings them back.
  const back = runs ? null : others.find(({ action }) => action.type === 'end_concentration');
  if (back) return { who: me.id, ...back, thinking: { chosen: back.label, score: 0, why: 'to finish the ones it sent away', next: [] } };
  return end;
}

/** The reasons of steps that belong to a whole turn, which looking ahead has compared. */
const PLANNED = /^(from here|for |despite the danger)/;

/**
 * Whole turns that begin with Disengage, as a Bonus Action or as the action, and go somewhere that it
 * would be struck at on the way to. What Disengage takes is left out of the rest of the turn.
 */
function slipsAway(scene, { others, uses, places, worthOf }) {
  const { me, profile } = scene;
  // To slip away for ever ends nothing, when only a fight close by can end it.
  if (scene.mustMeet || me.disengaged || profile.cunning < 0.3 || !places.some(({ move }) => move?.provokes?.length)) return [];
  return [['bonus_action', 'bonus'], ['action', 'main']].flatMap(([cost, slot]) => {
    const option = others.find((o) => o.action.type === 'disengage' && o.cost === cost);
    if (!option) return [];
    const [turn] = plansFor(scene, uses.filter((use) => use.slot !== slot), places, worthOf, { disengaged: true }).plans;
    return turn.place.move?.provokes?.length ? [{ ...turn, slips: option }] : [];
  });
}

/** The best whole turns, played forward and sorted by how they turn out. */
function compare(scene, uses, plans, slips) {
  let turns = [...turnsFor(scene, uses, plans, COMPARED), ...slips].sort((a, b) => b.value - a.value);
  if (!turns.length) return [];
  // An "always" rule isn't up for discussion, only how to follow it.
  const [{ value: most }] = turns;
  if (most > ALWAYS) turns = turns.filter(({ value }) => value > most - ALWAYS);
  if (turns.length < 2) return [];
  const results = playForward(scene, turns);
  return turns.map((turn, i) => {
    const { main, bonus, free } = turn.does;
    // The board knows nothing of prices, rules, walls or the danger on the way.
    const costs = [main, bonus, free].reduce((sum, choice) => sum + (choice?.target.extra ?? 0) + (choice?.target.ahead ?? 0), 0);
    return { ...turn, score: results[i] + costs + turn.stand + IMPRESSION * (turn.value - turn.stand - costs) };
  }).sort((a, b) => b.score - a.score);
}

/** The next step of a whole turn: what can be done from here as well as from there, then the move. */
function stepOf(scene, { place, does, slips }, here, me) {
  if (slips) return { who: me.id, ...slips };
  const parts = inOrder(does);
  if (place === here.place) return { who: me.id, ...optionOf(parts[0]) };
  for (const part of parts) {
    if (part.area) continue;
    const now = plansFor(scene, [{ ...part.use, targets: [part.use.targets.find(({ x }) => x === part.target.x)] }], [here.place], () => 0).here.does[part.use.slot];
    if (now && now.value >= part.value - LITTLE && now.targets.length === part.targets.length) return { who: me.id, ...optionOf(now) };
  }
  return place.move && { who: me.id, ...place.move };
}

const turnTitle = ({ does, slips }) => [...(slips ? [slips.label] : []), ...inOrder(does).map((choice) => optionOf(choice).label)].join(', then ');
/** What looking ahead found, for the log: the scores can only be compared with each other. */
const comparison = (option, [first, ...rest]) => ({
  chosen: option.label,
  score: round(first.score),
  why: `after looking ahead: ${turnTitle(first)}`,
  next: rest.slice(0, 2).map((turn) => ({ label: turnTitle(turn), score: round(turn.score) })),
});

/** A use from a place, as an option for applyOption. */
function optionOf(choice) {
  const { use, target, targets, area, change } = choice;
  const { entry } = use;
  if (entry.ways) {
    const { who, does, ...option } = entry.ways.get(target.x.id);
    return option;
  }
  const chosen = { ...entry.action, ...target.change, ...change };
  const action = { ...chosen, ...(use.scene && entry.kind === 'spell' ? changesFor(use.scene, choice, chosen) : {}) };
  if (target.x.decoy) return atImage(use.scene.me, action, target.x);
  const { id: aimedAt, name } = target.x;
  const aimed = !area && entry.aim !== 'self' && !entry.does.everyone;
  if (['spell', 'ability'].includes(entry.kind) || action.type === 'cast') action.targets = aimed ? targets : [];
  else if (aimed) action.target = aimedAt;
  // Everyone in reach at once, as with Intimidating Presence.
  // Turn Undead is used on oneself, though, and the engine asks for no first target there.
  // A saving throw effect of a monster names them all alike (Whelm).
  if (entry.does.everyone) Object.assign(action, { targets }, entry.aim === 'self' || action.type === 'save_action' ? {} : { target: targets[0] });
  if (area) action.area = area;
  // Whom a witch sends at the creature that she curses (Witch 2.0).
  const sent = entry.does.sends?.[aimedAt];
  if (sent) action.commands = sent.id;
  return {
    id: aimed ? `${entry.id}:${aimedAt}` : entry.id,
    kind: entry.kind,
    cost: entry.cost,
    label: `${titleOf(entry)}${target.change?.word ? ` (${target.change.word})` : ''}${aimed ? aimedLabel(entry, target.x) : ''}`,
    ...(aimed ? { target: aimedAt } : {}),
    action,
  };
}

/** " at Ogre". A potion is " for Cleric", and one that is drunk needs no name. */
const aimedLabel = ({ kind, action }, { id, name, friend }) => (kind === 'item' && friend ? id === action.id ? '' : ` for ${name}` : ` at ${name}`);

/** What can be left off an attack, the least important first. */
const EXTRAS = [['metamagic_more', 'overchannel', 'metamagic'], ['cunning', 'technique', 'mastery'], ['brutal'], ['two_handed'], ['force_damage'], ['damage_type'], ['riders']];

/** The option if it can be taken, without the extras if those are what is refused, or null. */
function allowed(state, option) {
  if (option.kind === 'move' && option.to) return option; // the list of moves is never a guess
  if (!whyNot(state, option).length) return option;
  let action = { ...option.action };
  for (const extras of EXTRAS) {
    if (!extras.some((name) => name in action)) continue;
    // Quickened Spell and Distant Spell are why the option is there at all.
    const needed = (name) => name === 'metamagic' && ['quickened', 'distant', 'careful'].includes(action.metamagic.option);
    action = Object.fromEntries(Object.entries(action).filter(([name]) => !extras.includes(name) || needed(name)));
    if (!whyNot(state, { ...option, action }).length) return { ...option, action };
  }
  return null;
}

const titleOf = ({ id, does, action, kind, label }) => {
  if (label) return label;
  if (kind === 'attack') return `${does.attack}${action.thrown ? ' (thrown)' : ''}`;
  const words = (action.spell ?? action.ability ?? action.feature.split(':').at(-1)).replaceAll('-', ' ');
  const how = id.includes(':slot-') ? ` (level ${action.slot_level} slot)` : '';
  return `${words[0].toUpperCase()}${words.slice(1)}${how}`;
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

/** The best attack it could still make this turn, had it another action, or what a feature gives. */
function bestStrike(scene, places, { attack = '*', count = scene.me.attacksPerAction } = {}) {
  const { me } = scene;
  let best = 0;
  for (const s of me.strikes) {
    if (attack !== '*' && s.name !== attack) continue;
    const does = { roll: 'attack', bonus: s.bonus, critical: 20, melee: s.melee, damage: { dice: s.damage, flat: 0, types: [] } };
    const reach = s.melee ? s.reach : s.range;
    for (const x of scene.standing) {
      if (places.some(({ space }) => distance(scene.grid, space, x.space) <= reach)) best = Math.max(best, worthOn(scene, does, x, { attacks: count }));
    }
  }
  return best;
}

/** Where it is about to teleport to, when that is the best of what it could do now. */
function boundFor(me, steps) {
  const next = steps.reduce((a, b) => (b.value > a.value ? b : a), { value: 0 });
  const to = next.option?.action.type === 'cast' && next.option.action.to;
  return to ? { position: { x: to.x, y: to.y }, size: me.size, altitude: to.altitude ?? 0 } : null;
}

/** Whether its profile says it has had enough. */
function flees(scene) {
  const { me, profile } = scene;
  const { whenHpBelow, whenLeaderFalls } = profile.retreat;
  return me.sent || (me.left < whenHpBelow * me.max && !nearlyWon(scene)) || (whenLeaderFalls && leaderless(scene));
}
/** Whether the enemies still standing should fall well before they could drop it (P34). Only a clever one sees that. */
function nearlyWon({ me, friends, standing, profile }) {
  if (profile.cunning < 0.5 || !standing.length) return false;
  const sum = (list, of) => list.reduce((all, x) => all + of(x), 0);
  const ours = sum([me, ...friends.filter((x) => x !== me && !x.down)], ({ power }) => power);
  const rounds = sum(standing, ({ left }) => left) / Math.max(ours, 1);
  return 2 * rounds * sum(standing, ({ power }) => power) <= me.left;
}
/** The leader is whoever looks most dangerous on its side, if that is only one. */
function leaderless({ view, me }) {
  const side = view.creatures.filter((x) => x.side === me.side);
  const top = Math.max(...side.map(({ looks }) => looks ?? 0));
  const leaders = side.filter(({ looks }) => looks === top);
  return leaders.length === 1 && leaders[0].id !== me.id && side.length > 1 && (leaders[0].down || leaders[0].dead);
}
