// What happened in one fight, worked out from its events alone: who fell, who did the damage and
// the healing, which turns were lost and to whom, and every use of an ability with what it changed.
// Reports and questions are made from this, so nothing has to be played again.
//
// How the harder ones are counted:
//
//   A turn is LOST when a creature that is up does nothing on it because something stopped it:
//     Paralyzed, Stunned, Unconscious, Petrified or Incapacitated, or a Command it had to obey.
//     It is HELD BACK when it could act but attacked and did nothing, while an enemy's magic or
//     grip was on it, such as Restrained or a lower Speed.
//   A turn is EMPTY when a creature could act and only moved, dashed, dodged, disengaged or hid.
//   An attack MISSED BECAUSE of an ability when it would have hit without it: a hit that was
//     rolled again, a die taken off, AC added, or Disadvantage with that as its only cause. For
//     Disadvantage, the first die rolled is the one it would have had. Disadvantage that cancels
//     out Advantage isn't counted, because the second die was never rolled.
//   An ability CHANGED THE RESULT when it did damage or healed, its target failed a save, a roll
//     went the other way because of it, or it cost someone a turn. For what only gives another
//     attack or move, such as Action Surge, this can't be told, and `changed` is null.
//   DAMAGE is Hit Points and Temporary Hit Points really taken off the other side. What is left
//     over when a creature falls doesn't count.

import { slug } from './names.js';

const STOPPED = ['Paralyzed', 'Stunned', 'Unconscious', 'Petrified', 'Incapacitated'];
/** What a creature does when it has nothing to use its action on. */
const IDLE = ['dodge', 'dash', 'disengage', 'hide', 'stand', 'drop-prone'];
/** The witch's brews, and one of the older witch's. Every other kind of healing counts as someone else's. */
export const BREWS = [
  'healing-draught', 'fortifying-tonic', 'vigor-broth', 'smoke-pot', 'sleep-dust', 'witchfire-flask', 'sour-milk', 'fleetfoot-tonic', 'calming-tea',
  'spider-silk-flask', 'retching-draught', 'darkness-phial', 'glimmer-phial', 'restoring-draught', 'ironbark-tonic', 'bulls-brew', 'warding-tonic',
];
/** What gives back Hit Points between fights, all by itself. */
export const RESTING = ['Hit Dice', 'Time'];
/** What only gives another attack or move, or adds to damage: whether it changed anything can't be told. */
const INDIRECT = ['action-surge', 'war-priest', 'marked-fate', 'critical-move', 'hunters-mark', 'move-hunters-mark'];
const REACTIONS = { opportunity: 'Opportunity Attack', 'critical-move': 'Move after a Critical Hit', 'knotted-cord-in': 'Knotted Cord', 'knotted-cord-out': 'Knotted Cord', 'iron-nail': 'Iron Nail' };

const plain = (name) => String(name).replace(/ \([^)]*\)$/, '');
const title = (id) => {
  const words = id.replaceAll('-', ' ');
  return words[0].toUpperCase() + words.slice(1);
};

/** The d20 from these dice, as this mode reads them. */
const pick = (dice, mode) => (mode === 'advantage' ? Math.max(...dice) : mode === 'disadvantage' ? Math.min(...dice) : dice[0]);

/**
 * @param {object[]} events one fight's events, from the first, or a rest's between two fights
 * @returns {object} plain JSON; `uses` has one entry for each use of an ability or attack
 */
export function tallyFight(events) {
  const fight = events.find(({ type }) => type === 'fight');
  // Those who were there from the start, and those a spell brought later.
  const everyone = [...(fight?.creatures ?? []), ...events.filter(({ type }) => type === 'arrives').map(({ creature }) => creature)];
  const tally = { rounds: 0, winner: null, reason: null, creatures: {}, uses: [], missed: [] };
  const people = new Map();
  const person = (id) => {
    if (!people.has(id)) {
      const called = events.find(({ type, who }) => type === 'joins' && who === id);
      const known = everyone.find((c) => c.id === id) ?? called;
      people.set(id, {
        name: known?.name ?? id, side: known?.side ?? null, ...(known?.owner ? { owner: known.owner } : {}),
        hp: known?.hp ?? 0, max: known?.max ?? 0,
        dropped: 0, died: 0, turns: 0, lost: 0, held: 0, empty: 0, emptyInARow: 0,
        damage: {}, taken: 0, friendlyFire: 0, healing: {}, restored: 0, spent: {}, left: {},
      });
    }
    return people.get(id);
  };
  everyone.forEach(({ id }) => person(id));
  const has = Object.fromEntries(everyone.map(({ id, has: own }) => [id, structuredClone(own ?? {})]));
  const isFoe = (a, b) => person(a).side !== person(b).side;
  const bump = (table, name, amount) => {
    table[name] = (table[name] ?? 0) + amount;
  };

  // --- uses of abilities ---
  const lastBy = new Map(); // ability -> who used it last
  let actor = null; // whoever acted last
  let reacted = null; // the Reaction that was just told
  let saidYes = null; // whoever last agreed to use something in the middle of a roll
  let round = 0;
  const used = (who, name, more = {}) => {
    const use = { n: more.n, round, who, ability: slug(plain(name)), name: plain(name), ...(more.target ? { target: more.target } : {}), kind: more.kind ?? 'ability', changed: INDIRECT.includes(slug(plain(name))) ? null : false };
    tally.uses.push(use);
    lastBy.set(use.ability, who);
    return use;
  };
  /** The use that something came from: the newest one of that ability, by that creature if it is known. */
  const useOf = (name, by) => {
    if (!name) return null;
    const ability = slug(plain(name));
    return tally.uses.findLast((use) => use.ability === ability && (!by || use.who === by)) ?? null;
  };
  /**
   * The use behind a change to a roll. What is spent on the roll itself, such as Hagstone, is a
   * new use each time, unless the log has just told it as a Reaction.
   */
  const behind = ({ cause, by, once }, n, target) => {
    const known = useOf(cause, by);
    if (known && !(once && (known.did || known.round !== round))) return known;
    return by ? used(by, cause, { n, target }) : null;
  };
  /** Adds what a use did, making the use if the log only shows it inside a roll, such as Hagstone. */
  const did = (name, by, what, amount = 1, n) => {
    const use = useOf(name, by) ?? (by && name ? used(by, name, { n }) : null);
    if (!use) return null;
    bump((use.did ??= {}), what, amount);
    if (amount > 0) use.changed = true;
    return use;
  };

  // --- what lasts ---
  const conditions = new Map(); // who -> Map(condition -> { cause, by })
  const effects = new Map(); // who -> Map(effect -> by)
  const zones = new Map();
  const on = (table, who) => table.get(who) ?? table.set(who, new Map()).get(who);

  /** Who and what is behind a reason such as "Disadvantage: Vicious Mockery on Tough 1". */
  const sourceOf = (reason, creatures) => {
    const found = [];
    for (const id of creatures) {
      for (const [effect, by] of on(effects, id)) if (reason.includes(effect)) found.push({ cause: effect, by });
      for (const [condition, { cause, by }] of on(conditions, id)) {
        if (cause && reason.includes(`${person(id).name} is ${condition}`)) found.push({ cause, by });
      }
    }
    for (const use of tally.uses) if (use.kind === 'ability' && use.name && reason.includes(use.name)) found.push({ cause: use.name, by: use.who });
    if (!found.length && /can't see/.test(reason)) {
      const cloud = [...zones.values()].findLast(({ obscures }) => obscures);
      if (cloud) found.push({ cause: cloud.label, by: cloud.by });
    }
    return found.sort((a, b) => b.cause.length - a.cause.length)[0] ?? null;
  };

  /**
   * What each thing that changed a roll did: whether the roll succeeds without it (`before`) and
   * with it (`after`). What is added once the die is known, such as Guided Strike, is left out of
   * both when something else is judged, because it came later.
   * @param {(d20: number, total: number, more?: number) => boolean} good whether a roll succeeds
   */
  const influences = (e, good, creatures) => {
    const list = [];
    if (e.d20 === undefined) return list;
    const mods = (e.mods ?? []).map((m) => ({ ...m, lasting: creatures.map((id) => on(effects, id).get(m.source)).find(Boolean) }));
    const later = mods.filter(({ dice, lasting }) => dice && !lasting);
    const total = e.total - later.reduce((sum, { value }) => sum + value, 0);
    const bonus = total - e.d20;
    const after = good(e.d20, total);
    const count = e.dice.length - (e.heroic ? 1 : 0) - (e.reroll ? 1 : 0);
    const first = e.dice.slice(0, count);
    if (e.reroll) {
      const { cause, from } = e.reroll;
      list.push({ cause, by: saidYes, once: true, before: good(from, from + bonus), after, tamed: from === 20 && !e.critical });
    }
    if (e.heroic && first.length) {
      const d20 = pick(first, e.mode);
      list.push({ cause: 'Heroic Inspiration', by: e.who, once: true, before: good(d20, d20 + bonus), after });
    }
    for (const { source, value, lasting } of mods) {
      if (lasting) list.push({ cause: source, by: lasting, before: good(e.d20, total - value), after });
    }
    let so = total;
    for (const { source, value, who } of later) {
      list.push({ cause: source, by: who, once: true, before: good(e.d20, so), after: good(e.d20, so + value) });
      so += value;
    }
    for (const { source, by, value } of e.guards ?? []) list.push({ cause: source, by, before: good(e.d20, e.total, value), after: good(e.d20, e.total) });
    if (e.mode && first.length > 1 && !e.heroic && !e.reroll && !e.replaced) {
      const causes = (e.why ?? []).filter((why) => why.toLowerCase().startsWith(e.mode));
      const source = causes.length === 1 ? sourceOf(causes[0], creatures) : null;
      if (source) list.push({ ...source, before: good(first[0], first[0] + bonus), after });
    }
    return list;
  };

  // --- turns ---
  let turn = null;
  const streak = {};
  const finishTurn = () => {
    if (!turn) return;
    const { who, able, stopped, acted, fell } = turn;
    turn = null;
    if (!able) return;
    const me = person(who);
    me.turns++;
    if (fell && !acted) return; // Struck down on the way, before it could do anything.
    const cause = acted ? null : stopped;
    if (cause) {
      me.lost++;
      if (cause.by && isFoe(cause.by, who)) {
        const use = did(cause.cause, cause.by, 'turns');
        (tally.lost ??= []).push({ round, who, by: cause.by, cause: use?.name ?? plain(cause.cause) });
      }
      streak[who] = 0;
      return;
    }
    if (acted) {
      streak[who] = 0;
      return;
    }
    me.empty++;
    streak[who] = (streak[who] ?? 0) + 1;
    me.emptyInARow = Math.max(me.emptyInARow, streak[who]);
    const grip = [...on(conditions, who)].map(([, x]) => x).find(({ cause: c, by }) => c && by && isFoe(by, who))
      ?? [...on(effects, who)].map(([effect, by]) => ({ cause: effect, by })).find(({ by }) => by && isFoe(by, who));
    if (grip) {
      me.held++;
      (tally.held ??= []).push({ round, who, by: grip.by, cause: plain(grip.cause) });
    }
  };
  /** What stops a creature from acting now, or null. */
  const stopOf = (who) => {
    for (const [condition, source] of on(conditions, who)) if (STOPPED.includes(condition)) return source;
    return null;
  };

  let dealt = null; // the last damage roll, for who did it
  for (const e of events) {
    if (e.round) round = e.round;
    switch (e.type) {
      case 'turn': {
        finishTurn();
        const { hp } = person(e.who);
        turn = { who: e.who, able: hp > 0, stopped: hp > 0 ? stopOf(e.who) : null, acted: false };
        break;
      }
      case 'answer':
        if (e.use) saidYes = e.who;
        break;
      case 'reaction': {
        if (e.used === null) break;
        actor = e.who;
        // The second part of a Legendary Action belongs to the use of the first.
        if (e.moment === 'legendary_goes_on') break;
        const id = String(e.used).split(':')[0];
        const use = used(e.who, e.line ?? REACTIONS[id] ?? title(id), { n: e.n });
        if (INDIRECT.includes(id)) Object.assign(use, { ability: id, changed: null });
        reacted = use;
        break;
      }
      case 'action': {
        if (e.cause === 'Command') {
          // It can't do anything else on this turn. Moving where it's told isn't acting either.
          if (turn) turn.stopped ??= { cause: 'Command', by: e.by };
          break;
        }
        actor = e.who;
        const id = slug(plain(e.does));
        // Some Reactions are told twice: as the Reaction, and then as what it does.
        const same = Boolean(reacted) && reacted.who === e.who && reacted.ability === id;
        if (same && e.target) reacted.target = e.target;
        reacted = null;
        if (!same && !IDLE.includes(id)) {
          if (turn?.who === e.who) turn.acted = true;
          used(e.who, e.does, { n: e.n, target: e.target ?? e.targets?.[0] });
        }
        // The log has no event of its own for an item that is used up, or for a familiar's spell.
        const [, item] = Object.entries(has[e.who] ?? {}).find(([key, own]) => /^(item|daily):/.test(key) && !own.charges && plain(own.name) === plain(e.does)) ?? [];
        if (item) spend(e.who, item, 1);
        break;
      }
      case 'attack': {
        actor = e.who;
        if (turn?.who === e.who) turn.acted = true;
        const spell = useOf(e.with, e.who);
        const known = spell && spell.kind === 'ability' && spell.round === round;
        const use = known ? spell : used(e.who, e.with, { n: e.n, target: e.target, kind: 'attack' });
        bump((use.did ??= {}), e.hit ? 'hits' : 'misses', 1);
        if (e.critical) bump(use.did, 'criticals', 1);
        if (e.hit) use.changed = true;
        const strike = tally.uses.at(known ? -1 : -2);
        if (strike?.ability === 'opportunity-attack' && strike.who === e.who && !strike.did) {
          strike.did = { [e.hit ? 'hits' : 'misses']: 1 };
          strike.changed = e.hit;
        }
        // Parry comes last, once the attack is known to hit.
        const ac = e.ac - (e.parry?.ac ?? 0);
        const good = (d20, total, more = 0) => d20 === 20 || (d20 !== 1 && total >= ac - more);
        for (const cause of influences(e, good, [e.who, e.target])) {
          const from = behind(cause, e.n, e.who);
          if (!from) continue;
          bump((from.did ??= {}), 'rolls', 1);
          if (cause.tamed) from.changed = true;
          if (cause.before === cause.after) continue;
          from.changed = true;
          bump(from.did, cause.after ? 'madeHit' : 'madeMiss', 1);
          if (!e.hit && !cause.after) tally.missed.push({ round, who: e.who, target: e.target, by: cause.by, cause: from.name });
        }
        if (e.parry) {
          const parry = used(e.target, e.parry.cause, { n: e.n, target: e.who });
          if (!e.hit) {
            parry.changed = true;
            parry.did = { madeMiss: 1 };
            tally.missed.push({ round, who: e.who, target: e.target, by: e.target, cause: parry.name });
          }
        }
        break;
      }
      case 'save':
      case 'check': {
        if (e.dc !== undefined) {
          const good = (d20, total) => total >= e.dc;
          for (const cause of influences(e, good, [e.who])) {
            const from = behind(cause, e.n, e.who);
            if (!from) continue;
            bump((from.did ??= {}), 'rolls', 1);
            if (cause.before === cause.after) continue;
            from.changed = true;
            bump(from.did, cause.after ? 'madeSave' : 'madeFail', 1);
          }
        }
        if (e.type === 'check') {
          if (turn?.who === e.who) turn.acted = true;
          break;
        }
        const by = [...on(conditions, e.who).values()].find(({ cause }) => cause === e.cause)?.by ?? lastBy.get(slug(plain(e.cause ?? '')));
        if (by && e.cause !== 'Concentration') did(e.cause, by, e.success ? 'saved' : isFoe(by, e.who) ? 'failed' : 'ownFailed', 1);
        // A save that succeeded changed nothing by itself.
        if (by && e.success) {
          const use = useOf(e.cause, by);
          if (use) use.changed = Object.keys(use.did).some((key) => !['saved', 'rolls', 'misses'].includes(key));
        }
        break;
      }
      case 'damage':
        dealt = e;
        if (e.who) actor = e.who;
        break;
      case 'roll':
        if (e.who) actor = e.who;
        break;
      case 'hp': {
        const me = person(e.who);
        const change = e.to - e.from;
        me.hp = e.to;
        if (e.max) me.max = e.max;
        if (change < 0 || e.temporary) {
          const amount = e.from - e.to + (e.temporary ?? 0);
          me.taken += amount;
          const lasting = on(effects, e.who).get(e.cause) ?? [...on(conditions, e.who).values()].find(({ cause }) => cause === e.cause)?.by
            ?? [...zones.values()].find(({ label }) => label === e.cause)?.by;
          const by = lasting ?? (dealt?.cause === e.cause ? dealt.who : undefined) ?? lastBy.get(slug(plain(e.cause ?? ''))) ?? null;
          if (by && isFoe(by, e.who)) {
            bump(person(by).damage, plain(e.cause), amount);
            did(e.cause, by, 'damage', amount);
          } else if (by) person(by).friendlyFire += amount;
          if (e.to === 0 && e.from > 0) {
            me.dropped++;
            if (turn?.who === e.who) turn.fell = true;
          }
        } else if (change > 0) {
          const by = e.by ?? (e.cause ? actor : e.who) ?? e.who;
          me.restored += change;
          bump(person(by).healing, plain(e.cause ?? 'A natural 20'), change);
          // What a rest gives isn't the use of an ability.
          if (!RESTING.includes(e.cause)) did(e.cause, by, 'healing', change);
        }
        break;
      }
      case 'status':
        if (e.status === 'dead') {
          person(e.who).died = 1;
          person(e.who).hp = 0;
        } else if (e.status === 'knocked-out') person(e.who).hp = 0;
        break;
      case 'condition':
        if (e.gained) {
          on(conditions, e.who).set(e.condition, { cause: e.cause, by: e.by ?? null });
          if (e.by && isFoe(e.by, e.who)) did(e.cause, e.by, 'conditions', 1);
        } else on(conditions, e.who).delete(e.condition);
        // Something that stops it at the very start of its turn, or stops stopping it.
        if (turn?.who === e.who && !turn.acted && !turn.fell && e.gained) turn.stopped ??= stopOf(e.who);
        break;
      case 'effect':
        if (e.gained) on(effects, e.who).set(e.effect, e.by ?? null);
        else on(effects, e.who).delete(e.effect);
        break;
      case 'zone-added':
        zones.set(e.zone, e);
        break;
      case 'zone-ended':
        zones.delete(e.zone);
        break;
      case 'resource': {
        const own = has[e.who]?.[e.resource];
        if (own && e.to > e.from) spend(e.who, own, e.to - e.from);
        else if (own) own.left += e.from - e.to;
        break;
      }
      case 'hit-dice':
        bump(person(e.who).spent, 'Hit Dice', e.dice.length);
        break;
      case 'end':
        finishTurn();
        Object.assign(tally, { winner: e.winner, reason: e.reason, rounds: e.rounds });
        break;
      default:
    }
  }

  function spend(who, own, amount) {
    own.left -= amount;
    bump(person(who).spent, own.name, amount);
    if (own.left <= 0) (tally.ranOut ??= []).push({ who, what: own.name, round });
  }

  for (const [id, own] of Object.entries(has)) {
    for (const { name, left } of Object.values(own)) person(id).left[name] = Math.max(0, left);
  }
  for (const [id, data] of people) tally.creatures[id] = data;
  return tally;
}

/** One tally for a whole day, from those of its parts. */
export function joinTallies(tallies) {
  const all = { rounds: 0, winner: null, reason: null, creatures: {}, uses: [], missed: [] };
  tallies.forEach((tally, i) => {
    const part = i + 1;
    all.rounds += tally.rounds;
    if (tally.reason) Object.assign(all, { winner: tally.winner, reason: tally.reason });
    for (const list of ['uses', 'missed', 'lost', 'held', 'ranOut']) {
      if (tally[list]) (all[list] ??= []).push(...tally[list].map((entry) => ({ part, ...entry })));
    }
    for (const [id, now] of Object.entries(tally.creatures)) {
      const old = all.creatures[id];
      if (!old) {
        all.creatures[id] = structuredClone(now);
        continue;
      }
      // A rest doesn't know anyone's name or side.
      if (old.side === null) Object.assign(old, { name: now.name, side: now.side });
      for (const key of ['dropped', 'turns', 'lost', 'held', 'empty', 'taken', 'friendlyFire', 'restored']) old[key] += now[key];
      old.died = Math.max(old.died, now.died);
      old.emptyInARow = Math.max(old.emptyInARow, now.emptyInARow);
      old.hp = now.hp;
      old.max = now.max || old.max;
      for (const key of ['damage', 'healing', 'spent']) for (const [name, amount] of Object.entries(now[key])) old[key][name] = (old[key][name] ?? 0) + amount;
      Object.assign(old.left, now.left);
    }
  });
  return all;
}
