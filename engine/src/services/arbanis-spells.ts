/**
 * What Allen's own spells do that no other spell does (our addition, 29 December 2026): Compound
 * Interest, Pins and Needles, Witch's Vigil, Catchy Tune, Stillsong and Roots Reclaiming. Like
 * `highestSpells`, `arbanisSpells` gets the encounter's own tools from `applyEncounterAction`.
 *
 * What lasts is a mark on whoever it is on. `stage` says how far the spell has come there.
 */

import type { SpellDef } from "../models/content";
import { ModifierSchema } from "../models/content";
import type { EffectEnd, EncounterCombatant, SpellMark } from "../models/encounter";
import { ZoneSchema } from "../models/encounter";
import type { Message } from "../models/messages";
import type { GridPoint } from "../rules/areas";
import type { SpellCastResult } from "../rules/casting";
import { type Combatant, type Decision, decision } from "../rules/combatant";
import { rollDamage } from "../rules/damage";
import { gridDistance } from "../rules/grid";
import { message } from "../rules/messages";
import type { HighestTools } from "./highest-spells";

type C = EncounterCombatant;
type Option = { id: string; label: string };

export interface ArbanisTools extends HighestTools {
  pick(d: Decision): string | null;
  /** It stops being hidden. */
  unhide(c: C, why: Message): void;
}

/** "The debt is collected in up to four payments." */
const PAYMENTS = 4;
/** Feet from whoever dropped to whom the debt goes, and from a carrier to whom the tune does. */
const NEXT = 30;
/** Pins and Needles ends when the two are farther apart than this. */
const THREAD = 120;
/** The dice of Witch's Vigil, turn after turn. */
const VIGIL = [4, 6, 8, 10, 12];
/** "A casting can affect no more than three different creatures." */
const LISTENERS = 3;
/** Where a pin goes, and what it does until the caster's next turn. */
export const PINS: Readonly<Record<string, { does: string; modifier: object }>> = {
  hand: {
    does: "Disadvantage on its next attack roll",
    modifier: { rolls: ["attack"], mode: "disadvantage", once: true },
  },
  foot: { does: "15 feet less Speed", modifier: { speed: -15 } },
  head: {
    does: "Disadvantage on saves to keep Concentration",
    modifier: { concentration_saves: "disadvantage" },
  },
};
/** Spells whose target has to hear something, if only in its mind, and that charm or do Psychic damage. */
const HEARD: ReadonlySet<string> = new Set([
  "catchy-tune",
  "compulsion",
  "dissonant-whispers",
  "mass-suggestion",
  "suggestion",
]);
const SWAYS = ["charmed", "frightened"];

/** Whether Stillsong makes a save against this spell succeed. */
export const isHeard = (spell: Pick<SpellDef, "id">): boolean => HEARD.has(spell.id);

/** The same for an ability of a stat block: a song, or what is only for those who hear it. */
export const isHeardAbility = (line: {
  text: string;
  save?: { damage: readonly { type: string }[]; conditions: readonly string[] } | null | undefined;
}): boolean =>
  /\b(?:hears?|sings?)\b/i.test(line.text) &&
  !!line.save &&
  (line.save.damage.some((d) => d.type === "psychic") ||
    line.save.conditions.some((x) => SWAYS.includes(x)) ||
    /\b(?:Charmed|Frightened) condition/.test(line.text));

export function arbanisSpells(tools: ArbanisTools) {
  const { e, rng, notes } = tools;
  const byId = (id: string | null | undefined) => e.combatants.find((x) => x.id === id);
  const spellOf = (m: SpellMark) =>
    Object.values(tools.ctx.catalog.spells).find((x) => x.name === m.label);
  const hpOf = (c: C): number => tools.view(c.id).hp;
  const isUp = (c: C): boolean => !tools.outOfFight(c) && hpOf(c) > 0;
  const minute = (c: C): EffectEnd => ({ at: "start", of: c.id, count: 10, skip_current: false });
  const tell = (c: C, does: string): void => {
    notes.push(message("spell.tells", { name: c.name, does }));
    rng.note?.({ kind: "tells", by: c.id, dice: [], does });
  };
  const above = (m: SpellMark): number =>
    Math.max(0, (m.kept?.slot_level ?? 0) - (spellOf(m)?.level ?? 0));
  const hurts = (by: C | undefined, t: C, dice: string, type: string, label: string): void => {
    rng.note?.({ kind: "because", by: t.id, dice: [], why: label });
    const { parts } = rollDamage([{ dice, bonus: 0, type }], { rng });
    const instances = parts.map((p) => ({ amount: p.total, type: p.type }));
    tools.hurt(by, t, instances, label);
  };
  /** Asks `c` for one of these creatures. The enemies come first, the strongest before the others. */
  const chooses = (c: C, feature: string, from: C, near: readonly C[]): C | null => {
    const foe = (x: C) => !tools.allied(x.id, c);
    const sorted = [...near].sort((a, b) => Number(foe(b)) - Number(foe(a)) || hpOf(b) - hpOf(a));
    if (!sorted.length) return null;
    const options: Option[] = sorted.map((x) => ({ id: x.id, label: x.name }));
    const picked = tools.pick(
      decision(
        "feature_choice",
        tools.view(c.id),
        message("decision.feature", { name: c.name, feature, target: from.name }),
        foe(sorted[0] as C),
        { options, about: { moment: "attack_hits", by: c.id, target: from.id, feature } },
      ),
    );
    return sorted.find((x) => x.id === picked) ?? null;
  };

  // --- Compound Interest -------------------------------------------------------------------------

  /** Next of Kin: whoever owes the debt has dropped, so it goes to somebody else or ends. */
  const inherits = (m: SpellMark): boolean => {
    const [c, t] = [byId(m.by), byId(m.on)];
    if (!c || !t || isUp(t)) return false;
    const near = e.combatants.filter(
      (x) =>
        x !== t &&
        x !== c &&
        isUp(x) &&
        (tools.feetApart(t, x) ?? 0) <= NEXT &&
        tools.canSee(c, x),
    );
    const heir = hpOf(t) <= 0 && isUp(c) ? chooses(c, "Next of Kin", t, near) : null;
    if (!heir) {
      tools.endSpell(m.by, m.label);
      return true;
    }
    m.on = heir.id;
    tell(c, `passes the debt of ${t.name} on to ${heir.name}`);
    return true;
  };
  const pays = (m: SpellMark): void => {
    const [c, t] = [byId(m.by), byId(m.on)];
    if (!t || !isUp(t)) return;
    const stage = m.stage ?? 1;
    const damage = [{ dice: `${2 ** stage + above(m)}d6`, bonus: 0, type: "necrotic" }];
    const hit = tools.strike(c, t, { ability: "wis", dc: m.dc ?? 10, damage }, m.label);
    m.stage = stage + 1;
    if (!hit || hit.save?.success || m.stage >= PAYMENTS) tools.endSpell(m.by, m.label);
    else inherits(m);
  };

  // --- Pins and Needles --------------------------------------------------------------------------

  const isDoll = (m: SpellMark): boolean =>
    m.kind === "kept" && spellOf(m)?.mechanics?.unique === "pins_and_needles";
  const pin = (c: C, spell: SpellDef, m: SpellMark, where: string): void => {
    const t = byId(m.kept?.target);
    const how = PINS[where];
    if (!t || !how) return;
    tell(c, `pushes a pin into the ${where} of the doll of ${t.name}: ${how.does}`);
    // Before the damage: "including one made because of this pin's damage".
    const ends: EffectEnd = { at: "start", of: c.id, count: 1, skip_current: false };
    const modifier = ModifierSchema.parse(how.modifier);
    tools.addModifiers(t, c.id, spell.name, [{ modifier, ends }], true);
    hurts(c, t, `${2 + above(m)}d8`, "necrotic", spell.name);
  };
  /** Another pin on a later turn. The caller has seen to the Bonus Action. */
  const pins = (c: C, spell: SpellDef, where: string): void => {
    const m = e.marks.find((x) => x.by === c.id && x.label === spell.name && isDoll(x));
    if (m) pin(c, spell, m, where);
  };

  // --- Catchy Tune -------------------------------------------------------------------------------

  const isTune = (m: SpellMark): boolean => m.kind === "tune" && m.word === undefined;
  /** Whether a tune is stuck in its head: it hums, so it can't hide. */
  const hums = (c: C): boolean => e.marks.some((m) => m.on === c.id && isTune(m));
  const sticks = (
    c: C,
    t: C,
    m: Pick<SpellMark, "label" | "dc" | "level">,
    slot: number,
    heard: readonly string[],
  ): void => {
    const now = tools.current()?.id === t.id;
    e.marks.push({
      kind: "tune",
      label: m.label,
      by: c.id,
      on: t.id,
      ends: null,
      concentration: false,
      damage: null,
      dc: m.dc,
      ...(m.level === undefined ? {} : { level: m.level }),
      // "until the end of its next turn", which isn't the one it is taking.
      stage: now ? 1 : 0,
      kept: { slot_level: slot, round: e.round, saved: [...heard] },
    });
    if (!isUp(t)) return;
    const ends: EffectEnd = { at: "end", of: t.id, count: 1, skip_current: now };
    const modifier = ModifierSchema.parse({ no_reactions: true });
    tools.addModifiers(t, c.id, m.label, [{ modifier, ends }], false);
    tools.unhide(t, message("why.hums"));
  };
  /** The tune goes from `from` to somebody new who hears it, if its caster wants. */
  const jumps = (m: SpellMark, from: C, at?: { point: GridPoint; size: number }): void => {
    const c = byId(m.by);
    const heard = m.kept?.saved ?? [];
    if (!c || !isUp(c) || heard.length >= LISTENERS) return;
    // "Magical silence prevents transmission of the tune", also of the notes that linger somewhere.
    if (at && tools.hushedAt(from, at.point)) return;
    const feet = (x: C): number =>
      at && x.position
        ? gridDistance(at.point, at.size, x.position, tools.spaceOf(x))
        : (tools.feetApart(from, x) ?? 0);
    const near = e.combatants.filter(
      (x) =>
        x !== c && !heard.includes(x.id) && isUp(x) && feet(x) <= NEXT && tools.canHear(from, x),
    );
    const t = chooses(c, m.label, from, near);
    if (!t) return;
    tell(c, `lets the tune jump from ${from.name} to ${t.name}`);
    const damage = [{ dice: `${2 + above(m)}d6`, bonus: 0, type: "psychic" }];
    const how = { ability: "wis" as const, dc: m.dc ?? 10, half: true, damage };
    const hit = tools.strike(c, t, how, m.label);
    if (hit?.save && !hit.save.success)
      sticks(c, t, m, m.kept?.slot_level ?? 1, [...heard, t.id]);
  };
  /** Whoever hums has dropped: "the last notes linger in its space". */
  const lingers = (m: SpellMark): void => {
    const t = byId(m.on);
    if (!t || isUp(t)) return;
    m.word = "lingers";
    if (m.kept) {
      m.kept.target = t.id;
      if (t.position) m.kept.point = { x: t.position.x, y: t.position.y };
    }
    m.on = m.by;
  };

  // --- Witch's Vigil -----------------------------------------------------------------------------

  const mends = (m: SpellMark, t: C): void => {
    const stage = m.stage ?? 0;
    const [sides = 4, bonus] = [VIGIL[stage], 2 * above(m)];
    rng.note?.({ kind: "because", by: t.id, dice: [], why: m.label });
    const amount = rollDamage([{ dice: `1d${sides}`, bonus, type: "healing" }], { rng }).total;
    tools.applyTo(t, [{ type: "heal", amount }]);
    notes.push(message("spell.restores", { name: t.name, amount, spell: m.label }));
    m.stage = stage + 1;
    if (m.stage >= VIGIL.length) tools.endSpell(m.by, m.label);
  };

  // --- Roots Reclaiming --------------------------------------------------------------------------

  /** The pieces on the ground: Difficult Terrain, and in a wall a way through. */
  const collapses = (
    c: C,
    spell: SpellDef,
    rows: readonly (readonly GridPoint[])[],
    door: boolean,
  ): void => {
    for (const row of rows)
      e.zones.push(
        ZoneSchema.parse({
          id: `zone-${e.next_effect++}`,
          spell: spell.id,
          label: spell.name,
          by: c.id,
          area: { shape: "line", size: 5 * row.length, width: 5 },
          save: null,
          triggers: [],
          difficult: true,
          concentration: false,
          ends: null,
          squares: row.map(({ x, y }) => ({ x, y })),
          ...(door ? {} : { passage: true }),
        }),
      );
  };

  // --- hooks -------------------------------------------------------------------------------------

  /** Why this spell can't be cast like this, or `null`. */
  const refusal = (c: C, spell: SpellDef, targets: readonly C[]): Message | null => {
    const unique = spell.mechanics?.unique;
    for (const t of targets) {
      if (unique === "witchs_vigil" && (hpOf(t) > 0 || tools.outOfFight(t)))
        return message("refusal.not_at_zero", { name: t.name });
      if (unique === "catchy_tune" && !tools.canHear(c, t))
        return message("refusal.cant_hear", { name: t.name, caster: c.name });
    }
    return null;
  };

  /** What these spells do right after their dice. */
  const cast = (
    c: C,
    spell: SpellDef,
    aimed: readonly C[],
    r: SpellCastResult,
    options: { choice?: string; ruins?: { rows: readonly (readonly GridPoint[])[]; door: boolean } },
  ): void => {
    const { unique } = spell.mechanics ?? {};
    if (options.ruins) collapses(c, spell, options.ruins.rows, options.ruins.door);
    const [hit] = r.targets;
    const t = hit && aimed[hit.target];
    const label = spell.name;
    const slot = r.slot_level ?? spell.level;
    const what = { label, by: c.id, damage: null, dc: r.save_dc ?? tools.spellDc(c, spell) };
    const lasting = { ends: minute(c), concentration: true };
    const kept = { slot_level: slot, round: e.round };
    if (unique === "stillsong") {
      // "You and up to five willing creatures": the caster needn't be named.
      const list = (spell.mechanics?.modifiers ?? []).map((x) => ({
        modifier: ModifierSchema.parse(x),
        ends: { ...minute(c), count: 600 },
      }));
      if (!aimed.includes(c)) tools.addModifiers(c, c.id, label, list, true);
      return;
    }
    if (unique === "pins_and_needles") {
      const doll = e.marks.find((m) => m.by === c.id && m.label === label && isDoll(m));
      if (!doll) return;
      if (!t || !hit.save || hit.save.success || !isUp(t)) {
        e.marks = e.marks.filter((m) => m !== doll);
        if (t && hit.save?.success) hurts(c, t, `${1 + slot - spell.level}d8`, "necrotic", label);
        return;
      }
      doll.on = t.id;
      doll.kept = { ...kept, target: t.id };
      pin(c, spell, doll, options.choice ?? "hand");
      return;
    }
    if (!t) return;
    if (unique === "compound_interest")
      e.marks.push({ ...what, ...lasting, kind: "debt", on: t.id, stage: 1, kept });
    if (unique === "witchs_vigil")
      e.marks.push({ ...what, ...lasting, kind: "vigil", on: t.id, stage: 0, kept });
    if (unique === "catchy_tune" && hit.save && !hit.save.success)
      sticks(c, t, { ...what, level: slot }, slot, [t.id]);
  };

  const turnStarts = (c: C): void => {
    for (const m of e.marks.filter((x) => x.kind === "vigil" && x.on === c.id)) mends(m, c);
    for (const m of e.marks.filter((x) => x.kind === "tune" && x.word && x.by === c.id)) {
      e.marks = e.marks.filter((x) => x !== m);
      const from = byId(m.kept?.target);
      const point = m.kept?.point;
      if (from) jumps(m, from, point && { point, size: tools.spaceOf(from) });
    }
  };
  const turnEnds = (c: C): void => {
    for (const m of e.marks.filter((x) => x.kind === "debt" && x.on === c.id)) pays(m);
    for (const m of e.marks.filter((x) => x.on === c.id && isTune(x))) {
      if (m.stage) {
        m.stage = 0;
        continue;
      }
      e.marks = e.marks.filter((x) => x !== m);
      jumps(m, c);
    }
  };

  /** After every action: who has dropped, or gone too far away. True when a spell has ended. */
  const settle = (): boolean => {
    let any = false;
    for (const m of [...e.marks]) {
      if (!e.marks.includes(m)) continue;
      const t = byId(m.kind === "kept" ? m.kept?.target : m.on);
      if (!t) continue;
      if (m.kind === "debt") any = inherits(m) || any;
      else if (isTune(m)) lingers(m);
      else if (m.kind === "vigil" && !isUp(t)) {
        tools.endSpell(m.by, m.label);
        any = true;
      } else if (isDoll(m)) {
        const c = byId(m.by);
        const far = c ? tools.rangeApart(c, t) > THREAD : true;
        if (!far && !tools.outOfFight(t)) continue;
        tools.endSpell(m.by, m.label);
        any = true;
      }
    }
    return any;
  };

  /** Stillsong: its saves against what has to be heard succeed. */
  const unswayed = (t: C, view: Combatant, heard: boolean): Combatant => {
    const by = heard && e.marks.find((m) => m.on === t.id && m.modifier?.stilled);
    return by ? { ...view, sure_saves: by.label } : view;
  };

  return { cast, hums, pins, refusal, settle, turnEnds, turnStarts, unswayed };
}
