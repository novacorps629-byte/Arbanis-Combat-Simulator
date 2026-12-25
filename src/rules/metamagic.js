// The Sorcerer's Metamagic (SRD 5.2.1 pages 66 and 67) and the Evoker's Sculpt Spells and
// Overchannel (page 83): what a spell can be cast with. The engine checks and pays for each.
//
//   Quickened Spell     entries of their own, because they take a Bonus Action
//   Distant Spell       an option for whoever is too far for the spell as it is
//   the others          in the `choose` of a spell's option, and in `does.tricks` for the tactics
//   Empowered, Seeking  asked after the roll, as choices of the engine

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { around, viewOf } from './fight.js';

const COST = { careful: 1, distant: 1, extended: 1, heightened: 2, quickened: 2, subtle: 1, transmuted: 1, twinned: 1 };
/** "Acid, Cold, Fire, Lightning, Poison, Thunder" (page 67). */
export const TRANSMUTABLE = ['acid', 'cold', 'fire', 'lightning', 'poison', 'thunder'];

const known = new WeakMap();
/** What a character can do to its spells now, or null when it is nothing. */
export function tricksOf(state, me) {
  if (me.character === null) return null;
  const now = state.characters[me.character];
  const kept = known.get(now);
  if (kept && kept.used === me.free_metamagic && kept.turn === state.encounter.turn) return kept.tricks;
  const sheet = engine.computePlaySheet(now.build, now.state, around(state).catalog);
  const pool = sheet.play.uses.find(({ key }) => key.endsWith(':sorcery-points'));
  const left = pool ? pool.max - pool.spent : 0;
  const innate = sheet.toggles.some(({ key, active }) => active && key.endsWith(':innate-sorcery'));
  // Arcane Apotheosis: one option on each of its turns costs nothing.
  const free = innate && !me.free_metamagic && sheet.rules.includes('arcane_apotheosis') && state.encounter.order[state.encounter.turn] === me.id;
  const can = Object.keys(COST).filter((option) => sheet.features.includes(`${option[0].toUpperCase()}${option.slice(1)} Spell`) && (free || COST[option] <= left));
  const strong = sheet.play.uses.find(({ key }) => key.endsWith(':overchannel'));
  const tricks = can.length || strong || sheet.rules.includes('sculpt_spells')
    ? {
      can, left, free, spares: Math.max(1, sheet.modifiers.cha), two: innate && sheet.rules.includes('sorcery_incarnate'),
      sculpts: sheet.rules.includes('sculpt_spells'), overchannels: strong ? { spent: strong.spent } : null,
    } : null;
  known.set(now, { used: me.free_metamagic, turn: state.encounter.turn, tricks });
  return tricks;
}

/** What one option takes from the Sorcery Points that are left. */
const costOf = ({ free }, option) => (free ? 0 : COST[option]);

/** The options that fit a spell, with what has to be chosen for each. */
function fitting({ can, spares }, spell) {
  const m = spell.mechanics;
  const types = [...(m.damage ?? []), ...(m.follow_up?.damage ?? [])].map(({ type }) => type).concat(m.damage_types ?? []);
  const fits = {
    careful: () => (m.save ? { targets: spares } : null),
    heightened: () => (m.save ? { targets: 1 } : null),
    distant: () => (/^Touch$|^\d+ feet$/.test(spell.range) ? {} : null),
    extended: () => (/\b(minute|hour|day)s?\b/i.test(spell.duration) ? {} : null),
    subtle: () => ({}),
    transmuted: () => (types.some((type) => TRANSMUTABLE.includes(type)) ? { damage_type: TRANSMUTABLE } : null),
    twinned: () => (spell.level > 0 && m.upcast?.targets ? {} : null),
  };
  return can.flatMap((option) => {
    const how = fits[option]?.();
    return how ? [{ option, ...how }] : [];
  });
}

/** Whether the Evoker's own spell can have its dice at their highest (page 83). */
const canOverchannel = (state, me, { id, level, mechanics: m }, slot) => {
  const { build, state: now } = state.characters[me.character];
  return level > 0 && slot <= 5 && m.damage?.length > 0
    && engine.computePlaySheet(build, now, around(state).catalog).spells.some((x) => x.id === id && x.source === 'Wizard');
};

/** What a spell's option can be changed with: Metamagic, whom Sculpt Spells spares, Overchannel. */
export function changesTo(state, me, { spell: id, slot_level: slot, metamagic }) {
  const tricks = tricksOf(state, me);
  const spell = around(state).catalog.spells[id];
  if (!tricks || !spell?.mechanics || spell.mechanics.no_combat_effect) return {};
  const options = fitting(tricks, spell);
  const sculpts = tricks.sculpts && spell.school === 'evocation' && spell.mechanics.save;
  return {
    // Quickened Spell is the first option of its entry: another needs Sorcery Incarnate.
    ...(options.length && (!metamagic || tricks.two) ? { [metamagic ? 'metamagic_more' : 'metamagic']: options } : {}),
    ...(options.length > 1 && !metamagic && tricks.two ? { metamagic_more: options } : {}),
    ...(sculpts ? { sculpt: { count: 1 + spell.level } } : {}),
    ...(tricks.overchannels && canOverchannel(state, me, spell, slot ?? spell.level) ? { overchannel: [true] } : {}),
  };
}

/** The same for the tactics, with what the Sorcery Points are worth. */
export function tricksFor(state, me, spell, slot, metamagic) {
  const tricks = tricksOf(state, me);
  if (!tricks) return {};
  const { left, free, overchannels, spares, two } = tricks;
  const options = metamagic && !two ? [] : fitting(tricks, spell).map(({ option }) => option);
  const points = left - (metamagic && !free ? COST[metamagic.option] : 0);
  const usable = options.filter((option) => (free && !metamagic) || COST[option] <= points);
  const sculpts = tricks.sculpts && spell.school === 'evocation' && spell.mechanics.save;
  // The first time in a day costs nothing. After that it hurts too much.
  const strongest = overchannels?.spent === 0 && slot >= 3 && canOverchannel(state, me, spell, slot);
  return {
    ...(metamagic ? { share: costOf(tricks, metamagic.option) / Math.max(1, left) } : {}),
    ...(usable.length ? { tricks: { can: usable, left: points, free: free && !metamagic, spares, second: Boolean(metamagic) } } : {}),
    ...(sculpts ? { sculpts: 1 + spell.level } : {}),
    ...(strongest ? { overchannel: true } : {}),
  };
}

/** The most that dice can show, over their average: 2d6 has 12 and 7. */
export function highest(parts) {
  let [most, average] = [0, 0];
  for (const { dice } of parts) {
    for (const { sign, count, sides } of dice ? parseDice(dice).groups : []) {
      most += sign * count * sides;
      average += (sign * count * (sides + 1)) / 2;
    }
  }
  return average ? most / average : 1;
}

/** Every spell with a casting time of an action again, for a Bonus Action and Sorcery Points. */
export function quickened(state, me, spells) {
  const tricks = tricksOf(state, me);
  if (!tricks?.can.includes('quickened')) return [];
  return spells
    .filter(({ cost, action }) => cost === 'action' && !around(state).catalog.spells[action.spell].mechanics?.no_combat_effect)
    .map((entry) => ({ ...entry, cost: 'bonus_action', label: `${entry.label} (Quickened Spell)`, action: { ...entry.action, metamagic: { option: 'quickened' } } }));
}

/** How far a spell reaches with Distant Spell: twice as far, or 30 feet for a touch. */
export function farther(state, me, { spell: id, metamagic }) {
  if (metamagic || !tricksOf(state, me)?.can.includes('distant')) return null;
  const { range } = around(state).catalog.spells[id];
  return range === 'Touch' ? 30 : 2 * (Number(/^(\d+) feet$/.exec(range)?.[1]) || 0) || null;
}
