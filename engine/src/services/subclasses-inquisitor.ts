/**
 * The Inquisitor, a Wizard subclass of Allen's own (our addition), from his approved text of 29
 * December 2026: Arcane Restraint, Nonlethal Spellcasting, Investigative Counterspell, Arcane
 * Interference and Inescapable Binding. `subclasses.ts` passes these on to `encounter.ts`.
 *
 * "A Wizard spell you cast" is a spell on the Wizard list, wherever this caster has it from.
 */

import { type FeatureRule, ModifierSchema, type SpellDef } from "../models/content";
import type { EncounterCombatant, SpellMark } from "../models/encounter";
import type { Message } from "../models/messages";
import { type Combatant, type ModeReason, modeReason } from "../rules/combatant";
import { message } from "../rules/messages";
import { isArcane } from "./arcane";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const RESTRAINT = "Arcane Restraint";
const NONLETHAL = "Nonlethal Spellcasting";
const COUNTER = "Investigative Counterspell";
const INTERFERENCE = "Arcane Interference";
/** Someone has had an Arcane Interference from it this turn. */
const INTERFERED = "arcane-interference";
/** The three of them, by the ids in the question. */
const KINDS = [
  ["broken", "Broken Focus"],
  ["weakened", "Weakened Casting"],
  ["unstable", "Unstable Casting"],
] as const;

export interface InquisitorTools {
  /** The spell with this name, or a brew. */
  spellNamed(name: string): SpellDef | undefined;
  /** The conditions that `t` can't have from magic of `c`. */
  magicProof(c: C, t: C): readonly string[];
}

export function inquisitorSubclass(tools: SubclassTools & InquisitorTools, kit: SubclassKit) {
  const { e } = tools;
  const { knows, up, ask, says, until } = kit;

  const find = (id: string | null | undefined): C | undefined =>
    e.combatants.find((x) => x.id === id);
  const isWizards = (spell: SpellDef | undefined): spell is SpellDef =>
    !!spell?.lists.includes("wizard");
  /** Whoever cast this spell, when it is a Wizard spell and they have the feature. */
  const casterOf = (
    by: string | null | undefined,
    spell: SpellDef | undefined,
    rule: FeatureRule,
  ): C | undefined => {
    const c = find(by);
    return e.round > 0 && c && isWizards(spell) && up(c) && knows(c, rule) ? c : undefined;
  };
  const poolOf = (c: C, use: string) => {
    const found = tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${use}`));
    return found && found.spent < found.max ? found : undefined;
  };
  /** It can hardly do anything already, for as long as that lasts. */
  const isHeld = (t: C): boolean =>
    ["restrained", "incapacitated"].some((x) => tools.conditionsOf(t).has(x));

  // --- a creature fails a save against a spell --------------------------------------------------
  /** "Only once on each creature per casting of a spell": what it has used on `t` already. */
  const usedOn = (c: C, t: C): SpellMark | undefined =>
    e.marks.find((m) => m.kind === "bound_once" && m.by === c.id && m.on === t.id);
  const usesOn = (c: C, t: C, spell: SpellDef): void => {
    const known = usedOn(c, t);
    if (known) known.spells = [...(known.spells ?? []), spell.name];
    else
      e.marks.push({
        kind: "bound_once",
        label: RESTRAINT,
        by: c.id,
        on: t.id,
        ends: null,
        damage: null,
        spells: [spell.name],
      });
  };
  /**
   * `c` casts `spell` anew, at `targets`. A spell of which an earlier casting can still be going on (no
   * Concentration, such as Blindness/Deafness) starts afresh only for them.
   */
  const castsAnew = (c: C, spell: SpellDef, targets: readonly C[]): void => {
    const lasts =
      !spell.concentration && spell.duration !== "Instantaneous" && !spell.mechanics?.zone;
    for (const m of e.marks) {
      if (m.kind !== "bound_once" || m.by !== c.id) continue;
      if (!lasts || targets.some(({ id }) => id === m.on))
        m.spells = m.spells?.filter((name) => name !== spell.name);
    }
    e.marks = e.marks.filter((m) => m.kind !== "bound_once" || m.spells?.length);
  };
  const restrains = (c: C, failed: readonly C[], spell: SpellDef): void => {
    const free = failed.filter(
      (t) =>
        !tools.magicProof(c, t).includes("restrained") &&
        !usedOn(c, t)?.spells?.includes(spell.name),
    );
    // "Each creature takes a use of its own": those who aren't held yet come first, and are `aims`.
    let left = [...free.filter((t) => !isHeld(t)), ...free.filter(isHeld)];
    while (left.length) {
      const pool = poolOf(c, "arcane-restraint");
      if (!pool) return;
      const aims = left.filter((t) => !isHeld(t)).map(({ id }) => id);
      const only = left.length === 1 ? (left[0] as C) : null;
      const picked = ask(c, RESTRAINT, only, !!aims.length, kit.listed(left), "attack_hits", {
        aims,
      });
      const t = left.find(({ id }) => id === picked);
      if (!t) return;
      left = left.filter((x) => x !== t);
      tools.play(c, { type: "use", key: pool.key });
      usesOn(c, t, spell);
      says(c, RESTRAINT, t);
      tools.applyTo(t, [{ type: "add_condition", condition: "restrained" }]);
      const how = { source: c.id, label: RESTRAINT, concentration: false };
      tools.addEffects(t, ["restrained"], { ...how, ends: until(c, "start") });
    }
  };

  const isInterference = (m: SpellMark): boolean =>
    m.kind === "unstable" || m.kind === "weakened" || m.label === "Broken Focus";
  const interferes = (c: C, failed: readonly C[], spell: SpellDef): void => {
    if (!knows(c, "arcane_interference") || c.features_used.includes(INTERFERED)) return;
    const options = KINDS.flatMap(([id, label]) =>
      failed.map((t) => ({ id: `${id}:${t.id}`, label: `${label}: ${t.name}` })),
    );
    const only = failed.length === 1 ? (failed[0] as C) : null;
    // Broken Focus does nothing more to whoever attacks with Disadvantage already: `aims` are the
    // others. Whoever fails a save against Counterspell has just cast a spell.
    const aims = failed
      .filter((t) =>
        tools.view(t.id).condition_rolls.attack_rolls.every((x) => x.mode !== "disadvantage"),
      )
      .map(({ id }) => id);
    const known = { aims, spell: spell.id };
    const picked = ask(c, INTERFERENCE, only, true, options, "attack_hits", known);
    for (const [kind, label] of KINDS) {
      const t = failed.find(({ id }) => `${kind}:${id}` === picked);
      if (!t) continue;
      c.features_used.push(INTERFERED);
      says(c, label, t);
      // "Only one at a time": a new one takes the place of an old one, whoever made that.
      e.marks = e.marks.filter((m) => !(m.on === t.id && isInterference(m)));
      const ends = until(c, "end");
      if (kind === "broken") {
        const how = { rolls: ["attack"], mode: "disadvantage", once: true };
        tools.addModifiers(t, c.id, label, [{ modifier: ModifierSchema.parse(how), ends }], false);
      } else {
        const spells = kind === "weakened" ? { spells: [] } : {};
        e.marks.push({ kind, label, by: c.id, on: t.id, ends, damage: null, ...spells });
      }
    }
  };

  /** These creatures have failed a save against `spell`, which `by` has cast. */
  const caught = (
    by: string | null | undefined,
    spell: SpellDef | undefined,
    failed: readonly C[],
  ): void => {
    const c = casterOf(by, spell, "containment_specialist");
    if (!c || !spell) return;
    const still = (): C[] =>
      [...new Set(failed)].filter((t) => t !== c && up(t) && !t.away && !tools.allied(t.id, c));
    if (still().length) restrains(c, still(), spell);
    if (still().length) interferes(c, still(), spell);
  };

  // --- what an Arcane Interference does ----------------------------------------------------------
  const lasting = (c: C, label: string): Message =>
    message("reason.lasting", { name: c.name, label });
  /** Unstable Casting: on the spell attack rolls of `c`. */
  const unstable = (c: C, spell: SpellDef, action?: string): ModeReason[] =>
    e.marks.some((m) => m.kind === "unstable" && m.on === c.id) &&
    isArcane(tools, c, { spell, action })
      ? [modeReason("disadvantage", lasting(c, "Unstable Casting"))]
      : [];
  /** `c` begins to cast a spell: Weakened Casting is for those it casts "while the effect lasts". */
  const begins = (c: C, spell: SpellDef, targets: readonly C[], action?: string): void => {
    castsAnew(c, spell, targets);
    for (const m of e.marks)
      if (m.kind === "weakened" && m.on === c.id && isArcane(tools, c, { spell, action }))
        m.spells = [...new Set([...(m.spells ?? []), spell.name])];
  };
  /** Weakened Casting: `view` saves against a spell of `by`'s with this name. */
  const eases = (by: string | null | undefined, label: string, view: Combatant): Combatant => {
    const found = e.marks.some(
      (m) => m.kind === "weakened" && m.on === by && m.spells?.includes(label),
    );
    if (!found) return view;
    const mode = {
      label: "Weakened Casting",
      mode: "advantage" as const,
      rolls: ["save" as const],
    };
    const modes = [...(view.roll_modes ?? []), { ...mode, abilities: [], against: false }];
    return { ...view, roll_modes: modes };
  };

  // --- the rest ---------------------------------------------------------------------------------
  /**
   * Nonlethal Spellcasting: whether `t`, whom the damage of `spell` brings to 0 Hit Points, lives.
   * What Disintegrate turns to dust is beyond that. A spirit or a familiar just disappears.
   */
  const spares = (by: string, spell: SpellDef, t: C): boolean => {
    const c = casterOf(by, spell, "containment_specialist");
    if (!c || c === t || t.summon || spell.mechanics?.dusts) return false;
    if (!ask(c, NONLETHAL, t, true)) return false;
    says(c, NONLETHAL, t);
    return true;
  };

  /** A creature has saved against the Counterspell of `c`: whether its slot isn't expended. */
  const keepsSlot = (c: C): boolean => {
    if (!knows(c, "investigative_counterspell")) return false;
    const pool = poolOf(c, INVESTIGATES);
    if (!pool || !ask(c, COUNTER, null, true)) return false;
    tools.play(c, { type: "use", key: pool.key });
    says(c, COUNTER);
    return true;
  };
  /** The Counterspell of `c` has stopped a spell of `t`'s. */
  const learns = (c: C, t: C, spell: SpellDef, action?: string): void => {
    if (knows(c, "investigative_counterspell") && isArcane(tools, t, { spell, action }))
      tools.notes.push(message("subclass.signature", { name: c.name, target: t.name }));
  };

  /** Inescapable Binding: whether it can't teleport or leave the plane. */
  const bound = (t: C): boolean =>
    e.effects.some((x) => {
      if (x.target !== t.id || x.condition !== "restrained") return false;
      const by = find(x.source);
      if (!by || by === t || !knows(by, "inescapable_binding")) return false;
      return x.label === RESTRAINT || isWizards(tools.spellNamed(x.label));
    });

  return { begins, bound, caught, eases, keepsSlot, learns, spares, unstable };
}

const INVESTIGATES = "investigative-counterspell";
