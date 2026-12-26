/**
 * The last group of subclasses outside the SRD (P53, our addition), from the sheets that Allen
 * checked against the 2024 Player's Handbook: the Great Old One Patron and the Illusionist, and what
 * the spirits of Summon Fey do. `subclasses.ts` calls these at the same moments as its own.
 */

import type { DamageType, FeatureRule, SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { ZoneSchema } from "../models/encounter";
import { type ModeReason, modeReason } from "../rules/combatant";
import type { DamagePart } from "../rules/damage";
import { message } from "../rules/messages";
import type { AttackLine, FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const CLAIRVOYANT = "Clairvoyant Combatant";
const THRALL = "Create Thrall";
const SHIELD = "Thought Shield";
const SELF = "Illusory Self";
const PHANTASM = "Phantasmal Creatures";
const STEP = "Fey Step";
/** The side of a Tricksy spirit's Cube of Darkness, in squares. */
const DARK = 2;

/** The spells that can go without Concentration for 1 minute, and the feature that lets them. */
export const UNBOUND: Readonly<Record<string, FeatureRule>> = {
  "summon-dragon": "dragon_companion",
  "summon-aberration": "create_thrall",
};

/** Psychic Spells (Great Old One): the spell with Psychic damage instead of its own type. */
export function psychicSpell(spell: SpellDef): SpellDef {
  const m = spell.mechanics;
  if (!m) return spell;
  const swap = <T extends { type: DamageType }>(x: T): T => ({ ...x, type: "psychic" });
  return {
    ...spell,
    mechanics: {
      ...m,
      damage: m.damage.map(swap),
      damage_types: m.damage_types.length ? ["psychic"] : [],
      ...(m.follow_up
        ? { follow_up: { ...m.follow_up, damage: m.follow_up.damage.map(swap) } }
        : {}),
      ...(m.upcast ? { upcast: { ...m.upcast, damage: m.upcast.damage.map(swap) } } : {}),
    },
  };
}

/** The components a spell still needs for this caster (Psychic Spells, Improved Illusions). */
export function neededComponents(
  spell: SpellDef,
  rules: readonly string[],
  warlocks: boolean,
): string {
  const school = spell.school.toLowerCase();
  const without = (which: RegExp) =>
    spell.components
      .split(/,\s*(?![^(]*\))/)
      .filter((x) => !which.test(x.trim()))
      .join(", ");
  if (warlocks && rules.includes("psychic_spells") && /^(enchantment|illusion)$/.test(school))
    return without(/^[VS]$/);
  if (rules.includes("improved_illusions") && school === "illusion") return without(/^V$/);
  return spell.components;
}

export function fifthSubclasses(tools: SubclassTools, kit: SubclassKit) {
  const { e, notes } = tools;
  const { knows, apart, up, foes, ask, says, fails, immune } = kit;

  const poolOf = (c: C, id: string) =>
    c.character === null
      ? undefined
      : tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
  const leftOf = (c: C, id: string): number => {
    const pool = poolOf(c, id);
    return pool ? pool.max - pool.spent : 0;
  };
  const spend = (c: C, id: string): void => {
    const pool = poolOf(c, id);
    if (!pool || pool.spent >= pool.max)
      tools.fail(message("refusal.none_left", { name: c.name, feature: pool?.name ?? id }));
    else tools.play(c, { type: "use", key: pool.key });
  };
  const shields = (t: C, amount: number): void => {
    if (amount <= tools.view(t.id).temp_hp) return;
    tools.applyTo(t, [{ type: "set_temp_hp", amount }]);
    notes.push(message("feature.temp_hp", { name: t.name, amount }));
  };

  // --- Great Old One Patron --------------------------------------------------------------------
  const clairvoyant = (c: C, t: C, f: FeatureActionLine): void => {
    const pact = tools.sheetOf(c)?.play.pact_magic;
    if (!tools.sees(c, t)) tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
    if (leftOf(c, "clairvoyant-combatant")) spend(c, "clairvoyant-combatant");
    else if (pact && pact.slots > pact.spent) tools.play(c, { type: "spend_pact_slot" });
    else tools.fail(message("refusal.none_left", { name: c.name, feature: f.name }));
    // Another link ends the one before.
    e.marks = e.marks.filter((m) => !(m.kind === "linked" && m.by === c.id));
    const dc = tools.sheetOf(c)?.spellcasting.find((x) => x.list === "warlock")?.save_dc ?? 10;
    if (!fails(c, t, "wis", dc, CLAIRVOYANT)) return;
    e.marks.push({
      kind: "linked",
      label: CLAIRVOYANT,
      by: c.id,
      on: t.id,
      ends: null,
      damage: null,
    });
  };
  const modes = (c: C, t: C): ModeReason[] =>
    e.marks.flatMap((m) => {
      if (m.kind !== "linked") return [];
      const why = message("reason.lasting", { name: c.name, label: CLAIRVOYANT });
      if (m.by === c.id && m.on === t.id) return [modeReason("advantage", why)];
      return m.by === t.id && m.on === c.id ? [modeReason("disadvantage", why)] : [];
    });
  /** Create Thrall: once per turn the spirit's hit on its caster's Hex target deals more. */
  const on_hit = (c: C, t: C, line: AttackLine | undefined): DamagePart[] => {
    if (!line || c.summon?.source !== "summon-aberration") return [];
    if (c.features_used.includes(THRALL)) return [];
    const by = e.combatants.find((x) => x.id === c.summon?.by);
    const hex = e.marks.find(
      (m) => m.kind === "quarry" && m.label === "Hex" && m.by === by?.id && m.on === t.id,
    );
    if (!by || !hex?.damage || !knows(by, "create_thrall")) return [];
    c.features_used.push(THRALL);
    return [{ dice: hex.damage.dice, bonus: 0, type: hex.damage.type }];
  };
  /** Thought Shield: whoever deals Psychic damage takes as much. */
  const reflects = (c: C, by: C, psychic: number): void => {
    // What comes back doesn't go on from one Thought Shield to another.
    if (psychic <= 0 || by === c || returning || !knows(c, "thought_shield")) return;
    echoes.push({ from: c, to: by, amount: psychic });
  };
  let echoes: { from: C; to: C; amount: number }[] = [];
  let returning = false;
  const settle = (): void => {
    const all = echoes;
    echoes = [];
    returning = true;
    for (const { from, to, amount } of all) {
      if (tools.outOfFight(to)) continue;
      says(from, SHIELD, to);
      tools.hurt(from, to, [{ amount, type: "psychic" }], SHIELD);
    }
    returning = false;
  };

  // --- Illusionist -----------------------------------------------------------------------------
  /** Illusory Self, as an attack roll of `by` hits: true when it misses instead. */
  const duped = (by: C, t: C): boolean => {
    if (e.round === 0 || !knows(t, "illusory_self") || !tools.hasReaction(t)) return false;
    const slot = leftOf(t, "illusory-self")
      ? null
      : tools.sheetOf(t)?.play.spell_slots.find((x) => x.level >= 2 && x.spent < x.total);
    if (slot === undefined) return false;
    const { hp, max_hp } = tools.view(t.id);
    if (!ask(t, SELF, by, !slot || hp <= max_hp / 3)) return false;
    t.used.reaction = true;
    if (slot) tools.play(t, { type: "spend_slot", level: slot.level });
    else spend(t, "illusory-self");
    says(t, SELF, by);
    return true;
  };

  /** Creatures that a spell of `c` has just called. `free`: the feature that cast it. */
  const called = (c: C, spell: SpellDef, them: readonly C[], unbound: boolean, free?: string) => {
    for (const x of them) {
      if (free && /:phantasmal-(beast|fey)$/.test(free)) {
        const half = Math.max(1, Math.floor(tools.view(x.id).max_hp / 2));
        x.max_hp = half;
        x.hp = half;
        says(c, PHANTASM);
      }
      if (unbound && spell.id === "summon-aberration") {
        const level = tools.sheetOf(c)?.classes.find((y) => y.class_id === "warlock")?.level ?? 0;
        shields(x, level + tools.view(c.id).modifiers.cha);
      }
    }
  };

  // --- the Fey Spirit's mood, after its Fey Step -----------------------------------------------
  const steps = (c: C, mood: string): void => {
    if (!up(c) || !c.position) return;
    const by = e.combatants.find((x) => x.id === c.summon?.by);
    if (mood === "fuming") {
      e.marks = e.marks.filter((m) => !(m.kind === "stepped" && m.on === c.id));
      e.marks.push({
        kind: "stepped",
        label: STEP,
        by: c.id,
        on: c.id,
        ends: kit.thisTurn(c),
        damage: null,
        word: "any",
      });
    } else if (mood === "mirthful") {
      const near = foes(c)
        .filter((x) => apart(c, x) <= 10 && tools.sees(c, x) && !immune(c, x, "charmed"))
        .filter((x) => !tools.conditionsOf(x).has("charmed"))
        .sort((a, b) => tools.view(b.id).hp - tools.view(a.id).hp);
      const picked = near.length ? ask(c, STEP, null, true, kit.listed(near)) : null;
      const t = near.find(({ id }) => id === picked);
      const dc = Number(c.summon?.vars.spell_dc ?? 10);
      if (!t || !fails(c, t, "wis", dc, STEP, ["charmed"])) return;
      tools.applyTo(t, [{ type: "add_condition", condition: "charmed" }]);
      if (!tools.conditionsOf(t).has("charmed")) return;
      const ends = { at: "start" as const, of: c.id, count: 10, skip_current: false };
      for (const source of [c, ...(by && up(by) ? [by] : [])])
        tools.addEffects(t, ["charmed"], {
          source: source.id,
          label: STEP,
          concentration: false,
          ends,
          ends_on: ["damage"],
        });
    } else {
      const spot = darkens(c);
      if (!spot) return;
      e.zones = e.zones.filter((z) => !(z.by === c.id && z.label === STEP));
      e.zones.push(
        ZoneSchema.parse({
          id: `zone-${e.next_effect++}`,
          spell: "darkness",
          label: STEP,
          by: c.id,
          point: spot,
          area: { shape: "cube", size: 5 * DARK },
          save: null,
          triggers: [],
          obscures: "darkness",
          concentration: false,
          ends: kit.until(c, "end"),
        }),
      );
      says(c, STEP);
    }
  };
  /** Where the Darkness catches the most enemies and no friend, within 5 feet. `null`: nowhere. */
  const darkens = (c: C): { x: number; y: number } | null => {
    if (!c.position) return null;
    const { x: left, y: top } = c.position;
    const size = tools.spaceOf(c);
    const inside = (t: C, x: number, y: number): boolean => {
      if (!t.position) return false;
      const wide = tools.spaceOf(t);
      const over = (a: number, b: number) => a < b + DARK && a + wide > b;
      return over(t.position.x, x) && over(t.position.y, y);
    };
    let best: { x: number; y: number; caught: number } | null = null;
    for (let y = top - DARK - 1; y <= top + size + 1; y++)
      for (let x = left - DARK - 1; x <= left + size + 1; x++) {
        if (x < 0 || y < 0) continue;
        const all = e.combatants.filter((t) => up(t) && inside(t, x, y));
        if (all.some((t) => tools.allied(t.id, c))) continue;
        if (all.length > (best?.caught ?? 0)) best = { x, y, caught: all.length };
      }
    return best && { x: best.x, y: best.y };
  };

  const feature = (c: C, t: C, f: FeatureActionLine): boolean => {
    if (f.subclass !== "clairvoyant_combatant") return false;
    clairvoyant(c, t, f);
    return true;
  };

  return { called, duped, feature, modes, on_hit, reflects, settle, steps };
}
