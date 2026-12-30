/**
 * Sorcerers outside the SRD (P53, our addition), from the sheets that Allen checked against the 2024
 * Player's Handbook: Aberrant Sorcery, and the short teleports of a Wild Magic Surge. Psionic
 * Sorcery itself is in the cast action. `subclasses.ts` calls these at the same moments as its own.
 */

import { ModifierSchema } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { rollDamage } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const FLESH = "Revelation in Flesh";
const IMPLOSION = "Warping Implosion";
/** 10 minutes, in turns. */
const LONG = 100;

export function sorcererSubclasses(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng } = tools;
  const { apart, up, foes, ask } = kit;

  const poolOf = (c: C, id: string) =>
    c.character === null
      ? undefined
      : tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
  const spend = (c: C, id: string, amount = 1): void => {
    const pool = poolOf(c, id);
    if (!pool || pool.max - pool.spent < amount)
      tools.fail(message("refusal.none_left", { name: c.name, feature: pool?.name ?? id }));
    else tools.play(c, { type: "use", key: pool.key, amount });
  };
  const saveDc = (c: C): number =>
    tools.sheetOf(c)?.spellcasting.find((x) => x.list === "sorcerer")?.save_dc ?? 10;

  // --- Aberrant Sorcery ------------------------------------------------------------------------
  /** Revelation in Flesh: one change to its body for each Sorcery Point. */
  const revealed = (c: C, points: number): void => {
    const has = (label: string) =>
      e.marks.some((m) => m.on === c.id && m.label === `${FLESH}: ${label}`);
    const held = ["grappled", "restrained"].some((x) => tools.conditionsOf(c).has(x));
    const unseen = foes(c).some((x) => tools.conditionsOf(x).has("invisible"));
    const walk = tools.walks(c);
    const ways = [
      {
        id: "sight",
        label: "See Invisible",
        worth: unseen ? 4 : 0.5,
        gives: { sees_invisible: 60 },
      },
      { id: "wings", label: "Fly", worth: 3, gives: { speeds: { fly: "speed" }, hover: true } },
      { id: "slime", label: "Slip Free", worth: held ? 5 : 0.4, gives: { slips_free: true } },
      { id: "gills", label: "Swim", worth: 0.2, gives: { speeds: { swim: 2 * walk } } },
    ]
      .filter(({ label }) => !has(label))
      .sort((a, b) => b.worth - a.worth);
    // Each point is for a change of its own that it doesn't have yet.
    if (points > ways.length)
      tools.fail(message("refusal.none_left", { name: c.name, feature: FLESH }));
    spend(c, "sorcery-points", points);
    for (let i = 0; i < points && ways.length; i++) {
      const picked = ask(
        c,
        FLESH,
        null,
        true,
        ways.map(({ id, label }) => ({ id, label })),
      );
      const at = Math.max(
        0,
        ways.findIndex(({ id }) => id === picked),
      );
      const [way] = ways.splice(at, 1);
      if (!way) break;
      const ends = { at: "start" as const, of: c.id, count: LONG, skip_current: false };
      const modifier = ModifierSchema.parse(way.gives);
      tools.addModifiers(c, c.id, `${FLESH}: ${way.label}`, [{ modifier, ends }], false);
    }
  };
  /** Warping Implosion: it is gone, and space folds in on the place it left. */
  const implodes = (c: C, to: AirPoint | undefined): void => {
    tools.checkTeleport(c, IMPLOSION, 120, to);
    if (!to || !c.position) return;
    const left: C = { ...c, position: { ...c.position } };
    tools.teleport(c, to);
    const near = e.combatants.filter((x) => x !== c && up(x) && x.position && apart(left, x) <= 30);
    if (!near.length) return;
    rng.note?.({ kind: "because", by: c.id, dice: [], why: IMPLOSION });
    const { total } = rollDamage([{ dice: "3d10", bonus: 0, type: "force" }], { rng });
    tools.together(() => {
      for (const x of near) {
        const failed = kit.fails(c, x, "str", saveDc(c), IMPLOSION);
        const amount = failed ? total : Math.floor(total / 2);
        if (amount) tools.hurt(c, x, [{ amount, type: "force" }], IMPLOSION);
        // "pulled straight toward the space you left", ending as near to it as it can.
        if (failed && !tools.outOfFight(x)) tools.displace(x, left, 30, "pull");
      }
    });
  };

  const feature = (
    c: C,
    f: FeatureActionLine,
    amount: number | undefined,
    { to }: { to?: AirPoint },
  ): boolean => {
    switch (f.subclass) {
      case "revelation_in_flesh":
        revealed(c, Math.max(1, amount ?? 1));
        return true;
      case "surge_teleport":
        if (!e.marks.some((m) => m.kind === "surge" && m.on === c.id && m.word === "hops"))
          tools.fail(message("refusal.none_left", { name: c.name, feature: f.name }));
        tools.checkTeleport(c, f.name, 20, to);
        if (to) tools.teleport(c, to);
        return true;
      case "warping_implosion":
        implodes(c, to);
        return true;
    }
    return false;
  };

  return { feature };
}
