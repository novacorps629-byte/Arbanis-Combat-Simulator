// What happens between two fights of the same day: the fallen are cared for, wounds are healed and
// the party takes a Short Rest. Page numbers are from the SRD 5.2.1.
//
// The SRD says what a rest gives back. Who spends what is a choice, and it is made this way:
//   - right after the fight, anyone dying gets first aid (a Healer's Kit when someone has one, or
//     else a DC 10 Medicine check each round, page 18) while they go on making Death Saving Throws
//   - the day's healers cast Cure Wounds on anyone at 0 Hit Points, who couldn't rest otherwise
//     (page 187: "you must have at least 1 Hit Point"). Without a healer, a Stable creature is
//     waited for: it regains 1 Hit Point after 1d4 hours (page 18)
//   - a Wizard uses Arcane Recovery and a Druid Natural Recovery (page 46) in the first rest where
//     all of it helps, for the highest slots
//   - a Sorcerer uses Sorcerous Restoration in the first rest where all of it helps (page 66)
//   - a healer who has Prayer of Healing casts it when it helps at least two (page 154): 2d8 Hit
//     Points and a Short Rest of their own for up to five, once each until a Long Rest
//   - a Warlock of the Ledger-Keeper pays what it owes before the rest, if it can
//   - whoever has a wound that rests don't heal (Gray Wound; P38) is treated before the rest, with one
//     Medicine check by whoever is best at it. If that fails, it has to wait for the next rest, and no
//     Hit Dice are spent on nothing
//   - during the rest everyone spends a Hit Die for as long as it wouldn't be partly wasted on average
//   - after it, the healers cast Cure Wounds on anyone still below half their Hit Points. Not during
//     it: casting a spell stops a rest (page 187)

import * as engine from '../../engine/dist/index.js';
import { rollDice } from '../core/dice.js';
import { createRng, rollDie } from '../core/rng.js';
import { frozen } from './fight.js';

const HEALING = 'cure-wounds';
const PRAYER = 'prayer-of-healing';

/**
 * How the characters of one side come out of a finished fight, by id. What lasted from the fight
 * is over: Concentration, conditions, spells and other shapes. A planted rod is picked up again. Everything spent stays spent, also what the
 * familiars of each have cast (`familiars`, by id).
 */
export function afterFight(state, side) {
  const out = {};
  const members = [...state.encounter.combatants, ...state.fled];
  for (const [id, { build, state: now }] of Object.entries(state.characters)) {
    if (members.find((c) => c.id === id)?.side !== side) continue;
    // Falling to 0 Hit Points is what makes someone Unconscious, so that one stays.
    const down = now.hp.current === 0;
    out[id] = { build, state: { ...structuredClone(now), concentration: null, shape: null, inventory: now.inventory.map(({ away: _, gnawed: __, ...item }) => item), conditions: now.conditions.filter((x) => down && x === 'unconscious') } };
    // What is planted waits for the next fight, and so does what was lifted (College of the Cant).
    const { verse, lifted } = members.find((c) => c.id === id);
    if (verse || lifted) out[id].kept = { ...(verse ? { verse } : {}), ...(lifted ? { lifted } : {}) };
    const familiars = members.filter(({ summon }) => summon?.by === id).map((c) => [c.id, { daily_used: { ...c.daily_used } }]);
    if (familiars.length) out[id].familiars = Object.fromEntries(familiars);
  }
  return out;
}

/**
 * First aid, healing and a Short Rest.
 * @param {object} party from afterFight. It isn't changed
 * @param {object} catalog
 * @param {number|string} seed
 * @param {{ healers?: string[] }} [how] who casts Cure Wounds between fights, in order
 * @returns {{ party: object, events: object[] }} the characters after it, and what happened
 */
export function shortRest(party, catalog, seed, { healers = [] } = {}) {
  const rng = createRng(seed, 'rest');
  const events = [];
  const all = Object.fromEntries(Object.entries(party).map(([id, c]) => [id, { ...c, state: structuredClone(c.state) }]));
  const sheet = (id) => engine.computePlaySheet(all[id].build, all[id].state, catalog);
  const act = (id, action) => {
    const dice = [];
    const from = { int: (min, max) => {
      const die = rollDie(rng, max - min + 1) + min - 1;
      dice.push(die);
      return die;
    } };
    all[id].state = structuredClone(engine.applyAction(all[id].build, all[id].state, catalog, action, { rng: from }).state);
    return dice;
  };
  const hp = (id) => sheet(id).play.hp;
  const alive = () => Object.keys(all).filter((id) => !all[id].state.dead);
  const awake = () => alive().filter((id) => hp(id).current > 0);
  const tell = (type, who, details) => events.push({ type, who, ...details });
  const healed = (who, by, cause, from) => tell('hp', who, { change: 'healing', from, to: hp(who).current, max: hp(who).max, cause, by });

  /** The first healer who can still cast Cure Wounds, and the lowest slot it has left. */
  const healer = () => {
    for (const id of healers) {
      if (!awake().includes(id)) continue;
      const known = sheet(id).spells.find((spell) => spell.id === HEALING);
      if (known?.slot_levels.length) return { id, source: known.source, level: Math.min(...known.slot_levels) };
    }
    return null;
  };
  const cure = (who, { id, source, level }) => {
    const { mechanics, name, level: lowest } = catalog.spells[HEALING];
    const { spellcasting } = sheet(id);
    const { ability } = spellcasting.find((line) => line.source === source) ?? spellcasting[0];
    const modifier = sheet(id).modifiers[ability];
    const from = hp(who).current;
    act(id, { type: 'spend_slot', level });
    const { heal, upcast } = mechanics;
    const rolls = [heal.dice, ...Array(level - lowest).fill(upcast.heal)].map((dice) => rollDice(rng, dice));
    // Disciple of Life: "2 plus the spell slot's level" more.
    const extra = sheet(id).rules.includes('disciple_of_life') ? 2 + level : 0;
    const total = rolls.reduce((sum, roll) => sum + roll.total, modifier + extra);
    tell('action', id, { does: name, targets: [who], level });
    tell('roll', id, { cause: name, dice: rolls.flatMap(({ groups }) => groups.flatMap((g) => g.rolls)), mods: [{ source: 'spellcasting', value: modifier }, ...(extra ? [{ source: 'Disciple of Life', value: extra }] : [])], total });
    act(who, { type: 'heal', amount: total });
    healed(who, id, name, from);
  };

  events.push({ type: 'rest', rest: 'short' });
  const dying = () => alive().filter((id) => hp(id).current === 0 && !all[id].state.stable);
  while (dying().length) {
    const helpers = awake();
    for (const who of dying()) {
      const by = helpers.shift();
      if (by === undefined) break;
      const caster = healer();
      if (caster) {
        cure(who, caster);
        continue;
      }
      const kit = helpers.concat(by).map((id) => [id, sheet(id).play.inventory.find((i) => i.charges - i.charges_spent > 0 && catalog.gear[i.item]?.stabilizes)]).find(([, item]) => item);
      if (kit) {
        act(kit[0], { type: 'use_item', id: kit[1].id, spend_only: true });
        act(who, { type: 'stabilize' });
        tell('action', kit[0], { does: kit[1].name, target: who });
        tell('status', who, { status: 'stable', cause: kit[1].name });
        continue;
      }
      const d20 = rollDie(rng, 20);
      const { modifier: value } = sheet(by).skills.find(({ skill }) => skill === 'medicine');
      tell('check', by, { ability: 'wis', skill: 'medicine', dice: [d20], d20, mods: [{ source: 'medicine', value }], total: d20 + value, dc: 10, success: d20 + value >= 10, cause: 'First aid' });
      if (d20 + value >= 10) {
        act(who, { type: 'stabilize' });
        tell('status', who, { status: 'stable', cause: 'First aid' });
      }
    }
    for (const who of dying()) {
      // Exhaustion and Disciplined Survivor count for it, as in a fight (pages 181 and 52).
      const { rules, proficiency_bonus: bonus } = sheet(who);
      const { trained, tired } = engine.deathSaveModifiers(rules, bonus, all[who].state.exhaustion);
      const mods = [{ source: 'Disciplined Survivor', value: trained }, { source: 'Exhaustion', value: tired }].filter(({ value }) => value);
      const [d20] = act(who, { type: 'death_save' });
      const total = d20 + trained + tired;
      tell('death-save', who, { dice: [d20], d20, ...(mods.length ? { mods, total } : {}), success: d20 === 20 || (d20 > 1 && total >= 10) || rules.includes('wound_closure') });
      const { dead, stable } = all[who].state;
      if (dead || stable) tell('status', who, { status: dead ? 'dead' : 'stable' });
    }
  }
  const still = alive().filter((id) => hp(id).current === 0);
  for (const who of still) {
    const caster = healer();
    if (caster) cure(who, caster);
  }
  const waiting = still.filter((id) => hp(id).current === 0).map((who) => ({ who, hours: rollDie(rng, 4) }));
  for (const { who, hours } of waiting) {
    act(who, { type: 'heal', amount: 1 });
    tell('wait', who, { dice: [hours], hours });
    healed(who, who, 'Time', 0);
  }

  // The Ledger-Keeper is paid before the rest gives anything back (1 minute): with a Pact Magic slot when
  // there is one, because those come back with it. Someone who can't afford it still owes it afterwards.
  for (const who of awake()) {
    const { debt } = all[who].state;
    if (!debt) continue;
    const { play, proficiency_bonus: each } = sheet(who);
    const slot = (play.pact_magic?.slots ?? 0) > (play.pact_magic?.spent ?? 0);
    const owed = debt.balance ? Math.max(0, debt.balance - (slot ? 3 * each : 0)) : Math.max(0, debt.loan.die - (slot ? 3 : 0)) * each;
    const from = play.hp.current;
    // Part of a balance can be paid, and a loan only in full. Whoever A Reprieve saved helps when it has to.
    const helper = debt.loan?.kind === 'reprieve' && awake().includes(debt.loan.saved) && debt.loan.saved !== who ? debt.loan.saved : null;
    const mine = Math.min(owed, from - 1);
    const theirs = owed - mine;
    // With 1 Hit Point and no slot, there is nothing to pay toward a balance with.
    if (debt.balance && !mine && !slot) continue;
    if (!debt.balance && theirs && (!helper || theirs > hp(helper).current - 1)) continue;
    if (slot) act(who, { type: 'spend_pact_slot' });
    if (mine) act(who, { type: 'set_hp', current: from - mine });
    if (!debt.balance && theirs) act(helper, { type: 'set_hp', current: hp(helper).current - theirs });
    const left = debt.balance ? theirs : 0;
    act(who, { type: 'set_debt', debt: left ? { balance: left } : null });
    const helped = !debt.balance && theirs ? ` (${theirs} of them from ${sheet(helper).name})` : '';
    tell('ledger', who, { does: `pays the Ledger-Keeper ${debt.balance ? mine : owed} Hit Points${helped}${slot ? ' and a Pact Magic slot' : ''}${left ? `, and still owes ${left}` : ''}` });
    if (mine) tell('hp', who, { change: 'paid', from, to: hp(who).current, max: hp(who).max, cause: 'On Credit' });
    if (helped) tell('hp', helper, { change: 'paid', from: hp(helper).current + theirs, to: hp(helper).current, max: hp(helper).max, cause: 'On Credit' });
  }

  const medicine = (id) => sheet(id).skills.find(({ skill }) => skill === 'medicine').modifier;
  for (const who of alive().filter((id) => all[id].state.open_wound)) {
    const { name: cause, dc } = all[who].state.open_wound;
    const [by] = awake().sort((a, b) => medicine(b) - medicine(a));
    const d20 = rollDie(rng, 20);
    const total = d20 + medicine(by);
    tell('check', by, { ability: 'wis', skill: 'medicine', dice: [d20], d20, mods: [{ source: 'medicine', value: medicine(by) }], total, dc, success: total >= dc, cause });
    if (total < dc) continue;
    act(who, { type: 'set_open_wound', wound: null });
    tell('status', who, { status: 'treated', cause });
  }

  /** The slots that Arcane or Natural Recovery gives back, highest first, or none when some would be wasted. */
  const recovery = (id) => {
    const { play, classes } = sheet(id);
    const use = play.uses.find(({ key, spent, max }) => /^(wizard:arcane|druid:natural)-recovery$/.test(key) && spent < max);
    if (!use) return { slots: [] };
    let left = Math.ceil(classes.find((c) => use.key.startsWith(`${c.class_id}:`)).level / 2);
    const levels = [];
    for (const { level, spent, committed = 0 } of [...play.spell_slots].sort((a, b) => b.level - a.level)) {
      for (let i = 0; i < spent - committed && level <= left && level < 6; i++, left -= level) levels.push(level);
    }
    return { slots: left ? [] : levels, name: use.name };
  };
  /** Sorcerous Restoration (page 66): up to half the Sorcerer level in points, once until a Long Rest. */
  const restores = (id) => {
    const { play, classes } = sheet(id);
    const use = play.uses.find(({ key, spent, max }) => key === 'sorcerer:sorcerous-restoration' && spent < max);
    const points = play.uses.find(({ key }) => key === 'sorcerer:sorcery-points');
    const level = classes.find((c) => c.class_id === 'sorcerer')?.level ?? 0;
    return use && points?.spent >= Math.floor(level / 2) ? use.name : null;
  };
  const spentBy = (id) => {
    const { play } = sheet(id);
    return [...play.uses.map(({ key, spent }) => [`uses:${key}`, spent]), ...play.spell_slots.map(({ level, spent }) => [`spell_slot:${level}`, spent])];
  };

  /** What a Short Rest gives someone back. */
  const restOf = (id) => {
    const { play, modifiers, rules } = sheet(id);
    // Periapt of Wound Closure: Hit Dice restore twice as much.
    const twice = rules.includes('wound_closure') ? 2 : 1;
    const before = spentBy(id);
    const from = play.hp.current;
    let now = from;
    const spend = [];
    for (const { die, total, spent } of all[id].state.open_wound ? [] : play.hit_dice) {
      for (let left = total - spent; left > 0; left--) {
        // The average of the die, rounded up, with the Constitution modifier.
        if (play.hp.max - now < twice * Math.max(1, die / 2 + 1 + modifiers.con)) break;
        const roll = rollDie(rng, die);
        now = Math.min(play.hp.max, now + twice * Math.max(1, roll + modifiers.con));
        spend.push({ die, roll });
      }
    }
    const { slots, name } = recovery(id);
    const points = restores(id);
    act(id, { type: 'short_rest', hit_dice: spend, ...(slots.length ? { recover_slots: slots } : {}), ...(points ? { recover_points: true } : {}) });
    if (points) tell('action', id, { does: points });
    if (slots.length) tell('action', id, { does: name });
    if (spend.length) {
      tell('hit-dice', id, { dice: spend.map(({ roll }) => roll), sides: spend[0].die, each: modifiers.con, ...(twice > 1 ? { times: twice } : {}) });
      healed(id, id, 'Hit Dice', from);
    }
    const after = new Map(spentBy(id));
    for (const [resource, spent] of before) {
      if (after.get(resource) < spent) tell('resource', id, { resource, from: spent, to: after.get(resource) });
    }
  };

  const praying = () => healers.filter((id) => awake().includes(id)).map((id) => ({ id, known: sheet(id).spells.find((spell) => spell.id === PRAYER) })).find(({ known }) => known?.slot_levels.length);
  // Those who aren't helped by it yet and wouldn't waste any of it on average, the worst off first.
  const inNeed = () => awake().filter((id) => !all[id].state.prayed_for && hp(id).max - hp(id).current >= 9)
    .sort((a, b) => hp(a).current / hp(a).max - hp(b).current / hp(b).max).slice(0, 5);
  for (let by; inNeed().length > 1 && (by = praying()); ) {
    const { mechanics: { heal, upcast }, name, level: lowest } = catalog.spells[PRAYER];
    const level = Math.min(...by.known.slot_levels);
    const targets = inNeed();
    act(by.id, { type: 'spend_slot', level });
    tell('action', by.id, { does: name, targets, level });
    for (const who of targets) {
      const from = hp(who).current;
      const rolls = [heal.dice, ...Array(level - lowest).fill(upcast.heal)].map((dice) => rollDice(rng, dice));
      const extra = sheet(by.id).rules.includes('disciple_of_life') ? 2 + level : 0;
      const total = rolls.reduce((sum, roll) => sum + roll.total, extra);
      tell('roll', by.id, { cause: name, dice: rolls.flatMap(({ groups }) => groups.flatMap((g) => g.rolls)), mods: extra ? [{ source: 'Disciple of Life', value: extra }] : [], total });
      act(who, { type: 'heal', amount: total });
      act(who, { type: 'prayed_for' });
      healed(who, by.id, name, from);
      // "gain the benefits of a Short Rest" in ten minutes, before the hour that everyone takes.
      restOf(who);
    }
  }
  for (const id of alive()) restOf(id);

  for (const id of alive().sort((a, b) => hp(a).current / hp(a).max - hp(b).current / hp(b).max)) {
    for (let caster; hp(id).current < hp(id).max / 2 && (caster = healer()); ) cure(id, caster);
  }
  // Celestial Resilience (P53): Temporary Hit Points after the rest, for up to five others too.
  for (const id of alive()) {
    const amounts = engine.celestialResilience(sheet(id));
    if (!amounts) continue;
    const others = alive().filter((x) => x !== id).slice(0, 5);
    for (const [who, amount] of [[id, amounts.own], ...others.map((x) => [x, amounts.others])]) {
      if (amount <= hp(who).temp) continue;
      act(who, { type: 'set_temp_hp', amount });
      tell('action', id, { does: 'Celestial Resilience', targets: [who] });
    }
  }
  // Someone who came round is Prone, but not after an hour's rest.
  for (const id in all) all[id].state = frozen({ ...all[id].state, conditions: all[id].state.conditions.filter((x) => x !== 'prone') });
  return { party: all, events: events.map((event, i) => ({ n: i + 1, round: 0, turn: null, ...event })) };
}
