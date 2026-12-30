// The planted verses of the College of the Cant, Allen's own Bard subclass: which spells a Bard gives
// to the others before a fight, and who carries them. The rules are in the engine (verses.ts and
// subclasses-cant.ts). Without anything in the setup, the computer picks.

import * as engine from '../../engine/dist/index.js';
import { effectOf } from './effects.js';
import { around, memberOf, viewOf } from './fight.js';
import { spaceOf } from './movement.js';

/** What a carrier's action is well spent on, for a verse with Concentration: the best first.
 * Nobody knows yet whom they will meet, so what works on Humanoids only comes last. */
const HOLDS = ['hypnotic-pattern', 'slow', 'fear', 'web', 'faerie-fire', 'hideous-laughter', 'bless', 'hold-person'];
/** What takes no more than a Bonus Action, or does harm at once. */
const HELPS = ['healing-word', 'mass-healing-word', 'dissonant-whispers', 'shatter', 'cure-wounds'];
const VERSE = 'planted-verse';

const sheetOf = (state, { character }) => {
  const { build, state: now } = state.characters[character];
  return engine.computePlaySheet(build, now, around(state).catalog);
};
const isDown = (state, id) => viewOf(state, id).hp === 0;
/**
 * Whether it could carry a verse of `bard`'s and release it: it speaks a language that the Bard knows
 * (the engine has the last word), and it doesn't fight in a Rage.
 */
const canSpeak = (state, bard, c) => (c.character === null
  ? engine.sharesLanguage(Object.keys(sheetOf(state, bard).languages), around(state).catalog.monsters[c.monster].languages)
  : !sheetOf(state, c).toggles.some((toggle) => toggle.no_spells));

/** What the engine doesn't let speak: a shape that a spell gave it, except by its own Shapechange. */
const isBeast = (state, { character }) => character !== null && ['polymorph', 'true-polymorph', 'animal-shapes'].includes(state.characters[character].state.shape?.source);

/** The verses that `bard` plants when nobody says which: `[{ to, spell, level }]`. */
export function usualVerses(state, bard) {
  const { catalog: { spells } } = around(state);
  const view = viewOf(state, bard.id);
  const own = view.spellcasting.find(({ list }) => list === 'bard')?.spells ?? [];
  const left = Object.fromEntries(sheetOf(state, bard).play.spell_slots.map(({ level, total, spent }) => [level, total - spent]));
  const carried = state.encounter.combatants.filter(({ verse }) => verse?.by === bard.id);
  const free = state.encounter.combatants.filter((c) => c.side === bard.side && c !== bard && !c.summon && !c.verse && !isDown(state, c.id) && !isBeast(state, c) && canSpeak(state, bard, c));
  // Whoever casts spells of its own has better uses for its slot of the turn and its Concentration.
  const casters = new Set(free.filter(({ id }) => viewOf(state, id).spellcasting.length).map(({ id }) => id));
  free.sort((a, b) => casters.has(a.id) - casters.has(b.id));
  const plan = [];
  let room = view.proficiency_bonus - carried.length;
  // The Bard keeps the last slot of each level for itself.
  const plant = (id, to) => {
    const { level } = spells[id];
    if (room <= 0 || !to || !(left[level] >= 2)) return false;
    left[level] -= 1;
    room -= 1;
    plan.push({ to: to.id, spell: id, level });
    free.splice(free.indexOf(to), 1);
    return true;
  };
  const holds = HOLDS.filter((id) => own.includes(id));
  const fresh = !carried.some(({ verse }) => spells[verse.spell].concentration);
  const saves = (c) => viewOf(state, c.id).modifiers.con;
  const steady = free.filter(({ id }) => !casters.has(id)).sort((a, b) => saves(b) - saves(a))[0];
  if (fresh) holds.some((id) => plant(id, steady));
  for (const id of HELPS.filter((x) => own.includes(x))) plant(id, free[0]);
  while (own.includes('healing-word') && plant('healing-word', free[0]));
  return plan;
}

/** What can't be planted usefully: nothing in a fight offers a planted Hellish Rebuke yet. */
const NOT_OFFERED = ['hellish-rebuke'];

/**
 * What the player of `bard` can choose before a fight, for the fight screen: `null` for anyone who isn't of the
 * College of the Cant. Only what does something in a fight is offered, and the engine has the last word.
 * @returns {null | { most: number, slots: { level: number, left: number }[], spells: string[], carriers: string[],
 *   lines: string[] | null, worm: { targets: string[] } | null }} `lines` are the spells that it
 *   could have lifted (from level 6), and `worm` is there from level 14
 */
export function verseChoices(state, bard) {
  if (bard.character === null) return null;
  const view = viewOf(state, bard.id);
  if (!view.rules.includes('planted_verse')) return null;
  const { catalog } = around(state);
  const sheet = sheetOf(state, bard);
  const known = Object.keys(sheet.languages);
  const fits = ({ id, level, mechanics, ...spell }) => level >= 1 && level <= 3 && mechanics && engine.verseTime(spell) && !NOT_OFFERED.includes(id);
  const spells = (view.spellcasting.find(({ list }) => list === 'bard')?.spells ?? []).filter((id) => fits(catalog.spells[id]));
  const shares = (c, heard) => c.character !== null || engine.sharesLanguage(known, catalog.monsters[c.monster].languages, heard);
  const others = state.encounter.combatants.filter((c) => c !== bard && !c.summon);
  return {
    most: view.proficiency_bonus,
    slots: sheet.play.spell_slots.filter(({ level }) => level <= 3).map(({ level, total, spent }) => ({ level, left: total - spent })),
    spells,
    carriers: others.filter((c) => c.side === bard.side && shares(c, false)).map(({ id }) => id),
    lines: view.rules.includes('lifted_lines')
      ? Object.values(catalog.spells).filter((spell) => fits(spell) && spell.lists.some((list) => engine.ARCANE.includes(list)) && !spells.includes(spell.id)).map(({ id }) => id)
      : null,
    worm: view.rules.includes('earworm') ? { targets: others.filter((c) => c.side !== bard.side && shares(c, true)).map(({ id }) => id) } : null,
  };
}

/**
 * Plants what everyone of the College of the Cant plants before a fight. `members` says for each who
 * was in the setup what it says about it: `verses`, `lifted`, `earworm`, and what is `kept` from an
 * earlier fight of the day.
 */
export function plantVerses(state, members, byHand, act) {
  const old = new Map(members.filter(({ kept }) => kept).map(({ id, kept: { verse, lifted } }) => [id, { ...(lifted ? { lifted } : {}), ...(verse && memberOf(state, verse.by) ? { verse } : {}) }]));
  if (old.size) state.encounter = { ...state.encounter, combatants: state.encounter.combatants.map((c) => ({ ...c, ...old.get(c.id) })) };
  for (const { id, verses, lifted, earworm } of members) {
    if (lifted) act({ type: 'lift_lines', id, spells: lifted });
    const bard = memberOf(state, id);
    const isBard = bard.character !== null && viewOf(state, id).rules.includes('planted_verse');
    const plan = verses ?? (isBard && !byHand.includes(id) ? usualVerses(state, bard) : []);
    for (const { to, spell, level } of plan) act({ type: 'plant', id, target: to, spell, level: level ?? around(state).catalog.spells[spell]?.level });
    if (earworm) act({ type: 'plant', id, target: earworm.to, spell: earworm.spell, level: earworm.level ?? around(state).catalog.spells[earworm.spell]?.level, earworm: true });
  }
}

/**
 * The trigger line of an Earworm, spoken on `me`'s turn: one option for each creature that the spell
 * can be aimed at. An area is put over it. Cones, lines and walls aren't offered.
 */
export function addEarworms(state, me, { add }) {
  const { catalog: { spells } } = around(state);
  for (const c of state.encounter.combatants.filter(({ verse, side }) => verse?.earworm && memberOf(state, verse.by)?.side === me.side && side !== me.side)) {
    const { spell: id } = c.verse;
    const { mechanics: m, name, range } = spells[id];
    const shape = m?.area?.shape;
    if (!m || ['cone', 'line'].includes(shape) || m.wall) continue;
    const action = { type: 'cast', id: c.id, item: VERSE, power: 'verse', spell: id, spoken_by: me.id };
    const does = effectOf(state, action);
    if (!does) continue;
    const onSelf = /^Self/.test(range);
    for (const t of state.encounter.combatants.filter((x) => x.side !== me.side && x.position && !isDown(state, x.id) && (!onSelf || x === c))) {
      const { position: { x, y }, size } = spaceOf(state, t.id);
      const aim = shape && !onSelf ? { targets: [], area: { point: shape === 'cube' ? { x, y } : { x: x + size / 2, y: y + size / 2 } } } : shape ? { targets: [], area: {} } : { targets: [t.id] };
      add({ kind: 'earworm', named: id, cost: 'free', label: `Speak the line: ${c.name} blurts out ${name} at ${t.name}`, target: t.id, does: { ...does, range: 10_000, level: 0, above: 0, limited: false, charge: undefined }, action: { ...action, ...aim } });
    }
  }
}
