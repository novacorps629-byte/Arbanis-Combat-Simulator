/**
 * The third group of subclasses outside the SRD (P53, our addition), from the sheets that Allen
 * checked against the 2024 Player's Handbook: Eldritch Knight and Arcane Trickster first.
 * `subclasses.ts` calls these at the same moments as its own.
 */

import type { SpellDef } from "../models/content";
import type { EncounterCombatant, SpellMark } from "../models/encounter";
import { type AttackResult, type ModeReason, modeReason } from "../rules/combatant";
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

export function thirdSubclasses(tools: SubclassTools, kit: SubclassKit) {
  const { e, notes } = tools;
  const { knows, apart, up, ask, says, until, fails } = kit;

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
  const saveModes = (c: C, t: C): ModeReason[] => {
    const out: ModeReason[] = [];
    const add = (label: string) =>
      out.push(modeReason("disadvantage", message("reason.lasting", { name: t.name, label })));
    const open = e.marks.find((m) => m.kind === "opened" && m.by === c.id && m.on === t.id);
    if (open) {
      e.marks = e.marks.filter((m) => m !== open);
      add(ELDRITCH);
    }
    if (knows(c, "magical_ambush") && tools.conditionsOf(c).has("invisible")) add(AMBUSH);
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

  // --- features used in a turn -----------------------------------------------------------------
  const feature = (c: C, t: C, f: FeatureActionLine, more: { to?: AirPoint }): boolean => {
    switch (f.subclass) {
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

  return { feature, landed, saveModes, stolenBy, stolenFrom, steals, tripsToo };
}
