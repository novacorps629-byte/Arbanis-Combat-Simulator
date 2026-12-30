// Turns what the engine says about one action into events for the log.
//
// The engine gives two things: notes on every roll as it was made, and what changed between
// before and after (HP, positions, conditions). An event has a type and details here; the fight
// adds its number, the round and whose turn it is.

import { squareName } from '../core/grid.js';
import { meaningOf } from './meaning.js';

const COVER_AC = { half: 2, three_quarters: 5 };
const UNARMED = { grapple: 'Grapple', prone: 'Shove (Prone)', push: 'Shove (push)' };

/** "hit" and the like: only the settings that have a value, so events stay short. */
const compact = (event) => {
  for (const key in event) if (event[key] === undefined || event[key] === null) delete event[key];
  return event;
};
/** What the marks do that a feature leaves without a lasting effect of its own to say it. */
const MARKED = {
  'Unstable Casting': 'Disadvantage on its spell attack rolls for arcane spells',
  'Weakened Casting': 'Advantage on saves against its arcane spells',
};
/** The engine's word for what a fall's damage comes from. */
const FALLING = 'Falling';
const mod = (source, value) => ({ source, value });
const sum = (mods) => mods.reduce((total, { value }) => total + value, 0);

/**
 * The parts of a creature's bonus to a roll, each with its source. A stat block gives only the
 * whole number; a character's is taken apart into its ability, its Proficiency Bonus and the rest.
 */
function bonusParts(view, bonus, { source, ability, block }) {
  if (view.isMonster || !ability) return bonus ? [mod(source, bonus)] : [];
  const parts = [mod(ability, view.modifiers[ability])];
  let left = bonus - view.modifiers[ability];
  if (left >= view.proficiency_bonus && !block) {
    parts.push(mod('proficiency', view.proficiency_bonus));
    left -= view.proficiency_bonus;
  }
  if (left) parts.push(mod('features, gear and conditions', left));
  return parts.filter(({ value }) => value !== 0);
}

/**
 * @param {object} about
 * @param {object} about.action the engine's action
 * @param {object[]} about.notes the engine's notes on rolls, in order
 * @param {object[]} about.changes the engine's own events
 * @param {number[]} about.dice every die the action rolled
 * @param {(id: string) => object} about.view a creature before the action: name, modifiers, max_hp...
 * @param {(kind: string, id: string) => string} about.nameOf the name of a spell, feature or condition
 * @param {string|null} about.ending whose turn it was before the action
 * @param {(change: object) => boolean} [about.startsWith] whether something that ended was to last until the start of a turn
 * @param {object|null} [about.owed] the Legendary Action that the creature is in the middle of
 * @returns {object[]} events in the order they happened
 */
export function describeAction({ action, notes, changes, dice, view, nameOf, ending, startsWith = () => false, owed = null }) {
  const events = [];
  const add = (event) => events.push(compact(event));
  /** What ended with the last turn, and not at the start of the next one. */
  const endedBefore = (change) => endsWithTurn(change, ending) && !startsWith(change);
  const actor = action.id;
  let cause = causeOf(action, nameOf);

  /** What was going on before something with a name of its own came in between, such as an area. */
  const causes = [];
  /** The last of those, for what nothing else explains. */
  let aside;
  /** Who strikes in between, in the middle of someone else's action (Interrupting Strike). */
  let striker = null;

  const opening = openingEvent(action, changes, nameOf, owed);
  if (opening) add(opening);

  // Extra dice and cover are noted before the roll they change, so they wait here for it.
  let extra = [];
  let cover = null;
  let duplicates = null;
  /** Whom an attack with the Graze mastery has just missed: the damage that follows is Graze's. */
  let grazed = null;
  const takeExtra = () => {
    const mods = extra;
    extra = [];
    return mods;
  };
  const flush = () => {
    for (const { source, value, dice: rolled, who, parts } of takeExtra()) {
      add({ type: 'roll', who, cause: source, dice: rolled, total: value, parts });
    }
  };
  /** The mods of a roll. Whatever the known ones don't explain is shown as such, never hidden. */
  const settle = (mods, d20, total) => {
    const all = [...mods, ...takeExtra()];
    const left = total - d20 - sum(all);
    if (left) all.push(mod('other effects', left));
    return all;
  };

  /** Whose being moved has been told already. */
  const placed = new Set();
  const write = {
    attack({ by, target, dice: rolled, result }) {
      const line = view(by).attacks.find(({ name }) => name === result.attack);
      const bonus = bonusParts(view(by), result.attack_bonus, { source: result.attack, ability: line?.ability });
      const seen = cover?.target === target ? cover : null;
      cover = null;
      const copies = duplicates;
      duplicates = null;
      cause = result.attack;
      if (causes.length && by !== actor) striker = by;
      grazed = !result.hit && line?.mastery === 'Graze' ? target : null;
      add({
        type: 'attack',
        who: by,
        target,
        with: result.attack,
        dice: rolled,
        mode: result.roll.mode === 'normal' ? undefined : result.roll.mode,
        why: result.reasons.length ? result.reasons : undefined,
        reroll: result.reroll && {
          cause: result.reroll.feature,
          from: result.reroll.from,
          again: result.reroll.again,
        },
        heroic: result.heroic,
        d20: result.roll.d20,
        replaced: result.roll.replaced,
        mods: settle(bonus, result.roll.d20, result.total),
        total: result.total,
        ac: result.target_ac,
        parry: result.parry && !result.parry.misses ? { cause: result.parry.feature, ac: result.parry.bonus } : undefined,
        // What an attack goes past, such as the AC that spells give (Unhindered Strikes).
        ignored: result.ignored_ac ? { cause: 'Unhindered Strikes', ac: result.ignored_ac } : undefined,
        cover: seen && { degree: seen.degree, by: seen.by ?? undefined, ac: COVER_AC[seen.degree] },
        hit: result.hit,
        // It would have hit, but for a Puppet Thread.
        late: result.outrun,
        thwarted: result.thwarted ? 'Puppet Thread' : result.parry?.misses ? result.parry.feature : undefined,
        critical: result.critical_hit || undefined,
        // The hit fell on one of the target's duplicates instead (Mirror Image).
        decoy: result.decoy && copies ? { cause: copies.why, dice: copies.dice } : undefined,
        duplicates: !result.decoy && copies ? { cause: copies.why, dice: copies.dice } : undefined,
        automaticMiss: result.critical_miss || undefined,
      });
    },
    damage({ rolled }) {
      grazed = null;
      // What others' Reactions took off the roll, such as Cutting Words.
      const less = takeExtra();
      add({
        type: 'damage',
        who: cause === FALLING ? undefined : striker ?? actor,
        cause,
        critical: rolled.critical || undefined,
        parts: rolled.parts.map((part) =>
          compact({
            type: part.type,
            formula: part.dice,
            dice: part.rolls,
            mods: part.bonus ? [mod(part.from ?? cause, part.bonus)] : [],
            from: part.from === cause ? undefined : part.from,
            total: less.length ? Math.max(0, part.rolls.reduce((a, b) => a + b, part.bonus)) : part.total,
            because: part.when === 'advantage' ? 'the attack had Advantage' : undefined,
          }),
        ),
        // What Savage Attacker rolled and didn't use.
        unused: rolled.unused?.length ? rolled.unused : undefined,
        less: less.length ? less.map(({ source, value, dice: from, who, parts }) => compact({ source, value, dice: from, who, parts })) : undefined,
        total: rolled.total,
      });
    },
    save({ by, dice: rolled, result, why }) {
      const made = rolled.length > 0 || result.roll.replaced !== undefined;
      const bonus = bonusParts(view(by), result.bonus, {
        source: `${result.ability} save`,
        ability: result.ability,
      });
      add({
        type: 'save',
        who: by,
        ability: result.ability,
        dice: rolled,
        mode: result.roll.mode === 'normal' ? undefined : result.roll.mode,
        why: result.reasons.length ? result.reasons : undefined,
        reroll: result.reroll && { cause: result.reroll.feature, from: result.reroll.from, again: result.reroll.again },
        heroic: result.heroic,
        d20: made ? result.roll.d20 : undefined,
        replaced: result.roll.replaced,
        mods: made ? settle(bonus, result.roll.d20, result.total) : [],
        total: made ? result.total : undefined,
        dc: result.dc,
        success: result.success,
        automatic: result.automatic_failure ?? result.automatic_success ?? undefined,
        legendaryResistance: result.legendary_resistance || undefined,
        // A charm turned it around.
        turned: result.undone ? "Witch's Ladder" : result.rescued_by,
        cause: why ?? cause,
      });
    },
    check({ by, dice: rolled, result }) {
      const source = result.skill ?? `${result.ability} check`;
      add({
        type: 'check',
        who: by,
        ability: result.ability,
        skill: result.skill,
        dice: rolled,
        mode: result.roll.mode === 'normal' ? undefined : result.roll.mode,
        why: result.reasons.length ? result.reasons : undefined,
        heroic: result.heroic,
        d20: result.roll.d20,
        replaced: result.roll.replaced,
        mods: settle(bonusParts(view(by), result.bonus, { source, ability: result.ability }), result.roll.d20, result.total),
        total: result.total,
        dc: result.dc,
        success: result.success,
        cause,
      });
    },
    initiative({ by, dice: rolled, bonus, total, mode, reasons, replaced }) {
      add({
        type: 'initiative',
        who: by,
        dice: rolled,
        mode: mode === 'normal' ? undefined : mode,
        why: reasons.length ? reasons : undefined,
        d20: total - bonus,
        replaced,
        mods: bonus ? [mod('Initiative', bonus)] : [],
        total,
      });
    },
    death_save({ by, dice: rolled, total, exhaustion, trained }, next) {
      const mods = [...(trained ? [mod('Disciplined Survivor', trained)] : []), ...(exhaustion ? [mod('Exhaustion', exhaustion)] : []), ...takeExtra()];
      const sum = mods.reduce((all, { value }) => all + value, total);
      const success = total === 20 || (total !== 1 && sum >= 10);
      add({ type: 'death-save', who: by ?? next, dice: rolled, d20: total, ...(mods.length ? { mods, total: sum } : {}), success });
    },
    recharge: ({ by, dice: rolled, total, why }) =>
      add({ type: 'recharge', who: by, ability: why, dice: rolled, total }),
    bonus_die: ({ by, dice: rolled, total, why, parts }) =>
      extra.push({ source: why, value: total, dice: rolled, who: by, ...(parts ? { parts } : {}) }),
    // Somebody uses a feature of its own, unless what came before has just said so.
    uses({ by, feature, target }) {
      const last = events.at(-1);
      if (events.some(({ type, who, does }) => type === 'action' && who === by && does === feature)) return;
      if (last && last.who === by && [last.used, last.cause, last.feature].includes(feature)) return;
      add({ type: 'uses', who: by, feature, target: target === by ? undefined : target, means: MARKED[feature] });
    },
    empowered: ({ dice: rolled, rolled: { total } }) => add({ type: 'roll', who: actor, cause: 'Empowered Spell', dice: rolled, total }),
    hit_die: ({ dice: rolled, total, why }) => add({ type: 'roll', who: actor, cause: why, dice: rolled, total }),
    item: ({ dice: rolled, total, why }) => add({ type: 'roll', who: actor, cause: why, dice: rolled, total }),
    cover: (note) => {
      cover = note;
    },
    // Two creatures swap places before the attack goes on (Redirect Attack).
    swap({ by, with: other, why }) {
      for (const id of [by, other]) {
        const change = changes.find(({ type, id: who }) => type === 'moved' && who === id);
        placed.add(id);
        if (change?.from && change.to) add({ type: 'move', who: id, ...places(change), feet: 0, cause: why });
      }
    },
    // Someone comes to stand beside a friend, and takes the hit that was meant for them (P38).
    takes_hit({ by, for: friend, why }) {
      placed.add(by);
      add({ type: 'reaction', who: by, moment: 'attack_hits', used: why, target: friend, label: `${why} for ${view(friend).name}` });
      const change = changes.find(({ type, id }) => type === 'moved' && id === by);
      if (change) add({ type: 'move', who: by, ...places(change), feet: 0, cause: why });
    },
    // A Beast's form, or its own again when there is no `form`.
    drops: ({ who, why }) => add({ type: 'drops', who, cause: why }),
    inked: ({ by, amount, total, most, why }) => add({ type: 'marks', who: by, gained: amount, marks: total, most, cause: why }),
    image: ({ by, why }) => add({ type: 'image', who: by, cause: why }),
    lamp: ({ by, does, on, at, from, second, why }) => add({ type: 'lamp', who: by, does, ...(on ? { target: on } : {}), ...(at ? { at: squareName(at) } : {}), ...(from ? { from: squareName(from) } : {}), ...(second ? { second } : {}), ...(why ? { cause: why } : {}) }),
    shape: ({ who, form, why }) => add({ type: 'shape', who, form, cause: why }),
    reacts: ({ by, target, why }) => add({ type: 'reaction', who: by, moment: 'casts', used: why, target, label: `${why} at ${view(target).name}'s spell` }),
    duplicates: (note) => {
      duplicates = note;
    },
    catches: ({ by, target, why }) => add({ type: 'reaction', who: by, moment: 'falls', used: why, target, label: `${why} for ${view(target).name}` }),
    foretold: ({ by, dice: rolled, why }) => add({ type: 'roll', who: by ?? actor, cause: why, dice: rolled }),
    chance: ({ by, dice: rolled, total, why }) => add({ type: 'roll', who: by, cause: why, dice: rolled, total }),
    tells: ({ by, does }) => add({ type: 'tells', who: by, does }),
    item_does: ({ by, item, does }) => add({ type: 'item', who: by || actor, item, does }),
    // What the Ledger-Keeper lends, and what is paid for it.
    ledger: ({ by, does, paid }) => {
      add({ type: 'ledger', who: by, does });
      for (const { id, from, to } of paid) add({ type: 'hp', who: id, change: 'paid', from, to, max: view(id).max_hp, cause: 'On Credit' });
    },
    song: ({ by, verse, target, feet, repeat }) => add({ type: 'song', who: by, verse, target, feet, repeat: repeat || undefined }),
    joins: ({ by, target, why }) => add({ type: 'reaction', who: by, moment: 'joins', used: why, target, label: `${why} with ${view(target).name}` }),
    fizzles: ({ by, why }) => add({ type: 'spell-stopped', who: by, cause: why }),
    aims_at: ({ by, target, why }) => add({ type: 'aims-at', who: by, target, cause: why }),
    away({ by, why, to, forever }) {
      placed.add(by);
      add({ type: 'away', who: by, gone: to === null, at: to && squareName(to), forever, cause: why });
    },
    teleports({ by, from, to, why }) {
      placed.add(by);
      // Whoever was away before it, or is after it, has no place at one end: the note knows both.
      const moved = changes.find(({ type, id }) => type === 'moved' && id === by);
      // Someone who moves more than once in one go (The Reckoning) is told each part by itself.
      const parts = notes.filter((note) => note.kind === 'teleports' && note.by === by).length;
      const change = parts < 2 && moved?.from && moved.to ? moved : { from, to };
      add({ type: 'move', who: by, ...places(change), feet: 0, cause: why ?? cause });
    },
    batters: ({ by, dice: rolled, why, zone, section, d20, mode, bonus, total, hit, critical, ac }) =>
      add({
        type: 'attack-wall', who: by, zone, section, label: nameOf('zone', zone), with: why, dice: rolled,
        mode: mode === 'normal' ? undefined : mode, d20, mods: settle([], d20, d20 + bonus).filter(({ value }) => value),
        total, ac, hit, critical: critical || undefined,
      }),
    wall_hurt: ({ by, zone, section, dealt, left }) => add({ type: 'wall-damage', who: by, zone, section, label: nameOf('zone', zone), dealt, left }),
    severs: ({ by, target, dice: rolled, why, d20, mode, bonus, total, hit, critical, ac }) =>
      add({
        type: 'attack-wall', who: by, target, label: why, with: action.attack, dice: rolled,
        mode: mode === 'normal' ? undefined : mode, d20, mods: settle([], d20, d20 + bonus).filter(({ value }) => value),
        total, ac, hit, critical: critical || undefined,
      }),
    severed: ({ by, target, why, dealt, left }) => add({ type: 'wall-damage', who: by, target, label: why, dealt, left }),
    // What damage does to a body: a pudding splits, a Hydra loses a head and grows two (P31).
    changes: ({ by, what, count, label }) => add({ type: 'body', who: by, what, count, label }),
    because({ by, why, scoped }) {
      if (scoped) causes.push(cause);
      if (scoped) aside = why;
      cause = why;
      // Coming down from the air is told before what it did. Whoever was away has no place it came from.
      const change = changes.find((x) => x.type === 'moved' && x.id === by && x.to && x.from?.altitude > 0);
      if (!scoped && change && !placed.has(by) && !(action.type === 'move' && by === actor)) {
        placed.add(by);
        add({ type: 'move', who: by, ...places(change), feet: 0, cause });
      }
    },
    because_over() {
      cause = causes.pop();
      striker = null;
    },
    taken({ target, parts, absorbed, critical, from, to }) {
      const isGraze = grazed === target;
      grazed = null;
      add({
        type: 'hp',
        who: target,
        change: 'damage',
        parts: parts.map(({ type, amount, taken, defenses }) =>
          compact({ type, amount, taken, because: taken === amount ? undefined : defenses.map((d) => DEFENSES[d]).join(' and ') || 'Absorption' }),
        ),
        graze: isGraze || undefined,
        temporary: absorbed || undefined,
        critical: critical || undefined,
        from,
        to,
        max: view(target).max_hp,
        cause,
      });
    },
    healed: ({ target, from, to }) =>
      add({ type: 'hp', who: target, change: 'healing', from, to, max: view(target).max_hp, cause }),
    turn({ by }) {
      // What ended with the last turn is told before the next one starts.
      for (const change of changes) if (endedBefore(change)) writeChange(change, add, nameOf, changes);
      const { round } = changes.find(({ type }) => type === 'turn') ?? {};
      add({ type: 'turn', who: by, starts: round });
    },
  };
  const started = notes.find(({ kind }) => kind === 'turn')?.by;
  for (const note of notes) {
    if (!['bonus_die', 'uses', 'damage', 'attack', 'save', 'check', 'death_save'].includes(note.kind)) flush();
    write[note.kind](note, started ?? actor);
  }
  flush();

  // What changed and hasn't been told yet.
  cause ??= aside;
  for (const change of changes) {
    if (started && endedBefore(change)) continue;
    if (change.type === 'hp') {
      const told = events.filter(({ type, who }) => type === 'hp' && who === change.id).at(-1);
      if (told?.to !== change.to || (!told && change.temp_from !== change.temp_to)) {
        add({ type: 'hp', who: change.id, from: change.from, to: change.to, max: view(change.id).max_hp, cause });
      }
      if (change.temp_to > change.temp_from) {
        add({ type: 'temporary-hp', who: change.id, from: change.temp_from, to: change.temp_to, cause });
      }
      continue;
    }
    if (change.type === 'moved' && (!change.from || !change.to || placed.has(change.id) || (action.type === 'move' && change.id === actor))) continue;
    writeChange(change, add, nameOf, changes, cause);
  }

  const unexplained = without(dice, notes.flatMap((note) => note.dice));
  if (unexplained.length) add({ type: 'unexplained-dice', who: actor, dice: unexplained, cause });
  // Damage that was rolled and that nobody took, because everyone made the save.
  if (!events.some(({ type }) => ['hp', 'wall-damage', 'roll'].includes(type))) {
    for (const event of events) {
      if (event.type === 'damage' && events.some(({ type, success }) => type === 'save' && success)) event.spared = true;
    }
  }
  return events;
}

const DEFENSES = { immunity: 'Immunity', resistance: 'Resistance', vulnerability: 'Vulnerability' };

/**
 * Says whose doing things are, from the fight before and after an action: who is behind a
 * condition, a lasting effect or an area (`by`), and which magic had changed the AC that an attack
 * was rolled against (`guards`). Reports need it to say what an ability changed.
 */
export function credit(events, before, after) {
  const marks = [...after.marks, ...before.marks];
  for (const event of events) {
    if (event.type === 'condition' && event.gained) {
      const effect = after.effects.find((x) => x.target === event.who && x.label === event.cause);
      if (effect?.source) event.by = effect.source;
    } else if (event.type === 'effect') {
      const mark = marks.find((x) => x.kind === 'modifier' && x.on === event.who && x.label === event.effect);
      if (mark) event.by = mark.by;
      if (mark && event.gained) {
        const same = marks.filter((x) => x.kind === 'modifier' && x.on === event.who && x.label === event.effect && x.by === mark.by);
        event.means = [...new Set(same.map(({ modifier }) => meaningOf(modifier)).filter(Boolean))].join(', ') || undefined;
        if (!event.means) delete event.means;
      }
    } else if (event.type === 'zone-added') {
      const zone = after.zones.find(({ id }) => id === event.zone);
      if (zone) Object.assign(event, { by: zone.by }, zone.obscures ? { obscures: zone.obscures } : {}, zone.threshold ? { lines: zone.threshold.lines } : {});
    } else if (event.type === 'zone-moved') {
      const zone = after.zones.find(({ id }) => id === event.zone);
      if (zone?.threshold) Object.assign(event, { label: zone.label, by: zone.by, lines: zone.threshold.lines });
    } else if (event.type === 'attack') {
      const guards = before.marks
        .filter(({ kind, on, modifier }) => kind === 'modifier' && on === event.target && modifier.ac)
        .map(({ label, by, modifier }) => ({ source: label, by, value: modifier.ac }));
      if (guards.length) event.guards = guards;
    }
  }
}

const endsWithTurn = (change, ending) =>
  (change.type === 'condition_removed' && change.id === ending) ||
  (['effect_ended', 'modifier_ended'].includes(change.type) && change.target === ending);

function without(dice, told) {
  const left = [...told];
  return dice.filter((die) => {
    const at = left.indexOf(die);
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}

/** What to call the thing that caused an action's rolls. */
export function causeOf(action, nameOf) {
  switch (action.type) {
    case 'attack': return action.attack;
    case 'cast': return nameOf('spell', action.spell);
    case 'feature': return nameOf('feature', action.feature);
    case 'save_action': return action.ability;
    case 'legendary': return action.action;
    case 'unarmed': return UNARMED[action.shove ?? action.option];
    case 'use_item': return nameOf('item', action.item);
    case 'strike': return nameOf('zone', action.zone);
    case 'end_zone': return nameOf('zone', action.zone);
    case 'recover': return 'Collecting itself';
    case 'move_zone': return `Move ${nameOf('zone', action.zone)}`;
    case 'again':
    case 'lift':
    case 'invoke': return nameOf('spell', action.spell);
    case 'stride': return 'Tree Stride';
    case 'batter':
    case 'sever': return action.attack;
    case 'deed': return action.ability;
    case 'undo': return 'Getting free';
    case 'weak_spot': return 'Weak Spot';
    case 'let_go': return 'Let go';
    case 'pull_up': return 'Pull up the rod';
    case 'lamp': return { set: 'Set the lamp down', take: 'Pick up the lamp', open: 'Open the lamp', shutter: 'Shutter the lamp' }[action.does] ?? 'Smother the lamp';
    case 'shift': return 'Wild Shape';
    case 'wake': return 'Shake awake';
    case 'wield': return nameOf('spell', action.spell);
    case 'help': return action.stabilize ? 'First aid' : 'Help';
    case 'move': return action.drags ? 'Dragging' : 'Move';
    case 'compulsion_save': return nameOf('spell', 'compulsion');
    case 'move_mark': return `Move ${action.spell ?? 'the mark'}`;
    case 'effects':
    case 'use':
    case 'land':
    case 'end_combat':
    case 'next_turn': return undefined;
    case 'ready': return `Ready: ${causeOf(action.action, nameOf)}`;
    default: return action.type[0].toUpperCase() + action.type.slice(1);
  }
}

/** Where a move starts and ends, and how many feet up when either is in the air, or under the ground (below 0). */
function places({ from, to }) {
  const inAir = from.altitude || to.altitude;
  return {
    from: squareName(from),
    to: squareName(to),
    ...(inAir ? { fromUp: from.altitude ?? 0, toUp: to.altitude ?? 0 } : {}),
  };
}

/** What was picked with a spell of the Cleric or Paladin: Bestow Curse's effect, a damage type, an ability. */
function pickedBy({ type, choice, ability, damage_type: damage, does, use }) {
  if (type === 'steed') return does.replaceAll('_', ' ');
  if (type === 'invoke') return use.replaceAll('_', ' ');
  if (type !== 'cast') return undefined;
  return [choice, ability, damage].filter(Boolean).join(', ') || undefined;
}

/** What the creature chose, when the rolls that follow don't already say it. */
function openingEvent(action, changes, nameOf, owed) {
  const { type, id: who } = action;
  // The choice of a Legendary Action has said which one it is.
  if (action.begins || (owed && action.legendary && action.ability === owed.action)) return null;
  if (type === 'move') {
    const moved = changes.find((change) => change.type === 'moved' && change.id === who);
    if (!moved) return null;
    return {
      type: 'move',
      who,
      ...places(moved),
      path: action.path?.map(squareName),
      ...(action.path?.some(({ jump }) => jump) ? { jumps: true } : {}),
      ...(action.drags ? { drags: action.drags } : {}),
      // A move that a feature gives uses none of its movement.
      ...(action.extra === undefined ? { feet: moved.feet } : { free: true }),
      // A readied move is counted apart from its turn's movement.
      // So is one with a Legendary Action. One that doesn't provoke is told without its feet.
      ...(action.apart === undefined ? {} : {
        ...(owed ? { legendary: true } : {}), ...(action.feet === undefined ? { feet: undefined, free: true } : { feet: action.feet, ...(owed ? {} : { readied: true }) }),
      }),
    };
  }
  // What its bearer does with a lamp is told by a note of its own.
  if (type === 'lamp' && action.does !== 'smother') return null;
  if (action.from_image) return { type: 'action', who, does: 'A Blow from Elsewhere' };
  if (['attack', 'batter', 'sever', 'effects', 'use', 'land', 'face', 'next_turn', 'place', 'remove', 'end_combat', 'roll_initiative', 'start'].includes(type)) return null;
  const does = causeOf(action, nameOf);
  const item = type === 'cast' && action.item !== undefined ? nameOf('item', action.item) : undefined;
  return {
    type: 'action',
    who,
    does,
    // A spell cast from an item, such as Fireball from a Ring of Elemental Command.
    using: item === undefined || does.startsWith(item) ? undefined : item,
    choice: action.word ?? action.weapon ?? (action.condition && nameOf('condition', action.condition)) ?? pickedBy(action),
    target: action.target,
    // A spell can go more than once at the same creature, which is named once.
    targets: action.targets?.length ? [...new Set(action.targets)] : undefined,
    until: action.trigger,
    level: action.slot_level ?? action.action?.slot_level,
  };
}

/** One of the engine's own events, when no note has told it already. */
function writeChange(change, add, nameOf, changes, cause) {
  const condition = change.condition && nameOf('condition', change.condition);
  switch (change.type) {
    case 'condition_added': {
      const effect = changes.find(
        (x) => x.type === 'effect_added' && x.target === change.id && x.condition === change.condition,
      );
      add({ type: 'condition', who: change.id, condition, gained: true, cause: effect?.label ?? cause });
      break;
    }
    case 'condition_removed':
      add({ type: 'condition', who: change.id, condition, gained: false });
      break;
    case 'status':
      add({ type: 'status', who: change.id, status: { defeated: 'dead', captured: 'knocked-out' }[change.status] ?? change.status, cause });
      break;
    case 'concentration':
      add({ type: 'concentration', who: change.id, on: change.spell, ended: change.previous });
      break;
    case 'resource':
      add({ type: 'resource', who: change.id, resource: change.resource, from: change.spent_from, to: change.spent_to });
      break;
    case 'zone_added':
    case 'zone_ended':
    case 'zone_moved':
      add({ type: change.type.replace('_', '-'), zone: change.zone, label: change.label ?? (nameOf('zone', change.zone) === 'Afterimage' ? 'Afterimage' : undefined) });
      break;
    case 'modifier_added':
    case 'modifier_ended':
      add({ type: 'effect', who: change.target, effect: change.label, gained: change.type === 'modifier_added' });
      break;
    case 'moved':
      if (!change.to) return; // Another creature that was called has taken its place.
      // The mover's own move is told already; this is someone being moved.
      // Somebody new comes from nowhere: the event "arrives" says where it stands.
      if (cause !== 'Move' && change.from) add({ type: 'move', who: change.id, ...places(change), feet: change.feet, cause });
      break;
    default:
  }
}
