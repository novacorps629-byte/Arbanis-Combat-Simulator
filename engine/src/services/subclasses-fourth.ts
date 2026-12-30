/**
 * The fourth group of subclasses outside the SRD (P53, our addition), from the sheets that Allen
 * checked against the 2024 Player's Handbook: the Celestial and Archfey Patrons and the Diviner.
 * `subclasses.ts` calls these at the same moments as its own.
 */

import { type DamageType, ModifierSchema, type SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { rollDamage } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { computePlaySheet } from "./play";
import { afterCast } from "./spell-turn";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;
type Sheet = ReturnType<typeof computePlaySheet>;

const SEARING = "Searing Vengeance";
const RESILIENCE = "Celestial Resilience";
export const RADIANT_SOUL = "Radiant Soul";
const MISTY = "Misty Step";
const STEPS = "Steps of the Fey";
const ESCAPE = "Misty Escape";
const DEFENSES = "Beguiling Defenses";
const BEWITCHING = "Bewitching Magic";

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
    // "up to five creatures you can see"
    const seen = friends(c).filter((x) => tools.sees(c, x));
    for (const x of seen.slice(0, 5)) shields(x, amounts.others);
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
  /** Searing Vengeance, as someone is about to make a Death Saving Throw. True if it needn't, as it is up again. */
  const sears = (t: C): boolean => {
    const by = e.combatants.find(
      (x) =>
        knows(x, "searing_vengeance") &&
        leftOf(x, "searing-vengeance") > 0 &&
        (x === t || (up(x) && tools.allied(t.id, x) && apart(x, t) <= 60)) &&
        ask(x, SEARING, t, tools.canHeal(t)) !== null,
    );
    if (!by) return false;
    spend(by, "searing-vengeance");
    says(by, SEARING, t);
    const amount = Math.floor(tools.view(t.id).max_hp / 2);
    tools.mends(t, amount);
    // Whoever can't regain Hit Points (a Pit Fiend's poison) is still down, and still has to save.
    const risen = tools.view(t.id).hp > 0;
    if (risen) {
      notes.push(message("feature.heals", { name: t.name, amount }));
      tools.sheds(t, "prone");
    }
    const near = foes(by).filter((x) => apart(t, x) <= 30);
    if (!near.length) return risen;
    const bonus = tools.view(by.id).modifiers.cha;
    rng.note?.({ kind: "because", by: by.id, dice: [], why: SEARING });
    const parts = rollDamage([{ dice: "2d8", bonus, type: "radiant" }], { rng }).parts.map((p) => ({
      amount: p.total,
      type: p.type,
    }));
    tools.together(() => {
      for (const x of near) {
        tools.hurt(by, x, parts, SEARING);
        if (!up(x) || kit.immune(by, x, "blinded") || tools.conditionsOf(x).has("blinded"))
          continue;
        tools.applyTo(x, [{ type: "add_condition", condition: "blinded" }]);
        const how = { source: by.id, label: SEARING, concentration: false, ends: thisTurn(by) };
        if (tools.conditionsOf(x).has("blinded")) tools.addEffects(x, ["blinded"], how);
      }
    });
    return risen;
  };

  // --- Diviner ---------------------------------------------------------------------------------
  /** Expert Divination: a Divination spell from a slot of level 2 or higher gives back a lower one. */
  const divines = (c: C, spell: SpellDef, level: number): void => {
    if (level < 2 || !/^divination$/i.test(spell.school)) return;
    if (!knows(c, "expert_divination")) return;
    const spent = (tools.sheetOf(c)?.play.spell_slots ?? [])
      .filter((x) => x.spent > (x.committed ?? 0) && x.level < level && x.level <= 5)
      .sort((a, b) => b.level - a.level)[0];
    if (!spent) return;
    tools.play(c, { type: "restore_slot", level: spent.level });
    notes.push(message("subclass.regains_slot", { name: c.name, level: spent.level }));
  };

  // --- Archfey Patron --------------------------------------------------------------------------
  const fey = (c: C): number =>
    tools.sheetOf(c)?.spellcasting.find((x) => x.list === "warlock")?.save_dc ?? 10;
  const pactSlots = (c: C): number => {
    const pact = tools.sheetOf(c)?.play.pact_magic;
    return pact ? pact.slots - pact.spent : 0;
  };
  /** Steps of the Fey: what comes with a Misty Step from `from`, one of up to four things. */
  const steps = (c: C, from: AirPoint): void => {
    if (e.round === 0 || !knows(c, "steps_of_the_fey") || !up(c) || !c.position) return;
    const left = { ...c, position: { x: from.x, y: from.y }, altitude: from.altitude ?? 0 };
    const beside = (at: C) =>
      e.combatants.filter((x) => x !== c && up(x) && x.position && apart(at, x) <= 5);
    // Everyone there is caught, friends too.
    const worth = (list: C[]) =>
      list.reduce((sum, x) => sum + (tools.allied(x.id, c) ? -1.5 : 1), 0);
    const [there, here] = [beside(left), beside(c)];
    // Refreshing Step: itself, or someone it can see.
    const near = [c, ...friends(c)].filter(
      (x) => apart(c, x) <= 10 && (x === c || tools.sees(c, x)),
    );
    const lacks = near.filter((x) => tools.view(x.id).temp_hp < 6);
    lacks.sort((a, b) => tools.view(a.id).hp - tools.view(b.id).hp);
    const later = knows(c, "misty_escape");
    // Invisible until it acts: worth most when it won't before its next turn.
    const idle = tools.current()?.id !== c.id || c.used.action;
    const ways = [
      { id: "dreadful-left", label: "Dreadful Step, where it left", value: 6 * worth(there) },
      { id: "dreadful-here", label: "Dreadful Step, where it arrives", value: 6 * worth(here) },
      {
        id: "disappearing",
        label: "Disappearing Step",
        value: tools.conditionsOf(c).has("invisible") ? 0 : idle ? 5.8 : 0.5,
      },
      { id: "taunting", label: "Taunting Step", value: friends(c).length ? 3 * worth(there) : 0 },
      { id: "refreshing", label: "Refreshing Step", value: lacks.length ? 5.5 : 0.1 },
    ]
      .filter(({ id }) => later || id === "taunting" || id === "refreshing")
      .sort((a, b) => b.value - a.value);
    const picked = ask(
      c,
      STEPS,
      null,
      (ways[0]?.value ?? 0) > 0,
      ways.map(({ id, label }) => ({ id, label })),
    );
    const way = ways.find(({ id }) => id === picked);
    if (!way) return;
    says(c, way.label.split(",")[0] as string);
    const label = `${STEPS}: ${way.label.split(",")[0]}`;
    if (picked === "refreshing") {
      const list = [...lacks, ...near.filter((x) => !lacks.includes(x))];
      const who = list.length > 1 ? ask(c, label, null, true, kit.listed(list)) : c.id;
      const { total } = rollDamage([{ dice: "1d10", bonus: 0, type: "healing" as DamageType }], {
        rng,
      });
      shields(list.find(({ id }) => id === who) ?? c, total);
    } else if (picked === "taunting") {
      const modifier = ModifierSchema.parse({
        rolls: ["attack"],
        mode: "disadvantage",
        spares_source: true,
      });
      for (const x of there)
        if (kit.fails(c, x, "wis", fey(c), label))
          tools.addModifiers(x, c.id, label, [{ modifier, ends: kit.until(c, "start") }], false);
    } else if (picked === "disappearing") {
      tools.applyTo(c, [{ type: "add_condition", condition: "invisible" }]);
      tools.addEffects(c, ["invisible"], {
        source: c.id,
        label,
        concentration: false,
        ends: kit.until(c, "start"),
        ends_on: ["acting"],
      });
    } else {
      const caught = picked === "dreadful-here" ? here : there;
      const failed = caught.filter((x) => kit.fails(c, x, "wis", fey(c), label));
      if (!failed.length) return;
      rng.note?.({ kind: "because", by: c.id, dice: [], why: label });
      const { total } = rollDamage([{ dice: "2d10", bonus: 0, type: "psychic" }], { rng });
      tools.together(() => {
        for (const x of failed) tools.hurt(c, x, [{ amount: total, type: "psychic" }], label);
      });
    }
  };
  /** Misty Step without its Bonus Action. True if it went. `pay` comes before it goes. */
  const slips = (c: C, label: string, pay: () => void): boolean => {
    const from = c.position && { ...c.position, altitude: c.altitude };
    const to = from && tools.goesTo(c, MISTY, 30, true);
    if (!from || !to) return false;
    pay();
    says(c, label);
    tools.teleport(c, to);
    steps(c, from);
    return true;
  };
  /** Who has taken damage in this action, and may answer it with a Misty Step. */
  let struck: C[] = [];
  const taken = (c: C): void => {
    if (e.round > 0 && !struck.includes(c) && knows(c, "misty_escape")) struck.push(c);
  };
  const settle = (): void => {
    const all = struck;
    struck = [];
    for (const c of all) {
      const free = leftOf(c, "steps-of-the-fey") > 0;
      // Without a free use, any spell slot that Misty Step fits in: a Pact Magic slot first.
      const slot = c.cast_this_turn.slot
        ? undefined
        : tools.sheetOf(c)?.play.spell_slots.find((x) => x.level >= 2 && x.spent < x.total);
      const pact = !c.cast_this_turn.slot && pactSlots(c) > 0;
      if (!up(c) || !tools.hasReaction(c) || !(free || pact || slot)) continue;
      const { hp, max_hp } = tools.view(c.id);
      const beset = foes(c).some((x) => apart(c, x) <= 5);
      if (!ask(c, ESCAPE, null, beset && hp <= max_hp / (free ? 1.5 : 3))) continue;
      slips(c, ESCAPE, () => {
        c.used.reaction = true;
        c.cast_this_turn = afterCast(c.cast_this_turn, {
          level: 2,
          slotted: !free,
          quickened: false,
        });
        if (free) spend(c, "steps-of-the-fey");
        else if (pact) tools.play(c, { type: "spend_pact_slot" });
        else if (slot) tools.play(c, { type: "spend_slot", level: slot.level });
      });
    }
  };
  /** Bewitching Magic: Misty Step for free, right after an Enchantment or Illusion spell. */
  const bewitches = (c: C, spell: SpellDef): void => {
    if (e.round === 0 || !knows(c, "bewitching_magic")) return;
    if (!/^(enchantment|illusion)$/i.test(spell.school) || !ask(c, BEWITCHING, null, true)) return;
    slips(c, BEWITCHING, () => {});
  };
  /** Beguiling Defenses, as an attack roll of `by` hits: true when it halves the damage. */
  const beguiles = (c: C, by: C): boolean => {
    if (e.round === 0 || !knows(c, "beguiling_defenses") || !tools.hasReaction(c)) return false;
    const free = leftOf(c, "beguiling-defenses") > 0;
    if ((!free && !pactSlots(c)) || !tools.sees(c, by)) return false;
    const { hp, max_hp } = tools.view(c.id);
    if (!ask(c, DEFENSES, by, free || hp <= max_hp / 3)) return false;
    c.used.reaction = true;
    if (free) spend(c, "beguiling-defenses");
    else tools.play(c, { type: "spend_pact_slot" });
    notes.push(message("reaction.halves", { name: c.name, reaction: DEFENSES }));
    return true;
  };
  /** What the halved hit did to it goes for the attacker's mind too. */
  const beguiled = (c: C, by: C, amount: number): void => {
    if (amount <= 0 || !up(by) || !kit.fails(c, by, "wis", fey(c), DEFENSES)) return;
    tools.hurt(c, by, [{ amount, type: "psychic" }], DEFENSES);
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

  return {
    beguiled,
    beguiles,
    bewitches,
    cunning,
    divines,
    feature,
    radiance,
    radiated,
    sears,
    settle,
    steps,
    taken,
  };
}
