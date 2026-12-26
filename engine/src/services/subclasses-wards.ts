/**
 * Subclasses outside the SRD that ward (P53, our addition), from the sheets that Allen checked
 * against the 2024 Player's Handbook: the Abjurer and Clockwork Sorcery. `subclasses.ts` calls these
 * at the same moments as its own.
 */

import type { SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { adjustDamage, type DamageInstance, type Defenses } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const WARD = "Arcane Ward";
const PROJECTED = "Projected Ward";
const BASTION = "Bastion of Law";
const CAVALCADE = "Clockwork Cavalcade";
/** The side of the Cavalcade's Cube, in squares, its healing, and the highest spell it ends. */
const CUBE = 6;
const POOL = 100;
const MOST = 6;

/** What is left of damage once `off` of what gets through these defenses is taken away. */
export function shaved(
  instances: readonly DamageInstance[],
  defenses: Defenses,
  off: number,
): DamageInstance[] {
  let left = off;
  return instances.map((d) => {
    const through = adjustDamage(d, defenses).amount;
    const less = Math.min(left, through);
    if (!less) return d;
    left -= less;
    let amount = Math.floor(d.amount);
    while (amount > 0 && adjustDamage({ ...d, amount }, defenses).amount > through - less) amount--;
    return { ...d, amount };
  });
}

export function wardingSubclasses(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, apart, up, friends, ask } = kit;

  const poolOf = (c: C, id: string) =>
    c.character === null
      ? undefined
      : tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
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

  // --- Abjurer ---------------------------------------------------------------------------------
  /** The Hit Points of its Arcane Ward: 0 before there is one. */
  const wardOf = (c: C): number =>
    poolOf(c, "arcane-ward-made")?.spent ? leftOf(c, "arcane-ward") : 0;
  const mendWard = (c: C, amount: number): void => {
    const pool = poolOf(c, "arcane-ward");
    if (!pool?.spent) return;
    tools.play(c, { type: "restore_use", key: pool.key, amount });
    notes.push(message("subclass.ward", { name: c.name, feature: WARD, left: wardOf(c) }));
  };
  /** An Abjuration spell cast with a slot makes the ward, or gives it Hit Points back. */
  const wards = (c: C, spell: SpellDef, level: number): void => {
    if (!/^abjuration$/i.test(spell.school) || !knows(c, "arcane_ward")) return;
    if (poolOf(c, "arcane-ward-made")?.spent) {
      mendWard(c, 2 * level);
      return;
    }
    spend(c, "arcane-ward-made");
    notes.push(message("subclass.ward", { name: c.name, feature: WARD, left: wardOf(c) }));
  };

  // --- damage that a ward takes ----------------------------------------------------------------
  /** What still gets through to `t`, or `null` when nothing wards it. */
  const absorbs = (
    t: C,
    instances: readonly DamageInstance[],
    defenses: Defenses,
  ): DamageInstance[] | null => {
    let now: DamageInstance[] | null = null;
    const coming = () =>
      (now ?? instances).reduce((sum, d) => sum + adjustDamage(d, defenses).amount, 0);
    const takes = (by: C, feature: string, amount: number) => {
      now = shaved(now ?? instances, defenses, amount);
      notes.push(message("subclass.absorbs", { name: by.name, feature, amount }));
    };
    const drains = (by: C, feature: string) => {
      const amount = Math.min(coming(), wardOf(by));
      spend(by, "arcane-ward", amount);
      takes(by, feature, amount);
    };
    if (coming() && wardOf(t)) drains(t, WARD);
    if (e.round === 0) return now;
    for (const by of friends(t)) {
      if (!coming()) break;
      if (!knows(by, "projected_ward") || !wardOf(by) || !tools.hasReaction(by)) continue;
      if (apart(by, t) > 30 || !tools.sees(by, t)) continue;
      if (!ask(by, PROJECTED, t, Math.min(coming(), wardOf(by)) >= 5)) continue;
      by.used.reaction = true;
      drains(by, PROJECTED);
    }
    const bastion = e.marks.find((m) => m.kind === "bastion" && m.on === t.id);
    const dice = Number(bastion?.word ?? 0);
    if (bastion && dice && coming()) {
      const best = Math.min(dice, Math.ceil(coming() / 4.5));
      const counts = Array.from({ length: dice }, (_, i) => i + 1);
      counts.sort((a, b) => Math.abs(a - best) - Math.abs(b - best));
      const ways = counts.map((n) => ({ id: `dice:${n}`, label: `${n}d8` }));
      const picked = ask(t, BASTION, null, coming() >= 3, ways);
      const count = Number(picked?.split(":")[1] ?? 0);
      if (count) {
        const rolls = Array.from({ length: count }, () => rng.int(1, 8));
        const total = rolls.reduce((sum, n) => sum + n, 0);
        rng.note?.({ kind: "bonus_die", by: t.id, dice: rolls, total: -total, why: BASTION });
        takes(t, BASTION, Math.min(total, coming()));
        if (count === dice) e.marks = e.marks.filter((m) => m !== bastion);
        else bastion.word = String(dice - count);
      }
    }
    return now;
  };

  // --- Clockwork Sorcery -----------------------------------------------------------------------
  /** The spells on `t` that the other side of `c` put there, up to the level the spirits can end. */
  const spellsOn = (c: C, t: C): { by: string; label: string }[] => {
    const found = new Map<string, { by: string; label: string }>();
    const add = (by: string | null, label: string, level: number | undefined) => {
      if (level === undefined || level > MOST || by === null) return;
      const from = e.combatants.find((x) => x.id === by);
      if (from && !tools.allied(by, c)) found.set(`${by} ${label}`, { by, label });
    };
    for (const x of e.effects) if (x.target === t.id) add(x.source, x.label, x.level);
    for (const m of e.marks) if (m.on === t.id) add(m.by, m.label, m.level);
    return [...found.values()];
  };
  /**
   * Clockwork Cavalcade: a 30-foot Cube that starts beside the Sorcerer, `at` its lowest corner.
   * Its healing goes to whoever is worst off first, 5 Hit Points at a time.
   */
  const cavalcade = (c: C, at: AirPoint | undefined): void => {
    if (!at || !c.position) {
      tools.fail(message("refusal.teleport_where", { spell: CAVALCADE, example: "`to: {x, y}`" }));
    }
    const wide = tools.spaceOf(c);
    const gap = Math.max(
      c.position.x - (at.x + CUBE),
      at.x - (c.position.x + wide),
      c.position.y - (at.y + CUBE),
      at.y - (c.position.y + wide),
    );
    if (gap > 0) tools.fail(message("refusal.none_left", { name: c.name, feature: CAVALCADE }));
    const inside = e.combatants.filter((x) => {
      if (!x.position || tools.outOfFight(x)) return false;
      const size = tools.spaceOf(x);
      const { x: left, y: top } = x.position;
      return left < at.x + CUBE && left + size > at.x && top < at.y + CUBE && top + size > at.y;
    });
    const mine = [c, ...inside.filter((x) => x !== c && tools.allied(x.id, c))];
    const state = mine.map((x) => {
      const { hp, max_hp: most } = tools.view(x.id);
      return { x, hp, most, gains: 0 };
    });
    for (let pool = POOL; pool > 0; ) {
      const low = state
        .filter((s) => s.hp + s.gains < s.most)
        .sort((a, b) => (a.hp + a.gains) / a.most - (b.hp + b.gains) / b.most)[0];
      if (!low) break;
      const more = Math.min(5, pool, low.most - low.hp - low.gains);
      low.gains += more;
      pool -= more;
    }
    for (const { x, gains } of state) {
      if (!gains) continue;
      tools.mends(x, gains);
      notes.push(message("feature.heals", { name: x.name, amount: gains }));
    }
    for (const x of new Set([...mine, ...inside])) {
      for (const { by, label } of spellsOn(c, x)) {
        notes.push(message("dispel.ends", { label }));
        tools.endSpell(by, label, x.id);
      }
    }
  };

  const feature = (
    c: C,
    t: C,
    f: FeatureActionLine,
    amount: number | undefined,
    { to }: { to?: AirPoint },
  ): boolean => {
    switch (f.subclass) {
      case "arcane_ward": {
        // "you can expend a spell slot as a Bonus Action", as `amount` says.
        const level = amount ?? 1;
        // Without a ward, or with one that has all its Hit Points, the slot would be for nothing.
        if (!poolOf(c, "arcane-ward-made")?.spent || !poolOf(c, "arcane-ward")?.spent)
          tools.fail(message("refusal.none_left", { name: c.name, feature: f.name }));
        tools.play(c, { type: "spend_slot", level });
        mendWard(c, 2 * level);
        return true;
      }
      case "bastion_of_law": {
        const dice = amount ?? 1;
        if (dice > 5) tools.fail(message("refusal.too_many_dice", { feature: f.name, most: 5 }));
        if (t !== c && (!tools.sees(c, t) || !up(t)))
          tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        spend(c, "sorcery-points", dice);
        e.marks = e.marks.filter((m) => !(m.kind === "bastion" && m.by === c.id));
        const word = String(dice);
        e.marks.push({
          kind: "bastion",
          label: BASTION,
          by: c.id,
          on: t.id,
          ends: null,
          damage: null,
          word,
        });
        return true;
      }
      case "clockwork_cavalcade":
        cavalcade(c, to);
        return true;
    }
    return false;
  };

  return { absorbs, feature, wards };
}
