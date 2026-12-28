// Legendary Actions (P33, SRD 5.2.1 page 257): "Immediately after another creature's turn, the
// [monster] can expend a use to take one of the following actions." One moment and one more:
//
//   turn_over          { who, round, acted }   the turn of `who` has ended, and nobody's has
//                                              begun. `acted` has those who took theirs
//   legendary_goes_on  { who, line, step }     the next part of a Legendary Action, when there
//                                              is something to choose for it
//
// A Legendary Action has up to three parts (`partsOf`), and the first is chosen with it: Pounce at a
// place moves there, and asks then whom to Rend. The engine spends the use before anything else
// happens, so that Coffin Nail can spoil it, and then takes every part as an action of its own.

import { squareName } from '../core/grid.js';
import * as engine from '../../engine/dist/index.js';
import { effectOf, legendaryLeft, NOTHING } from '../rules/effects.js';
import { around, blockOf, context, engineCheck, follow, isDead, isDown, memberOf, plain, targetRefusal, viewOf } from '../rules/fight.js';
import { addReaction, addTask, ask, doNext, noteOnMoment, wouldAsk } from '../rules/moments.js';
import { coming, placesFor, wayNearer } from '../rules/monster-options.js';
import { castWays } from '../rules/more-options.js';
import { startMove } from '../rules/movement.js';
import { isHiddenFrom } from '../rules/senses.js';
import { averageOf, squaresToAppear } from '../rules/spell-options.js';

/** What a Legendary Action does, in order: its move or shield, its attack, spell or save, its shock wave. */
export const partsOf = ({ deed, deed_last: last, attacks, uses, casts, save, wave }) => [
  ...(deed && !last ? ['deed'] : []),
  ...(attacks.length || uses || casts || save ? ['strike'] : []),
  ...(deed && last ? ['deed'] : []),
  ...(wave ? ['wave'] : []),
];

/** Whether a creature could take a Legendary Action after this turn, as far as can be seen at a glance. */
const isReady = (state, me, ended) => me.monster !== null && me.id !== ended && Boolean(me.position) && !isDown(state, me)
  && Boolean(blockOf(state, me)?.legendary_actions.length) && legendaryLeft(state, me) > 0;

/** Whether the end of this creature's turn is a moment for anyone's Legendary Actions. */
export const isAwaited = (state, ended) => state.encounter.combatants.some((me) => isReady(state, me, ended));

// --- the choices ----------------------------------------------------------------------------------

/** A choice, with what the engine is to do for it: `action`, or a `path` to go. Never shown to anyone. */
const hidden = ({ action, path, stays, ...choice }) => choice;
const lineOf = (state, me, name) => blockOf(state, me)?.legendary_actions.find((line) => line.name === name);

/** The state in which a creature has begun this action, to ask the engine about its parts. */
function begun(state, me, line) {
  if (me.legendary_owed) return state;
  const combatants = state.encounter.combatants.map((x) => (x.id === me.id ? { ...x, legendary_owed: { action: line.name, done: [] } } : x));
  return follow({ ...state, encounter: { ...state.encounter, combatants } }, state);
}

/** The ways to do one part of a Legendary Action. */
function waysOf(state, me, line, part) {
  const then = begun(state, me, line);
  const title = plain(line.name);
  const base = { id: me.id, legendary: true };
  const others = then.encounter.combatants.filter((x) => x.position && !isDead(then, x) && !isHiddenFrom(then, me.id, x.id));
  const can = (action) => !targetRefusal(then, me.id, action) && !engineCheck(then, action).length;
  if (part === 'deed') return deedWays(then, me, line, { title, base, others, can });
  if (part !== 'strike') return [];

  const attacks = line.attacks.length ? line.attacks : line.uses && blockOf(state, me).actions.find(({ name, attack }) => attack && name === line.uses) ? [line.uses] : [];
  if (attacks.length) {
    return attacks.flatMap((attack) => {
      const does = effectOf(then, { type: 'attack', id: me.id, attack });
      return others.filter((x) => x.side !== me.side).flatMap((x) => {
        const action = { type: 'attack', ...base, attack, target: x.id };
        const how = attacks.length > 1 ? `${title} with ${plain(attack)}` : title;
        return can(action) ? [{ id: `${title}:${plain(attack)}:${x.id}`, label: `${how} at ${x.name}`, target: x.id, does, action }] : [];
      });
    });
  }

  const [cast] = line.casts?.spells ?? [];
  const spell = cast && around(then).catalog.spells[cast.spell];
  const action = spell
    ? { type: 'cast', ...base, spell: cast.spell, via: line.name, ...(spell.level ? { slot_level: cast.level ?? spell.level } : {}) }
    : { type: 'save_action', ...base, ability: line.save ? line.name : line.uses };
  const found = effectOf(then, action);
  // It takes no spell slot, so the tactics needn't save one.
  const does = found && { ...found, level: 0, above: 0, limited: false, ...(line.regains ? { regains: averageOf(line.regains) } : {}) };
  const { targets } = engine.combatantOptions(then.encounter, me.id, context(then), { check: false }).legendary.find(({ action: listed }) => listed.action === line.name) ?? {};
  const label = spell ? `${title}: ${spell.name}` : title;
  if (cast?.note.startsWith('self only')) {
    const own = { ...action, targets: [me.id] };
    return can(own) ? [{ id: `${title}:${me.id}`, label, target: me.id, does, action: own }] : [];
  }
  if (targets?.kind === 'area') {
    // Shown aimed at the first enemy it can reach. Any other place will do as well.
    const { shape } = targets.area;
    const spots = shape === 'emanation' ? [{}] : others.filter((x) => x.side !== me.side)
      .flatMap(({ position: { x, y } }) => (['cone', 'line'].includes(shape) ? [{ toward: { x, y } }] : [{ point: shape === 'cube' ? { x, y } : { x: x + 0.5, y: y + 0.5 } }]));
    const area = spots.find((spot) => can({ ...action, targets: [], area: spot }));
    return area ? [{ id: `${title}:area`, label, does, choose: { area: targets.area }, action: { ...action, targets: [], area } }] : [];
  }
  const ids = others.filter((x) => x.side !== me.side && can({ ...action, targets: [x.id], ...castWays(then, spell?.mechanics, x.id)[0]?.change })).map(({ id }) => id);
  // Command at level 2 is for two, which the engine's list doesn't say.
  const count = Math.max(does?.count ?? 1, targets?.count ?? 1);
  const several = count > 1 && ids.length > 1 ? { choose: { targets: ids, count } } : {};
  return ids.flatMap((id) => castWays(then, spell?.mechanics, id).map(({ name, change }) => ({
    id: [title, name, id].filter(Boolean).join(':'), label: `${label}${name ? ` (${name})` : ''} at ${memberOf(state, id).name}`, target: id, does, ...several,
    action: { ...action, targets: [id], ...change },
  })));
}

/** The places a Legendary Action can take a creature, or whom it can shield. */
function deedWays(state, me, line, { title, base, others, can }) {
  const { deed } = line;
  const action = { type: 'deed', ...base, ability: line.name };
  if (deed.do === 'bolster') {
    const does = { roll: 'none', damage: { ...NOTHING }, temporary: (deed.temp_hp.dice ? averageOf(deed.temp_hp.dice) : 0) + deed.temp_hp.bonus, modifiers: deed.modifiers.map((m) => ({ ...m, until: true })), lays: title, range: deed.feet };
    return others.filter((x) => x.side === me.side && can({ ...action, target: x.id }))
      .map((x) => ({ id: `${title}:${x.id}`, label: `${title} for ${x.name}`, target: x.id, does, action: { ...action, target: x.id } }));
  }
  // Chewers from the Wall, Split Cocoon (P38): where one of them comes out.
  if (deed.do === 'summon') {
    const def = around(state).catalog.monsters[deed.monster];
    const does = coming(def, 1);
    return squaresToAppear(state, me, deed.feet, true, me, engine.spaceForSize(def.size)).map((to) => ({ to, action: { ...action, to } })).filter((way) => can(way.action))
      .map(({ to, action: put }) => ({ id: `${title}:${squareName(to)}`, label: `${title}: ${def.name} at ${squareName(to)}`, to: squareName(to), does, action: put }));
  }
  // The Dead Listen (P38): from which corpse.
  if (deed.do === 'raise') {
    const does = coming(around(state).catalog.monsters[deed.monster], 1);
    return state.encounter.combatants.filter((x) => x.position && isDead(state, x) && can({ ...action, target: x.id }))
      .map((x) => ({ id: `${title}:${x.id}`, label: `${title}: ${x.name} rises`, to: squareName(x.position), does, action: { ...action, target: x.id } }));
  }
  // Mercy (P38): whoever is dying, friend or enemy.
  if (deed.do === 'stabilize') {
    return others.filter((x) => isDown(state, x) && !viewOf(state, x.id).stable && can({ ...action, target: x.id }))
      .map((x) => ({ id: `${title}:${x.id}`, label: `${title} for ${x.name}`, target: x.id, spares: true, action: { ...action, target: x.id } }));
  }
  // Drink (P38): from which of its people.
  if (deed.do === 'drink') {
    return others.filter((x) => can({ ...action, target: x.id }))
      .map((x) => ({ id: `${title}:${x.id}`, label: `${title} from ${x.name}`, target: x.id, drinks: averageOf(deed.dice), action: { ...action, target: x.id } }));
  }
  // Call the Stalkers (P38): one of them moves up to its Speed toward her.
  if (deed.do === 'command') {
    return others.filter((x) => deed.monsters.includes(x.monster) && x.side === me.side && x.position && !isDown(state, x) && can({ ...action, ally: x.id })).flatMap((x) => {
      const way = wayNearer(state, x, [me]);
      return !way ? [] : [{ id: `${title}:${x.id}`, label: `${title}: ${x.name} moves to ${way.to}`, orders: x.id, nearer: way.nearer, ...(way.provokes ? { provokes: way.provokes } : {}),
        action: { ...action, ally: x.id }, path: way.action.path }];
    });
  }
  const teleports = deed.do === 'teleport';
  const verb = teleports ? 'teleport' : 'move';
  const more = { goes: aimsAfter(state, me, line) };
  const here = squareName(me.position);
  // "moves up to half its Speed" can be not at all, and so can "can teleport".
  const stays = teleports && !/can teleport/.test(line.text) ? []
    : [{ id: `${title}:stay`, label: `${title} without moving`, to: here, feet: 0, ...(me.altitude ? { altitude: me.altitude } : {}), ...more, action, stays: true }];
  return [...stays, ...placesFor(state, me, { ability: line.name }).filter(({ to, altitude = 0 }) => to !== here || altitude !== me.altitude)
    .map(({ to, at, feet, path, altitude, provokes, crosses }) => ({
      id: `${title}:${to}${altitude < 0 ? ':under' : altitude ? `:${altitude}-up` : ''}`, label: `${title}: ${verb} to ${to}${altitude > 0 ? `, ${altitude} feet up` : altitude < 0 ? ', underground' : ''}`, to, feet, ...more,
      ...(altitude ? { altitude } : {}), ...(provokes ? { provokes } : {}), ...(crosses ? { crosses } : {}),
      ...(teleports ? { action: { ...action, to: { x: at.x, y: at.y } } } : { action, path }),
    }))];
}

/** What comes after a move, for the tactics: the attacks to make, or what happens around it, there or where it was. */
function aimsAfter(state, me, line) {
  const after = partsOf(line).slice(partsOf(line).indexOf('deed') + 1);
  const { wave } = line;
  const waves = after.includes('wave') && {
    roll: 'none', damage: { dice: 0, flat: wave.damage.reduce((sum, { average }) => sum + average, 0), types: wave.damage.map(({ type }) => type) }, range: wave.feet, area: { shape: 'emanation', size: wave.feet },
    conditions: wave.effects.flatMap(({ conditions }) => conditions).map((condition) => ({ condition, until: true, most: 1 })), ...(wave.breaks_concentration ? { loses: true } : {}),
  };
  return {
    line: line.name,
    ...(after.includes('strike') && line.attacks.length ? { attacks: line.attacks.map((attack) => effectOf(state, { type: 'attack', id: me.id, attack })) } : {}),
    ...(after.includes('strike') && line.save ? { there: effectOf(state, { type: 'save_action', id: me.id, ability: line.name, legendary: true }) } : {}),
    ...(waves ? { [wave.from === 'left' ? 'left' : 'there']: waves } : {}),
  };
}

/** The choices of a creature at a moment, kept: they are wanted several times. */
const kept = new WeakMap();
function choicesAt(state, who, moment) {
  const { encounter, characters } = state;
  if (kept.get(encounter)?.characters !== characters) kept.set(encounter, { characters, byName: new Map() });
  const { byName } = kept.get(encounter);
  const name = [moment.kind, who, moment.line, moment.step].join('|');
  if (!byName.has(name)) byName.set(name, moment.kind === 'turn_over' ? firstWays(state, who) : nextWays(state, who, moment));
  return byName.get(name);
}

function firstWays(state, who) {
  const me = memberOf(state, who);
  return blockOf(state, me).legendary_actions.flatMap((line) => {
    const [first] = partsOf(line);
    if (!first || engineCheck(state, { type: 'legendary', id: who, action: line.name, begins: true }).length) return [];
    return waysOf(state, me, line, first).map((way) => ({ ...way, line: line.name }));
  });
}

function nextWays(state, who, { line: name, step }) {
  const me = memberOf(state, who);
  const line = lineOf(state, me, name);
  if (!line || !me.legendary_owed || !me.position || isDown(state, me)) return [];
  if (me.legendary_owed.done.includes(step)) return [];
  return waysOf(state, me, line, step).filter(({ stays }) => !stays).map((way) => ({ ...way, line: name }));
}

/** Why the place or the targets that someone picked instead won't do, or null. */
function refuses(state, who, moment, choice, how) {
  const way = choicesAt(state, who, moment).find(({ id }) => id === choice);
  const me = memberOf(state, who);
  const { targets, area } = how;
  if (area && !way.choose?.area) return 'That has no area to place.';
  if (targets && !(Array.isArray(targets) && targets.length <= way.choose?.count && targets.every((id) => way.choose.targets?.includes(id)))) return "Those can't be its targets.";
  const then = begun(state, me, lineOf(state, me, way.line));
  return engineCheck(then, { ...way.action, ...how })[0] ?? null;
}

// --- taking them ----------------------------------------------------------------------------------

addReaction({
  id: 'legendary',
  moment: 'turn_over',
  // "Only one of these actions can be taken at a time".
  choices: (state, who, moment) => (moment.acted?.includes(who) || !isReady(state, memberOf(state, who), moment.who) ? []
    : choicesAt(state, who, moment).map(hidden).map((choice) => ({ cost: 'legendary', ...choice }))),
  refuses,
  take(work, who, moment, choice, how) {
    const { line, action, path, stays } = choicesAt(work.state, who, moment).find(({ id }) => id === choice);
    const [, ...rest] = partsOf(lineOf(work.state, memberOf(work.state, who), line));
    noteOnMoment(work, { acted: [...(moment.acted ?? []), who] });
    doNext(work, { kind: 'legendary-part', who, line, action: { ...action, ...how }, ...(path ? { path } : {}), ...(stays ? { stays } : {}), rest });
    work.act({ type: 'legendary', id: who, action: line, begins: true });
  },
});

addReaction({
  id: 'legendary-next',
  moment: 'legendary_goes_on',
  choices: (state, who, moment) => (who !== moment.who ? [] : choicesAt(state, who, moment).map(hidden).map((choice) => ({ cost: 'free', ...choice }))),
  refuses,
  take(work, who, moment, choice, how) {
    const { action, path } = choicesAt(work.state, who, moment).find(({ id }) => id === choice);
    perform(work, who, { action: { ...action, ...how }, path });
  },
});

/** Whether a creature is still in the middle of a Legendary Action. Coffin Nail ends one before it has begun. */
const goesOn = (state, who) => {
  const me = memberOf(state, who);
  return Boolean(me?.legendary_owed && me.position && !isDown(state, me));
};

function perform(work, who, { action, path, stays }) {
  if (stays) return;
  if (action.ally) doNext(work, { kind: 'told', id: action.ally, path });
  work.act(action);
  if (!path || action.ally) return;
  const { deed } = lineOf(work.state, memberOf(work.state, who), action.ability);
  if (deed.safe) doNext(work, { kind: 'deed-moves', move: { type: 'move', id: who, path, apart: 0 } });
  else startMove(work, { id: who, path }, 0);
}

addTask('legendary-part', (work, { who, line, rest, ...part }) => {
  if (!goesOn(work.state, who)) return;
  doNext(work, { kind: 'legendary-rest', who, line, rest });
  perform(work, who, part);
});

addTask('legendary-rest', (work, { who, line, rest: [part, ...rest] }) => {
  const { state } = work;
  if (!part || !goesOn(state, who)) return;
  const after = { kind: 'legendary-rest', who, line, rest };
  const { save } = lineOf(state, memberOf(state, who), line) ?? {};
  // What goes off all around it asks nothing.
  if (part === 'wave' || (part === 'strike' && save?.area?.shape === 'emanation')) {
    const action = { id: who, ability: line, legendary: true, ...(part === 'wave' ? { type: 'deed', wave: true } : { type: 'save_action', targets: [], area: {} }) };
    doNext(work, after);
    if (!engineCheck(state, action).length) work.act(action);
    return;
  }
  const moment = { kind: 'legendary_goes_on', who, line, step: part };
  if (wouldAsk(state, moment)) ask(work, moment, after);
  else doNext(work, after);
});
