// The Ready action (SRD 5.2.1, page 186): "First, you decide what perceivable circumstance will
// trigger your Reaction. Then, you choose the action you will take in response to that trigger, or
// you choose to move up to your Speed in response to it."
//
// An option to Ready is one action that holds another, and the trigger as data:
//
//   { type: 'ready', id, trigger, action }
//
//   action    an attack, an Unarmed Strike, a spell, a stat block's save ability or a move, without
//             its target, place or path. Those are chosen when the trigger happens
//   trigger   { on: 'target' }           an enemy moves to where the action can reach it
//             { on: 'near', feet }       an enemy moves to within so many feet
//             { on: 'attacks' }          an enemy attacks
//             { on: 'casts' }            an enemy casts a spell
//             { on: 'falls' }            an ally drops to 0 Hit Points
//             { on: 'turn_ends', of }    that creature is about to end its turn
//             `of`, a creature's id, limits any of the others to that creature
//
// "When the trigger occurs, you can either take your Reaction right after the trigger finishes or
// ignore the trigger." So it is asked at the moments that come once something is done (moments.js),
// with every way to take it as a choice, and the creature that set it off first. All triggers
// but a turn's end need to be seen.
//
// The engine takes the action, casts a readied spell at once and holds it with Concentration, and
// lets go of what is readied at the start of the creature's next turn. The triggers are ours, in
// the state's `readied`.
//
// For a character it is one attack, because Extra Attack is for the Attack action "on your turn". A
// stat block's creature makes the rest of its Multiattack too (D59, the setting "ready.attacks").
// After each attack it is asked for the next one, all with the same Reaction.

import { around, engineCheck, isDead, isDown, goesWith, memberOf, plain, targetRefusal, viewOf } from './fight.js';
import { carriesShield } from './hands.js';
import { addReaction, addTask, ask, doNext, wouldAsk } from './moments.js';
import { castWays, cubesBeside, isHelpful } from './more-options.js';
import { crosses, feetBetween, moveOptions, ridersFor, spaceOf, startMove, withPlace } from './movement.js';
import { canReact, canSee, isHiddenFrom } from './senses.js';

/** What a readied action may say. The rest is chosen at the trigger. */
const HOLDS = {
  attack: ['attack', 'two_handed', 'thrown', 'riders', 'mastery', 'cunning', 'brutal'],
  unarmed: ['option', 'shove'],
  cast: ['spell', 'via', 'slot_level', 'pact', 'loan', 'damage_type', 'metamagic', 'unaffected'],
  save_action: ['ability'],
  move: [],
};
const TRIGGERS = {
  target: 'when an enemy comes where it can be reached',
  near: (feet) => `when an enemy comes within ${feet} feet`,
  attacks: 'when an enemy attacks',
  casts: 'when an enemy casts a spell',
  falls: 'when an ally falls',
  turn_ends: 'at the end of a turn',
};

/** A trigger in words, for the log and the labels. */
export function describeTrigger(state, { on, feet, of }) {
  const text = on === 'near' ? TRIGGERS.near(feet) : TRIGGERS[on];
  if (of === undefined) return text;
  const { name } = memberOf(state, of);
  return on === 'turn_ends' ? `at the end of ${name}'s turn` : text.replace(/an (enemy|ally)/, name);
}

/** Why something can't be readied, apart from what the engine says about it, or null. */
export function readyRefusal(state, who, { trigger, action }) {
  if (!action || !Object.hasOwn(HOLDS, action.type)) return 'Only an attack, a spell, an ability with a saving throw or a move can be readied here.';
  if (action.id !== who) return 'A creature readies its own action.';
  for (const key of Object.keys(action)) {
    if (key !== 'type' && key !== 'id' && !HOLDS[action.type].includes(key)) return `A readied action can't set "${key}".`;
  }
  if (!trigger || typeof trigger !== 'object' || !Object.hasOwn(TRIGGERS, trigger.on)) return `A trigger is one of: ${Object.keys(TRIGGERS).join(', ')}.`;
  if (Object.keys(trigger).some((key) => !['on', 'of', 'feet'].includes(key))) return 'A trigger has only "on", "of" and "feet".';
  if (trigger.on === 'near' && !(Number.isInteger(trigger.feet) && trigger.feet >= 5)) return 'This trigger needs "feet".';
  if (trigger.on === 'turn_ends' ? !memberOf(state, trigger.of) : trigger.of !== undefined && !memberOf(state, trigger.of)) return 'A trigger\'s "of" is the id of a creature.';
  if (trigger.on === 'target' && action.type === 'move') return 'A readied move needs another trigger.';
  const { attacks, save_actions: abilities } = viewOf(state, who);
  if (action.type === 'attack' && !attacks.some(({ name }) => name === action.attack)) return `There is no attack called "${action.attack}".`;
  // A Two-Handed weapon needs both hands, and a one-handed one that uses ammunition a free hand (pages 89 and 90).
  const line = action.type === 'attack' && attacks.find(({ name, weapon }) => weapon && name === action.attack);
  const needsBoth = action.two_handed || ['two-handed', 'ammunition'].some((property) => line?.properties?.includes(property));
  if (needsBoth && carriesShield(state, who)) return `${memberOf(state, who).name} has a Shield in one hand.`;
  if (action.type === 'save_action' && !abilities.some(({ name }) => name === action.ability)) return `There is no ability called "${action.ability}".`;
  return null;
}

// --- options --------------------------------------------------------------------------------------

/** The options to Ready something, each with the trigger that suits it best. */
export function addReadied(state, me, listed, add) {
  const offer = (name, label, trigger, action, more = {}) => {
    const triggers = Object.keys(TRIGGERS)
      .filter((on) => !(on === 'target' && action.type === 'move'))
      .map((on) => (on === 'near' ? { on, feet: 5 } : on === 'turn_ends' ? { on, of: me.id } : { on }));
    add({
      id: `ready:${name}`,
      kind: 'ready',
      cost: 'action',
      label: `Ready: ${label}, ${describeTrigger(state, trigger)}`,
      choose: { trigger: triggers, ...more },
      action: { type: 'ready', id: me.id, trigger, action: { id: me.id, ...action } },
    });
  };
  const seen = new Set();
  const twoHanded = new Set(viewOf(state, me.id).attacks.filter((line) => line.two_handed_damage_parts).map(({ name }) => name));
  for (const { action: { attack, thrown, light_extra: light, cleave, horde, granted, bonus } } of listed.attacks) {
    if (light || cleave || horde || granted || bonus || seen.has(`${attack}${thrown}`)) continue;
    seen.add(`${attack}${thrown}`);
    const action = { type: 'attack', attack, ...(thrown ? { thrown } : {}) };
    const all = attacksOf(state, me.id) > 1 ? 'Multiattack, starting with ' : '';
    offer(`${attack}${thrown ? ':thrown' : ''}`, `${all}${attack}${thrown ? ' (thrown)' : ''}`, { on: 'target' }, action);
    if (twoHanded.has(attack) && !thrown) offer(`${attack}:two_handed`, `${attack} (two hands)`, { on: 'target' }, { ...action, two_handed: true });
  }
  offer('grapple', 'Grapple', { on: 'target' }, { type: 'unarmed', option: 'grapple' });
  offer('prone', 'Knock down', { on: 'target' }, { type: 'unarmed', option: 'shove', shove: 'prone' });
  offer('push', 'Push', { on: 'target' }, { type: 'unarmed', option: 'shove', shove: 'push' });

  const { spells } = around(state).catalog;
  for (const { action, cost, label, slot_levels: levels = [] } of listed.spells) {
    const mechanics = spells[action.spell]?.mechanics;
    // A spell with a casting time of an action, that does something to a creature.
    if (cost !== 'action' || !mechanics || mechanics.no_combat_effect || mechanics.wall || mechanics.summon || mechanics.force) continue;
    const helps = isHelpful(mechanics);
    if (helps ? !mechanics.heal : !harms(mechanics)) continue;
    const { spell, via, slot_level: level, pact, loan } = action;
    const spared = mechanics.save?.spares === 'chosen' ? { unaffected: state.encounter.combatants.filter(({ side }) => side === me.side).map(({ id }) => id) } : {};
    const cast = JSON.parse(JSON.stringify({ type: 'cast', spell, via, slot_level: level, pact, loan, ...spared }));
    offer([spell, via].filter(Boolean).join(':'), label, { on: helps ? 'falls' : 'target' }, cast, levels.length > 1 ? { slot_level: levels } : {});
  }
  // "First, you decide what perceivable circumstance will trigger your Reaction. Then, you choose the
  // action you will take": what a stat block does as a Bonus Action can't be readied (page 187).
  for (const { cost, action: { ability }, label } of listed.save_actions) if (cost !== 'bonus_action') offer(ability, label, { on: 'target' }, { type: 'save_action', ability });
  offer('move', 'move up to its Speed', { on: 'near', feet: 5 }, { type: 'move' });
}

const harms = (mechanics) => Boolean(mechanics.attack || mechanics.save || mechanics.projectiles || mechanics.damage?.length);

// --- the trigger ----------------------------------------------------------------------------------

/** The creature that set off someone's trigger at this moment, or null. */
function setOff(state, who, trigger, action, moment) {
  const { side } = memberOf(state, who);
  const by = moment.mover ?? moment.who;
  if (trigger.of !== undefined && trigger.of !== by) return null;
  if (trigger.on === 'turn_ends') return moment.kind === 'turn_ends' && memberOf(state, by)?.position ? by : null;
  if (by === who || !memberOf(state, by) || !canSee(state, who, by)) return null;
  const isAlly = memberOf(state, by).side === side;
  if (isAlly !== (trigger.on === 'falls')) return null;
  const happened = {
    falls: () => moment.kind === 'dropped',
    attacks: () => moment.kind === 'acted' && moment.attacks,
    casts: () => moment.kind === 'acted' && moment.casts,
    near: () => moment.kind === 'enters_reach' && crosses(state, who, moment, trigger.feet) === 'in',
    // It couldn't be done to the enemy from where it was, and now it can.
    target: () => moment.kind === 'enters_reach' && waysAt(state, who, action, by).length > 0 &&
      !waysAt(withPlace(state, by, moment.from), who, action, by).length,
  };
  return happened[trigger.on]() ? by : null;
}

/** How many attacks a readied attack is. */
function attacksOf(state, who) {
  const whole = memberOf(state, who).monster !== null && state.settings['ready.attacks'] === 'multiattack';
  return whole ? viewOf(state, who).attacks_per_action : 1;
}

/** The ways to aim a readied action at one creature, as the engine's `with`. */
function waysAt(state, who, action, target) {
  const { position } = memberOf(state, target);
  const allowed = (change) =>
    !targetRefusal(state, who, { ...action, ...change, reaction: true }) &&
    !engineCheck(state, { type: 'release', id: who, with: change }).length;
  if (action.type === 'attack' || action.type === 'unarmed') {
    return allowed({ target }) ? [{ change: { target, ...withRiders(state, who, action, { target }) } }] : [];
  }
  const mechanics = action.type === 'cast' ? around(state).catalog.spells[action.spell].mechanics : null;
  const line = mechanics ?? viewOf(state, who).save_actions.find(({ name }) => name === action.ability);
  if (!line.area) {
    return (mechanics ? castWays(state, mechanics, target) : [{ change: {} }])
      .map(({ name, change }) => ({ name, change: { targets: [target], ...change } }))
      .filter(({ change }) => allowed(change));
  }
  // A Cube is placed by its corner square, a Sphere by the point in its middle, and the shapes that
  // start at the creature reach as far as they are long.
  const { x, y } = position;
  const near = feetBetween(state, spaceOf(state, who), spaceOf(state, target)) <= line.area.size;
  const places = [
    ...(line.area.shape === 'cube' ? [] : [{ point: { x: x + 0.5, y: y + 0.5 } }]),
    ...(line.area.shape === 'cube' && around(state).catalog.spells[action.spell]?.range === 'Self' ? cubesBeside(state, memberOf(state, who), line.area.size / 5, { x, y }) : []),
    { point: { x, y } },
    ...(near ? [{ toward: { x, y } }, {}] : []),
  ];
  const area = places.find((place) => allowed({ targets: [], area: place }));
  return area ? [{ change: { targets: [], area } }] : [];
}

/** The extra damage a readied attack can have, for the engine's `with`. */
function withRiders(state, who, action, change) {
  if (action.type !== 'attack' || action.riders) return {};
  const riders = ridersFor(state, who, change.attack ?? action.attack, (list) =>
    !engineCheck(state, { type: 'release', id: who, with: { ...change, riders: list } }).length, change.target);
  return riders.length ? { riders } : {};
}

/** Every way to take what is readied, the creature that set it off first. */
function choices(state, who, moment) {
  const { readied, position } = memberOf(state, who);
  const trigger = state.readied?.[who];
  // Nothing on this plane sets it off for someone on another one, nor can what it does get here.
  if (!position || !readied || readied.made || !trigger || isDown(state, memberOf(state, who)) || !canReact(state, who)) return [];
  const { action } = readied;
  const by = setOff(state, who, trigger, action, moment);
  if (by === null) return [];
  const me = memberOf(state, who);
  if (action.type === 'move') {
    // The way to a place that goes through danger isn't offered when a safe one is.
    return moveOptions(state, me, null, { apart: true }).filter(({ id }) => !id.endsWith(':short')).map(({ to, altitude, feet, label, provokes, crosses: areas, action: { path } }) => ({
      id: altitude < 0 ? `${to}:under` : altitude ? `${to}:${altitude}-up` : to, label: `Readied: ${label}`, to, feet, path,
      ...(altitude ? { altitude } : {}), ...(provokes ? { provokes } : {}), ...(areas ? { crosses: areas } : {}),
    }));
  }
  const helps = action.type === 'cast' && isHelpful(around(state).catalog.spells[action.spell].mechanics);
  const name = action.attack ?? (action.spell && around(state).catalog.spells[action.spell].name) ?? action.ability ??
    { grapple: 'Grapple', prone: 'Knock down', push: 'Push' }[action.shove ?? action.option];
  return state.encounter.combatants
    .filter((x) => (x.side === me.side) === helps && x.position && !isDead(state, x) && (helps || !isHiddenFrom(state, who, x.id)))
    .sort((a, b) => Number(b.id === by) - Number(a.id === by))
    .flatMap((x) => waysAt(state, who, action, x.id).map(({ name: way, change }) => ({
      id: [x.id, way, name].filter(Boolean).join(':'), label: `Readied: ${name}${way ? ` (${way})` : ''} at ${x.name}`, target: x.id, change,
    })));
}

for (const moment of ['enters_reach', 'acted', 'dropped', 'turn_ends']) {
  addReaction({
    id: moment === 'enters_reach' ? 'ready' : `ready-${moment}`,
    moment,
    choices: (state, who, now) => choices(state, who, now).map(({ change, path, ...choice }) => choice),
    take(work, who, now, choice) {
      const { change, path } = choices(work.state, who, now).find(({ id }) => id === choice);
      if (!path) {
        const { action } = memberOf(work.state, who).readied;
        const onward = action.type === 'attack' && attacksOf(work.state, who) > 1;
        if (onward) doNext(work, { kind: 'attack-again', who, made: [plain(action.attack)] });
        work.act({ type: 'release', id: who, with: change, ...(onward ? { onward } : {}) });
        return;
      }
      // It is the creature's own movement, so it can provoke, and stops like any other.
      work.act({ type: 'use', id: who, what: 'reaction' });
      startMove(work, { id: who, path }, 0);
    },
  });
}

// --- the rest of a Multiattack --------------------------------------------------------------------

addTask('attack-again', (work, { who, made }) => {
  // Whoever was called can be gone by what its own attack brought on.
  if (!memberOf(work.state, who)) return;
  const moment = { kind: 'attack_again', who, made };
  if (made.length < attacksOf(work.state, who) && wouldAsk(work.state, moment)) ask(work, moment, { kind: 'after-acting' });
});

/** The attacks that can follow those it has made, on whoever is in reach now. */
function attacksAfter(state, who, made) {
  const me = memberOf(state, who);
  // It is asked once for each attack, and not at all when it can't act any more.
  if (me.readied?.made !== made.length || !me.position || isDown(state, me)) return [];
  if (viewOf(state, who).conditions.includes('incapacitated')) return [];
  const { attacks } = viewOf(state, who);
  const names = [...new Set(attacks.map(({ name }) => name))].filter((name) => goesWith(state, me, made, plain(name)));
  return state.encounter.combatants
    .filter((x) => x.side !== me.side && x.position && !isHiddenFrom(state, who, x.id) && !isDead(state, x))
    .flatMap((x) => names.flatMap((attack) => {
      const ways = [false, true].map((thrown) => ({ target: x.id, attack, thrown }));
      const change = ways.find((way) =>
        !targetRefusal(state, who, { ...me.readied.action, ...way, reaction: true }) &&
        !engineCheck(state, { type: 'release', id: who, with: way }).length);
      if (change) Object.assign(change, withRiders(state, who, me.readied.action, change));
      return change ? [{ id: `${x.id}:${attack}`, label: `Multiattack: ${attack}${change.thrown ? ' (thrown)' : ''} at ${x.name}`, target: x.id, change }] : [];
    }));
}

addReaction({
  id: 'ready-again',
  moment: 'attack_again',
  choices: (state, who, moment) =>
    (who === moment.who ? attacksAfter(state, who, moment.made).map(({ change, ...choice }) => choice) : []),
  take(work, who, { made }, choice) {
    const { change } = attacksAfter(work.state, who, made).find(({ id }) => id === choice);
    doNext(work, { kind: 'attack-again', who, made: [...made, plain(change.attack)] });
    work.act({ type: 'release', id: who, with: change, onward: true });
  },
});

/** Nothing is left to do once everyone has reacted to an attack or a spell. */
addTask('after-acting', () => {});

/** What a `release` does, as the action it was readied as, with its target. */
export function releasedAction(state, action) {
  if (action.type !== 'release') return action;
  return { ...memberOf(state, action.id).readied.action, ...action.with, reaction: true };
}
