/**
 * The fourth group of subclasses outside the SRD (P53, our addition), from the sheets that Allen
 * checked against the 2024 Player's Handbook: the Celestial Patron and the Diviner.
 * `subclasses.ts` calls these at the same moments as its own.
 */

import type { DamageType, SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { rollDamage } from "../rules/damage";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { computePlaySheet } from "./play";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;
type Sheet = ReturnType<typeof computePlaySheet>;

const SEARING = "Searing Vengeance";
const RESILIENCE = "Celestial Resilience";
export const RADIANT_SOUL = "Radiant Soul";

/**
 * The Temporary Hit Points of Celestial Resilience, for the Warlock and for each of up to five
 * others. `null` without the feature.
 */
export function celestialResilience(
  sheet: Pick<Sheet, "rules" | "classes" | "modifiers">,
): { own: number; others: number } | null {
  if (!sheet.rules.includes("celestial_resilience")) return null;
  const level = sheet.classes.find((x) => x.class_id === "warlock")?.level ?? 0;
  const { cha } = sheet.modifiers;
  return { own: Math.max(0, level + cha), others: Math.max(0, Math.floor(level / 2) + cha) };
}

export function fourthSubclasses(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, apart, up, foes, friends, ask, says, thisTurn } = kit;

  const poolOf = (c: C, id: string) =>
    tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
  const leftOf = (c: C, id: string): number => {
    const pool = poolOf(c, id);
    return pool ? pool.max - pool.spent : 0;
  };
  const spend = (c: C, id: string, amount = 1): void => {
    const pool = poolOf(c, id);
    if (!pool || pool.max - pool.spent < amount)
      tools.fail(message("refusal.none_left", { name: c.name, feature: pool?.name ?? id }));
    else tools.play(c, { type: "use", key: pool.key, amount });
  };
  /** Temporary Hit Points, if they are more than it has. */
  const shields = (t: C, amount: number): void => {
    if (amount <= tools.view(t.id).temp_hp) return;
    tools.applyTo(t, [{ type: "set_temp_hp", amount }]);
    notes.push(message("feature.temp_hp", { name: t.name, amount }));
  };

  // --- Celestial Patron ------------------------------------------------------------------------
  /** Celestial Resilience, after Magical Cunning. After a rest, whoever plays the rest sees to it. */
  const cunning = (c: C): void => {
    const sheet = tools.sheetOf(c);
    const amounts = sheet && celestialResilience(sheet);
    if (!amounts) return;
    says(c, RESILIENCE);
    shields(c, amounts.own);
    for (const x of friends(c).slice(0, 5)) shields(x, amounts.others);
  };
  /** What Radiant Soul adds to a spell cast now: once per turn. */
  const radiance = (c: C): number =>
    knows(c, "radiant_soul") && !c.features_used.includes(RADIANT_SOUL)
      ? Math.max(0, tools.view(c.id).modifiers.cha)
      : 0;
  /** It was added, to the damage of this creature. */
  const radiated = (c: C, id: string | null): void => {
    c.features_used.push(RADIANT_SOUL);
    says(c, RADIANT_SOUL, e.combatants.find((x) => x.id === id) ?? null);
  };
  /** Searing Vengeance, as someone is about to make a Death Saving Throw. True if it needn't. */
  const sears = (t: C): boolean => {
    const by = e.combatants.find(
      (x) =>
        knows(x, "searing_vengeance") &&
        leftOf(x, "searing-vengeance") > 0 &&
        (x === t || (up(x) && tools.allied(t.id, x) && apart(x, t) <= 60)) &&
        ask(x, SEARING, t, true) !== null,
    );
    if (!by) return false;
    spend(by, "searing-vengeance");
    says(by, SEARING, t);
    const amount = Math.floor(tools.view(t.id).max_hp / 2);
    tools.mends(t, amount);
    notes.push(message("feature.heals", { name: t.name, amount }));
    if (tools.conditionsOf(t).has("prone"))
      tools.applyTo(t, [{ type: "remove_condition", condition: "prone" }]);
    const near = foes(by).filter((x) => apart(t, x) <= 30);
    if (!near.length) return true;
    const bonus = tools.view(by.id).modifiers.cha;
    rng.note?.({ kind: "because", by: by.id, dice: [], why: SEARING });
    const parts = rollDamage([{ dice: "2d8", bonus, type: "radiant" }], { rng }).parts.map((p) => ({
      amount: p.total,
      type: p.type,
    }));
    for (const x of near) {
      tools.hurt(by, x, parts, SEARING);
      if (!up(x) || kit.immune(by, x, "blinded") || tools.conditionsOf(x).has("blinded")) continue;
      tools.applyTo(x, [{ type: "add_condition", condition: "blinded" }]);
      const how = { source: by.id, label: SEARING, concentration: false, ends: thisTurn(by) };
      if (tools.conditionsOf(x).has("blinded")) tools.addEffects(x, ["blinded"], how);
    }
    return true;
  };

  // --- Diviner ---------------------------------------------------------------------------------
  /** Expert Divination: a Divination spell from a slot gives back a lower one. */
  const divines = (c: C, spell: SpellDef, level: number): void => {
    if (spell.level < 2 || !/^divination$/i.test(spell.school)) return;
    if (!knows(c, "expert_divination")) return;
    const spent = (tools.sheetOf(c)?.play.spell_slots ?? [])
      .filter((x) => x.spent > 0 && x.level < level && x.level <= 5)
      .sort((a, b) => b.level - a.level)[0];
    if (!spent) return;
    tools.play(c, { type: "restore_slot", level: spent.level });
    notes.push(message("subclass.regains_slot", { name: c.name, level: spent.level }));
  };

  // --- features used in a turn -----------------------------------------------------------------
  const feature = (c: C, t: C, f: FeatureActionLine, amount: number | undefined): boolean => {
    switch (f.subclass) {
      case "healing_light": {
        const dice = amount ?? 1;
        const most = Math.max(1, tools.view(c.id).modifiers.cha);
        if (dice > most) tools.fail(message("refusal.too_many_dice", { feature: f.name, most }));
        if (t !== c && !tools.sees(c, t))
          tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        spend(c, "healing-light", dice);
        const part = [{ dice: `${dice}d6`, bonus: 0, type: "healing" as DamageType }];
        const { total } = rollDamage(part, { rng });
        tools.mends(t, total);
        notes.push(message("feature.heals", { name: t.name, amount: total }));
        return true;
      }
    }
    return false;
  };

  return { cunning, divines, feature, radiance, radiated, sears };
}
