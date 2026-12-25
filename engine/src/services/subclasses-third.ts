/**
 * The third group of subclasses outside the SRD (P53, our addition), from the sheets that Allen
 * checked against the 2024 Player's Handbook: Eldritch Knight, Arcane Trickster, Light Domain and
 * College of Glamour.
 * `subclasses.ts` calls these at the same moments as its own.
 */

import type { DamageType, SpellDef } from "../models/content";
import type { EncounterCombatant, SpellMark } from "../models/encounter";
import { type AttackResult, type ModeReason, modeReason } from "../rules/combatant";
import { rollDamage } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { AttackLine, FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const ELDRITCH = "Eldritch Strike";
const AMBUSH = "Magical Ambush";
const THIEF = "Spell Thief";
const TRICKSTER = "Versatile Trickster";
const CORONA = "Corona of Light";
const BEGUILING = "Beguiling Magic";
const MAJESTY = "Mantle of Majesty";
const UNBREAKABLE = "Unbreakable Majesty";

export function thirdSubclasses(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, apart, up, foes, friends, listed, ask, says, until, fails } = kit;

  const poolOf = (c: C, id: string) =>
    tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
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
  const active = (c: C, toggle: string): boolean =>
    c.character !== null &&
    (tools.sheetOf(c)?.toggles.some((x) => x.active && x.key.endsWith(`:${toggle}`)) ?? false);
  const rollOf = (dice: string, bonus: number): number =>
    rollDamage([{ dice, bonus, type: "healing" as DamageType }], { rng }).total;
  /** Temporary Hit Points, if they are more than it has. */
  const shields = (t: C, amount: number): void => {
    if (amount <= tools.view(t.id).temp_hp) return;
    tools.applyTo(t, [{ type: "set_temp_hp", amount }]);
    notes.push(message("feature.temp_hp", { name: t.name, amount }));
  };
  const mark = (kind: SpellMark["kind"], label: string, by: C, on: C, more: Partial<SpellMark>) =>
    e.marks.push({ kind, label, by: by.id, on: on.id, ends: null, damage: null, ...more });

  // --- Eldritch Knight -------------------------------------------------------------------------
  /** Eldritch Strike: a weapon hit spoils the target's next save against the knight's spells. */
  const landed = (c: C, t: C, line: AttackLine | undefined, hit: AttackResult): void => {
    if (!hit.hit || !line?.weapon || !up(t) || !knows(c, "eldritch_strike")) return;
    e.marks = e.marks.filter((m) => !(m.kind === "opened" && m.by === c.id && m.on === t.id));
    mark("opened", ELDRITCH, c, t, { ends: until(c, "end") });
  };

  /** Disadvantage on the save of `t` against a spell of `c`. */
  const saveModes = (c: C, t: C, spell: SpellDef): ModeReason[] => {
    const out: ModeReason[] = [];
    const add = (label: string) =>
      out.push(modeReason("disadvantage", message("reason.lasting", { name: t.name, label })));
    const open = e.marks.find((m) => m.kind === "opened" && m.by === c.id && m.on === t.id);
    if (open) {
      e.marks = e.marks.filter((m) => m !== open);
      add(ELDRITCH);
    }
    if (knows(c, "magical_ambush") && tools.conditionsOf(c).has("invisible")) add(AMBUSH);
    const burns = spell.mechanics?.damage.some((x) => x.type === "fire" || x.type === "radiant");
    if (burns && inCorona(c, t)) add(CORONA);
    return out;
  };

  // --- Arcane Trickster ------------------------------------------------------------------------
  /** Versatile Trickster: a Trip also goes for whoever the Mage Hand hovers beside. */
  const tripsToo = (c: C, first: C, dc: number): void => {
    if (!knows(c, "versatile_trickster")) return;
    const hand = e.marks.find((m) => m.kind === "handed" && m.by === c.id && m.on !== first.id);
    const t = hand && e.combatants.find((x) => x.id === hand.on);
    if (!t || !up(t) || ["huge", "gargantuan"].includes(tools.sizeOf(t))) return;
    if (tools.conditionsOf(t).has("prone") || !ask(c, TRICKSTER, t, true)) return;
    if (fails(c, t, "dex", dc, TRICKSTER, ["prone"]))
      tools.applyTo(t, [{ type: "add_condition", condition: "prone" }]);
  };

  const stolenBy = (c: C, spell: string): boolean =>
    e.marks.some((m) => m.kind === "stolen" && m.by === c.id && m.word === spell);
  const stolenFrom = (c: C, spell: string): boolean =>
    e.marks.some((m) => m.kind === "stolen" && m.on === c.id && m.word === spell);
  /** Spell Thief: those of `ids` that the spell still does something to. */
  const steals = (c: C, spell: SpellDef, ids: readonly string[]): string[] =>
    ids.filter((id) => {
      const t = e.combatants.find((x) => x.id === id);
      if (!t || t === c || e.round === 0 || !up(t) || !knows(t, "spell_thief")) return true;
      if (!leftOf(t, "spell-thief") || !tools.hasReaction(t)) return true;
      if (!ask(t, THIEF, c, !tools.allied(c.id, t))) return true;
      t.used.reaction = true;
      spend(t, "spell-thief");
      says(t, THIEF, c);
      const dc = tools.sheetOf(t)?.spellcasting.find((x) => x.list === "wizard")?.save_dc ?? 10;
      const ability = tools.view(c.id).spellcasting[0]?.ability ?? "int";
      if (!fails(t, c, ability, dc, THIEF)) return true;
      const slots = tools.sheetOf(t)?.play.spell_slots ?? [];
      if (spell.level > 0 && slots.some((x) => x.level >= spell.level)) {
        mark("stolen", THIEF, t, c, { word: spell.id });
        notes.push(message("subclass.steals", { name: t.name, spell: spell.name, from: c.name }));
      }
      return false;
    });

  // --- Light Domain ----------------------------------------------------------------------------
  /** An enemy in the Bright Light of its Corona of Light. */
  const inCorona = (c: C, t: C): boolean =>
    active(c, "corona-of-light") && !tools.allied(t.id, c) && apart(c, t) <= 60;
  /** The same for the save of Radiance of the Dawn. */
  const dazzles = (c: C, t: C, f: FeatureActionLine): ModeReason[] =>
    f.subclass === "radiance_of_the_dawn" && inCorona(c, t)
      ? [modeReason("disadvantage", message("reason.lasting", { name: t.name, label: CORONA }))]
      : [];
  /** Improved Warding Flare: Temporary Hit Points for whoever the attack was at. */
  const flares = (c: C, key: string, at: string | undefined): void => {
    const t = e.combatants.find((x) => x.id === at);
    if (!t || !key.endsWith(":warding-flare") || !knows(c, "improved_warding_flare")) return;
    if (!up(t)) return;
    shields(t, rollOf("2d6", tools.view(c.id).modifiers.wis));
  };

  // --- College of Glamour ----------------------------------------------------------------------
  const dcOf = (c: C): number =>
    tools.sheetOf(c)?.spellcasting.find((x) => x.list === "bard")?.save_dc ?? 10;
  /** Beguiling Magic, right after an Enchantment or Illusion spell cast with a slot. */
  const enchants = (c: C, spell: SpellDef): void => {
    if (e.round === 0 || !knows(c, "beguiling_magic")) return;
    if (!/^(enchantment|illusion)$/i.test(spell.school)) return;
    const again = !leftOf(c, "beguiling-magic");
    if (again && !leftOf(c, "bardic-inspiration")) return;
    const can = (t: C, id: string) => !kit.immune(c, t, id) && !tools.conditionsOf(t).has(id);
    const near = foes(c)
      .filter((t) => apart(c, t) <= 60 && tools.sees(c, t))
      .filter((t) => can(t, "frightened") || can(t, "charmed"))
      .sort((a, b) => tools.view(b.id).hp - tools.view(a.id).hp);
    if (!near.length) return;
    const picked = ask(c, BEGUILING, null, !again || leftOf(c, "bardic-inspiration") > 1, listed(near));
    const t = near.find(({ id }) => id === picked);
    if (!t) return;
    const ways = ["frightened", "charmed"]
      .filter((id) => can(t, id))
      .map((id) => ({ id, label: `${id[0]?.toUpperCase()}${id.slice(1)}` }));
    const condition = ask(c, `${BEGUILING}: condition`, t, true, ways) ?? (ways[0]?.id as string);
    spend(c, again ? "bardic-inspiration" : "beguiling-magic");
    says(c, BEGUILING, t);
    if (!fails(c, t, "wis", dcOf(c), BEGUILING, [condition])) return;
    tools.applyTo(t, [{ type: "add_condition", condition }]);
    if (!tools.conditionsOf(t).has(condition)) return;
    tools.addEffects(t, [condition], {
      source: c.id,
      label: BEGUILING,
      concentration: false,
      ends: { at: "start", of: c.id, count: 10, skip_current: false },
      repeat_save: { ability: "wis", dc: dcOf(c) },
    });
  };
  /** Mantle of Majesty: the first Command of a minute of them starts it, with Concentration. */
  const majesty = (c: C): void => {
    if (active(c, "mantle-of-majesty")) return;
    spend(c, "mantle-of-majesty");
    const key = tools.sheetOf(c)?.toggles.find((x) => x.key.endsWith(":mantle-of-majesty"))?.key;
    if (!key) return;
    tools.play(c, { type: "set_concentration", spell: MAJESTY });
    tools.play(c, { type: "activate", key });
    says(c, MAJESTY);
  };
  /** Whoever it has Charmed can't resist those Commands. */
  const obeys = (c: C, t: C, spell: SpellDef): boolean =>
    spell.id === "command" &&
    c.character !== null &&
    active(c, "mantle-of-majesty") &&
    e.effects.some((x) => x.target === t.id && x.source === c.id && x.condition === "charmed");
  /** Unbreakable Majesty: each creature's first hit of a turn misses, unless it saves. */
  const majestic = (c: C, t: C): boolean => {
    const told = `majesty:${t.id}`;
    if (!active(t, "unbreakable-majesty") || c.features_used.includes(told)) return false;
    c.features_used.push(told);
    return fails(t, c, "cha", dcOf(t), UNBREAKABLE);
  };
  const settle = (): void => {
    for (const c of e.combatants) {
      if (c.character === null) continue;
      const sheet = tools.sheetOf(c);
      const on = sheet?.toggles.find((x) => x.active && x.key.endsWith(":mantle-of-majesty"));
      const holds = sheet?.play.concentration === MAJESTY;
      if (on && !holds) tools.play(c, { type: "deactivate", key: on.key });
      if (!on && holds) tools.play(c, { type: "set_concentration", spell: null });
    }
  };

  // --- features used in a turn -----------------------------------------------------------------
  const feature = (
    c: C,
    t: C,
    f: FeatureActionLine,
    more: { to?: AirPoint; targets: readonly C[] },
  ): boolean => {
    switch (f.subclass) {
      case "radiance_of_the_dawn":
        // "any magical Darkness … is dispelled" in the Emanation.
        for (const z of e.zones.filter((x) => x.spell === "darkness" && x.point)) {
          const { x, y } = z.point as { x: number; y: number };
          const at = { x: Math.floor(x), y: Math.floor(y) };
          if (apart(c, { ...c, position: at }) > 30) continue;
          e.zones = e.zones.filter((y) => y !== z);
          notes.push(message("subclass.dispels", { feature: f.name, spell: z.label }));
        }
        return true;
      case "mantle_of_inspiration": {
        const most = Math.max(1, tools.view(c.id).modifiers.cha);
        const near = friends(c).filter((x) => apart(c, x) <= 60);
        const who = more.targets.length ? more.targets : near.slice(0, most);
        if (!who.length || who.length > most || who.some((x) => !near.includes(x)))
          tools.fail(message("refusal.too_many_targets", { feature: f.name, most }));
        const level = tools.sheetOf(c)?.classes.find((x) => x.class_id === "bard")?.level ?? 0;
        const die = level >= 15 ? 12 : level >= 10 ? 10 : level >= 5 ? 8 : 6;
        const rolled = rng.int(1, die);
        rng.note?.({ kind: "bonus_die", by: c.id, dice: [rolled], total: rolled, why: f.name });
        for (const x of who) {
          shields(x, 2 * rolled);
          if (!tools.hasReaction(x) || tools.walks(x) < 5) continue;
          const { hp, max_hp } = tools.view(x.id);
          const beset = foes(x).some((y) => apart(x, y) <= 5);
          if (!ask(x, f.name, null, beset && hp < max_hp / 2)) continue;
          x.used.reaction = true;
          x.free_move = "mantle";
        }
        return true;
      }
      case "arcane_charge": {
        if (!c.surged)
          tools.fail(message("refusal.as_action_surges", { name: c.name, feature: f.name }));
        const at = more.to && { ...more.to, x: Math.floor(more.to.x), y: Math.floor(more.to.y) };
        tools.checkTeleport(c, f.name, 30, at);
        tools.teleport(c, at as AirPoint);
        return true;
      }
      case "mage_hand_legerdemain":
        if (apart(c, t) > 30)
          tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        e.marks = e.marks.filter((m) => !(m.kind === "handed" && m.by === c.id));
        mark("handed", "Mage Hand", c, t, {
          ends: { at: "start", of: c.id, count: 10, skip_current: false },
        });
        return true;
    }
    return false;
  };

  return {
    dazzles,
    enchants,
    feature,
    flares,
    landed,
    majestic,
    majesty,
    obeys,
    saveModes,
    settle,
    stolenBy,
    stolenFrom,
    steals,
    tripsToo,
  };
}
