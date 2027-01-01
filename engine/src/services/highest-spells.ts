/**
 * What the spells of levels 6 to 9 do that no other spell does (P27, our addition; `unique` and its
 * neighbours in `SpellMechanicsSchema`): a labyrinth, a storm that changes every turn, gravity
 * turned over, a stopped clock. Like `monsterEffects`, `highestSpells` gets the encounter's own
 * tools from `applyEncounterAction`.
 */

import { lookup } from "../content/catalog";
import type { Ability, SpellDef } from "../models/content";
import { ModifierSchema } from "../models/content";
import type { EffectEnd, EncounterCombatant, SpellMark, Zone } from "../models/encounter";
import type { Message } from "../models/messages";
import type { GridPoint } from "../rules/areas";
import type { SpellCastResult, SpellTargetResult } from "../rules/casting";
import type { SaveResult } from "../rules/combatant";
import { type DamagePart, rollDamage } from "../rules/damage";
import { roll } from "../rules/dice";
import { gridDistance } from "../rules/grid";
import { message } from "../rules/messages";
import type { MonsterTools } from "./monster-effects";

type C = EncounterCombatant;
/** A form that an Antimagic Field has suppressed. */
type PutAsideShape = NonNullable<NonNullable<C["suppressed"]>["shape"]>;

/** What a cast can bring along that these spells use. */
export interface HighestOptions {
  readonly slot_level?: number;
  readonly word?: string;
  readonly choice?: string;
  readonly point?: GridPoint;
  readonly dispelled?: string;
  readonly again?: boolean;
  readonly soothed?: readonly string[];
  readonly toward?: GridPoint;
  readonly creature_types?: readonly string[];
}

export interface HighestTools extends MonsterTools {
  allied(a: string, b: C): boolean;
  typeOf(c: C): string;
  zoneSquares(z: Zone): Set<string> | null;
  inZone(z: Zone): string[];
  feetToZone(c: C, z: Zone): number | null;
  standsIn(squares: ReadonlySet<string>, c: C, entirely?: boolean): boolean;
  zoneSave(z: Zone, ids: readonly string[], why: Message): void;
  endZone(z: Zone, why: Message): void;
  endSpell(by: string | null, label: string, on?: string): void;
  /** Takes marks away, with all that ends with them. */
  endMarks(marks: readonly SpellMark[]): void;
  sendAway(by: C, t: C, label: string): void;
  goneForGood(t: C, label: string): void;
  slay(t: C, label: string): void;
  drain(by: C, t: C, amount: number, label: string): void;
  fall(t: C, feet: number): void;
  cure(t: C, condition: string, why: Message): void;
  nearestPlace(t: C, feet: number, fits: (at: GridPoint) => boolean): GridPoint | null;
  concentrationOf(c: C): string | null;
  loseConcentration(c: C, label: string): void;
  spellDc(c: C, spell: SpellDef): number;
  hasReaction(c: C): boolean;
  /** A save against magic, with the damage and conditions that come with it, applied at once. */
  strike(
    by: C | undefined,
    t: C,
    how: {
      ability: Ability;
      dc: number;
      half?: boolean;
      damage?: readonly DamagePart[];
      against?: readonly string[];
      /** It reaches them only now, so No Harm Done (Mirage Walker) can be the answer. */
      first?: boolean;
    },
    label: string,
  ): SpellTargetResult | undefined;
  /** Damage without a save, as the doing of `by`. */
  hurt(
    by: C | undefined,
    t: C,
    damage: readonly { amount: number; type: string }[],
    label: string,
  ): void;
  /** Casts something without a slot, a component or an action. */
  castFreely(c: C, spell: SpellDef, targets: readonly string[], slot: number): void;
  /** A creature of the caster's appears at `at`. */
  bring(c: C, monster: string, at: GridPoint, label: string): void;
  /** A free slot of this level or higher, the lowest there is, apart from one just spent. */
  slotFor(c: C, level: number): number | null;
  knows(c: C, spell: string): boolean;
  beside(t: C): boolean;
  offMap(at: GridPoint): boolean;
  /** The spells on a character that last for hours and that an Antimagic Field suppresses. */
  lastingOn(c: C): readonly { spell: string; slot_level: number; rolled?: number }[];
  /** Takes away the form a spell gave it, for now, and gives that back. */
  unshape(c: C): PutAsideShape | null;
  reshape(c: C, shape: PutAsideShape): void;
  /** Whether a creature sees any part of a wall. */
  seesWall(z: Zone, c: C): boolean;
  /** Its Speed of this kind now. */
  speed(c: C, kind: "walk" | "climb" | "fly"): number;
  /** Whether magic can take it away from where it is: a Forcecage wants a save first. */
  canLeave(t: C, label: string): boolean;
  /** Another one just like `t` on `c`'s side, with half its Hit Points. */
  copy(c: C, t: C, label: string): void;
}

/** The kinds of creature Divine Word sends home. */
const OUTSIDERS = ["celestial", "elemental", "fey", "fiend"];
/** The seven colors of Prismatic Spray that do damage, by the number rolled. */
const RAYS = ["fire", "acid", "lightning", "poison", "cold"] as const;
const FEATHERWEIGHT = 100;
/** Disintegrate (p. 124) reaches this far. */
const DUST_RANGE = 60;
/** What holds whoever fell in one, for as long as it takes to climb out (Earthquake). */
const FISSURE = "Fissure";
/** Creations of magical force that Disintegrate can be aimed at. */
export const FORCE_SPELLS: ReadonlySet<string> = new Set([
  "wall-of-force",
  "forcecage",
  "arcane-hand",
  "arcane-sword",
  "spiritual-weapon",
]);

const key = ({ x, y }: GridPoint) => `${x},${y}`;

export function highestSpells(tools: HighestTools) {
  const { e, ctx, rng, notes } = tools;
  const named = (name: string) => Object.values(ctx.catalog.spells).find((x) => x.name === name);
  const byId = (id: string | null) => e.combatants.find((x) => x.id === id);
  const failed = (hit: SpellTargetResult) => hit.save !== null && !hit.save.success;
  const starts = (c: C, count: number): EffectEnd => ({
    at: "start",
    of: c.id,
    count,
    skip_current: false,
  });
  const dice = (text: string, why: string, by?: C) => {
    const rolled = roll(text, rng);
    rng.note?.({ kind: "chance", by: by?.id ?? "", dice: rolled.rolls, total: rolled.total, why });
    return rolled.total;
  };

  /** Conditions that last a while without Concentration, unless `t` can't have them. */
  const give = (
    c: C,
    t: C,
    conditions: readonly string[],
    label: string,
    more: Partial<Parameters<HighestTools["addEffects"]>[2]> = {},
  ): readonly string[] => {
    const cant = [...tools.view(t.id).condition_immunities, ...tools.prevented(c, t)];
    const had = tools.conditionsOf(t);
    const can = conditions.filter((x) => !cant.includes(x));
    if (!can.length || tools.outOfFight(t)) return [];
    const fresh = can.filter((x) => !had.has(x));
    if (fresh.length)
      tools.applyTo(
        t,
        fresh.map((condition) => ({ type: "add_condition" as const, condition })),
      );
    tools.addEffects(t, can, { source: c.id, label, concentration: false, ends: null, ...more });
    return can;
  };

  /** The Indigo ray and Flesh to Stone: Restrained, and stone after three failed saves. */
  const turnsToStone = (c: C, t: C, label: string, dc: number) =>
    give(c, t, ["restrained"], label, {
      repeat_save: { ability: "con", dc },
      tally: { needs: 3, successes: 0, failures: 0, ability: "con", dc },
      tally_ends: "petrified",
    });

  /** The Violet ray: Blinded, and a Wisdom save as the caster's next turn starts, or gone. */
  const violet = (c: C, t: C, label: string, dc: number) => {
    give(c, t, ["blinded"], label, { ends: starts(c, 1) });
    if (tools.outOfFight(t)) return;
    e.marks.push({
      kind: "violet",
      label,
      by: c.id,
      on: t.id,
      ends: starts(c, 1),
      damage: null,
      dc,
    });
  };

  /** The feet to a creation of force: to a hand or a sword, or to the nearest part of a wall. */
  const feetToForce = (c: C, z: Zone): number => {
    if (!c.position) return 0;
    const here = { position: c.position, size: tools.spaceOf(c) };
    if (z.point && !z.segments.length && z.unique !== "forcecage")
      return gridDistance(z.point, z.space, here.position, here.size);
    return tools.feetToZone(c, z) ?? 0;
  };

  /** Whether an Antimagic Field or a Globe of Invulnerability keeps this area off someone in it. */
  const spared = (z: Zone, t: C, level = z.level): boolean =>
    level !== undefined && !!shielded(byId(z.by), t, level);
  /** Whoever is in an area and isn't kept from it. */
  const caught = (z: Zone, level = z.level): C[] =>
    tools
      .inZone(z)
      .map(tools.find)
      .filter((t) => !spared(z, t, level));

  // --- before a spell is cast --------------------------------------------------------------------

  /** Why this spell can't be cast like this, or `null`. */
  const refusal = (
    c: C,
    spell: SpellDef,
    targets: readonly C[],
    options: HighestOptions,
  ): Message | null => {
    const m = spell.mechanics;
    if (!m) return null;
    const [first] = targets;
    for (const t of m.chains && first ? targets.slice(1) : []) {
      if (t === first) return message("refusal.chain_twice", { spell: spell.name });
      const d = tools.rangeApart(first as C, t);
      if (d > (m.chains as number)) {
        const told = { name: t.name, first: (first as C).name, feet: m.chains as number };
        return message("refusal.chain_too_far", told);
      }
    }
    if (m.within) {
      for (const t of targets) {
        if (t === c) continue;
        const d = tools.rangeApart(c, t);
        const told = { other: t.name, d, feature: spell.name, range: m.within };
        if (d > m.within) return message("refusal.feet_away_out_range_3", told);
        if (/you can see/.test(spell.description) && !tools.canSee(c, t))
          return message("refusal.cant_see_target", {
            name: c.name,
            target: t.name,
            what: spell.name,
          });
      }
    }
    if (m.unique === "contingency") {
      const held = options.word ? lookup(ctx.catalog.spells, options.word) : undefined;
      const fits = held && held.level >= 1 && held.level <= 5 && /^Action/i.test(held.casting_time);
      if (!held || !fits || !canBeContingent(held) || !tools.knows(c, held.id))
        return message("refusal.not_contingent", { spell: spell.name });
      if (c.character !== null && tools.slotFor(c, held.level) === null)
        return message("refusal.no_slot_contingent", { spell: held.name });
    }
    if (m.unique === "symbol" && !SYMBOLS[options.choice ?? ""])
      return message("refusal.choose_effect", {
        spell: spell.name,
        choices: Object.keys(SYMBOLS),
      });
    if (m.unique === "forcecage" && !["cage", "box"].includes(options.word ?? ""))
      return message("refusal.choose_word", { spell: spell.name, words: ["cage", "box"] });
    if (spell.id === "etherealness") {
      // "up to three willing creatures (including yourself) for each spell slot level above 7"
      const others = targets.filter((t) => t !== c).length;
      const most = Math.max(0, 3 * ((options.slot_level ?? spell.level) - spell.level) - 1);
      if (others > most) return message("refusal.targets_most", { spell: spell.name, count: most });
    }
    if (m.dusts) {
      const z = e.zones.find((x) => x.id === options.dispelled);
      if (options.dispelled && !(z && FORCE_SPELLS.has(z.spell)))
        return message("refusal.not_force", { spell: spell.name });
      const d = z ? feetToForce(c, z) : 0;
      if (z && d > DUST_RANGE) {
        const told = { other: z.label, d, feature: spell.name, range: DUST_RANGE };
        return message("refusal.feet_away_out_range_3", told);
      }
    }
    // "it can't cast this spell" (Simulacrum, p. 162).
    if (m.unique === "simulacrum" && c.simulacrum)
      return message("refusal.simulacrum", { name: c.name, spell: spell.name });
    return null;
  };

  // --- as a spell is cast ------------------------------------------------------------------------

  /** Mass Heal and Power Word Heal: what each target lacks, or as much of it as is left. */
  const restore = (c: C, spell: SpellDef, targets: readonly C[]) => {
    const { restores } = spell.mechanics ?? {};
    if (!restores) return;
    let pool = restores.pool ?? Number.POSITIVE_INFINITY;
    for (const t of new Set(targets)) {
      if (tools.outOfFight(t)) continue;
      const { hp, max_hp } = tools.view(t.id);
      const amount = Math.min(pool, max_hp - hp);
      if (amount > 0) {
        tools.applyTo(t, [{ type: "heal", amount }]);
        notes.push(message("spell.restores", { name: t.name, amount, spell: spell.name }));
        // Mass Heal (p. 148): "Creatures healed by this spell also have" these conditions removed.
        for (const id of restores.cures ?? [])
          if (tools.conditionsOf(t).has(id))
            tools.cure(t, id, message("why.cured", { label: spell.name }));
      }
      pool -= Math.max(0, amount);
      if (!restores.stands || !tools.conditionsOf(t).has("prone") || !tools.hasReaction(t))
        continue;
      if (!tools.sheds(t, "prone")) continue;
      t.used.reaction = true;
      notes.push(message("spell.springs_up", { name: t.name }));
    }
    void c;
  };

  const powerWord = (c: C, spell: SpellDef, t: C) => {
    const word = spell.mechanics?.power_word;
    if (!word || tools.outOfFight(t)) return;
    const heeds = tools.view(t.id).hp <= word.most;
    if (word.effect === "dies") {
      if (heeds) tools.slay(t, spell.name);
      else if (word.dice) {
        const { parts } = rollDamage([{ dice: word.dice, bonus: 0, type: "psychic" }], { rng });
        tools.hurt(
          c,
          t,
          parts.map((p) => ({ amount: p.total, type: p.type })),
          spell.name,
        );
      }
      return;
    }
    if (heeds) {
      const dc = tools.spellDc(c, spell);
      give(c, t, ["stunned"], spell.name, { repeat_save: { ability: "con", dc } });
      return;
    }
    const modifier = ModifierSchema.parse({ speed_zero: true });
    tools.addModifiers(t, c.id, spell.name, [{ modifier, ends: starts(c, 1) }], false);
  };

  const divineWord = (c: C, spell: SpellDef, t: C) => {
    if (tools.outOfFight(t)) return;
    const { hp } = tools.view(t.id);
    if (hp <= 20) tools.slay(t, spell.name);
    else if (hp <= 30)
      give(c, t, ["blinded", "deafened", "stunned"], spell.name, { ends: starts(c, 600) });
    else if (hp <= 40) give(c, t, ["blinded", "deafened"], spell.name, { ends: starts(c, 100) });
    else if (hp <= 50) give(c, t, ["deafened"], spell.name, { ends: starts(c, 10) });
    if (!tools.outOfFight(t) && OUTSIDERS.includes(tools.typeOf(t).toLowerCase()))
      tools.goneForGood(t, spell.name);
  };

  /** One ray of Prismatic Spray, for someone whose save is known. */
  const ray = (c: C, spell: SpellDef, t: C, color: number, save: SaveResult, dc: number) => {
    const type = RAYS[color - 1];
    if (type) {
      const { rules } = tools.view(t.id);
      const evades = rules.includes("evasion") && !tools.conditionsOf(t).has("incapacitated");
      const { parts } = rollDamage([{ dice: "12d6", bonus: 0, type }], { rng });
      const part = save.success ? (evades ? 0 : 0.5) : evades ? 0.5 : 1;
      const hurts = parts.map((p) => ({ amount: Math.floor(p.total * part), type: p.type }));
      if (part) tools.hurt(c, t, hurts, spell.name);
    } else if (save.success) return;
    else if (color === 6) turnsToStone(c, t, spell.name, dc);
    else violet(c, t, spell.name, dc);
  };
  const prismaticSpray = (c: C, spell: SpellDef, targets: readonly C[], r: SpellCastResult) => {
    tools.together(() => {
      for (const hit of r.targets) {
        const t = targets[hit.target] as C;
        if (!hit.save || tools.outOfFight(t)) continue;
        const first = dice("1d8", spell.name, t);
        const rays = first < 8 ? [first] : [];
        while (first === 8 && rays.length < 2) {
          const next = dice("1d8", spell.name, t);
          if (next < 8) rays.push(next);
        }
        for (const color of rays) {
          if (tools.outOfFight(t)) break;
          notes.push(message("spell.ray", { name: t.name, color }));
          ray(c, spell, t, color, hit.save, r.save_dc ?? tools.spellDc(c, spell));
        }
      }
    });
  };

  /** Reverse Gravity: up to the top, or a hold on something fixed right beside it. */
  const lift = (c: C, spell: SpellDef, t: C, saved: boolean) => {
    if (tools.outOfFight(t)) return;
    if (e.marks.some((m) => m.on === t.id && m.by === c.id && m.label === spell.name)) return;
    const holds = saved && t.altitude <= 0 && tools.beside(t);
    const modifier = ModifierSchema.parse(holds ? { speed_zero: true } : { upended: true });
    tools.addModifiers(t, c.id, spell.name, [{ modifier, ends: starts(c, 10) }], true);
    if (holds) {
      notes.push(message("spell.holds_on", { name: t.name }));
      return;
    }
    t.altitude = FEATHERWEIGHT;
    t.leap = undefined;
    notes.push(message("spell.falls_up", { name: t.name, feet: FEATHERWEIGHT }));
  };

  /** Earthquake: whoever fails is Prone, and stops concentrating. */
  const topple = (t: C, label: string) => {
    if (tools.outOfFight(t)) return;
    const cant = tools.view(t.id).condition_immunities.includes("prone");
    if (!cant && !tools.conditionsOf(t).has("prone"))
      tools.applyTo(t, [{ type: "add_condition", condition: "prone" }]);
    const spell = tools.concentrationOf(t);
    if (!spell) return;
    notes.push(message("zone.lose_concentration", { name: t.name, spell, label }));
    tools.loseConcentration(t, spell);
  };
  const fissures = (c: C, z: Zone) => {
    const count = dice("1d6", `${z.label}: fissures`, c);
    const near = caught(z)
      .filter((t) => t !== c && t.altitude <= 0 && !tools.allied(t.id, c))
      .slice(0, count);
    for (const t of near) {
      const hit = tools.strike(c, t, { ability: "dex", dc: z.save?.dc ?? 10 }, z.label);
      if (!hit || !failed(hit)) continue;
      const deep = 10 * dice("1d10", `${z.label}: depth`, c);
      notes.push(message("spell.fissure", { name: t.name, feet: deep }));
      tools.fall(t, deep);
      if (tools.outOfFight(t) || !t.position) continue;
      // It is at the bottom, and has to climb out. The fissure stays when the tremor is over.
      e.marks = e.marks.filter((m) => !(m.on === t.id && m.modifier?.pit));
      e.marks.push({
        kind: "modifier",
        label: FISSURE,
        by: c.id,
        on: t.id,
        ends: null,
        damage: null,
        concentration: false,
        modifier: ModifierSchema.parse({ speed_zero: true, pit: deep }),
        kept: { slot_level: z.level ?? 8, round: e.round, point: { ...t.position } },
      });
    }
  };
  /**
   * Someone at the bottom of a fissure climbs as its turn starts, with all its movement (our
   * reading): "each foot of movement costs 1 extra foot" (Climbing, p. 178), unless it has a Climb
   * or a Fly Speed. Getting up first takes half its Speed.
   */
  const climbs = (c: C): void => {
    const pit = e.marks.find((m) => m.on === c.id && m.modifier?.pit);
    if (!pit?.modifier?.pit || tools.outOfFight(c)) return;
    if (tools.conditionsOf(c).has("incapacitated")) return;
    e.marks = e.marks.filter((m) => m !== pit);
    const [walk, quick] = [
      tools.speed(c, "walk"),
      Math.max(tools.speed(c, "climb"), tools.speed(c, "fly")),
    ];
    const most = Math.max(walk, quick);
    let left = most;
    if (most > 0 && tools.conditionsOf(c).has("prone")) {
      left -= Math.ceil(most / 2);
      tools.sheds(c, "prone");
    }
    const each = quick >= walk / 2 && quick > 0 ? 1 : 2;
    const up = Math.min(pit.modifier.pit, Math.floor(left / each));
    const deep = pit.modifier.pit - up;
    if (deep > 0) {
      pit.modifier = { ...pit.modifier, pit: deep };
      e.marks.push(pit);
    } else c.moved += most - left + up * each;
    const code = deep > 0 ? "spell.climbs" : "spell.climbs_out";
    notes.push(message(code, { name: c.name, feet: deep }));
  };

  /** Teleport, Plane Shift and Word of Recall: out of the fight, with whoever comes along. */
  const leave = (c: C, spell: SpellDef, targets: readonly C[]) => {
    const all = [...new Set([c, ...targets])];
    if (spell.id === "teleport") {
      // "Very familiar" (p. 168): a mishap on 5 or lower, and then it is rolled again.
      while (dice("1d100", spell.name, c) <= 5) {
        const { total } = rollDamage([{ dice: "3d10", bonus: 0, type: "force" }], { rng });
        tools.together(() => {
          // A second mishap can come after the first has already defeated someone.
          for (const t of all)
            if (!t.defeated)
              tools.hurt(undefined, t, [{ amount: total, type: "force" }], spell.name);
        });
      }
    }
    for (const t of all) {
      if (tools.outOfFight(t) || !tools.canLeave(t, spell.name)) continue;
      tools.goneForGood(t, spell.name);
      // Alive and well, somewhere else.
      t.departed = true;
      t.defeated = false;
    }
  };

  /** Everything these spells do right after their dice. */
  const cast = (
    c: C,
    spell: SpellDef,
    aimed: readonly C[],
    r: SpellCastResult,
    options: HighestOptions,
  ): void => {
    const m = spell.mechanics;
    if (!m) return;
    const hits = r.targets.map((hit) => ({ hit, t: aimed[hit.target] as C }));
    // Whoever a Globe of Invulnerability or an Antimagic Field keeps it from isn't in `r` any more.
    const targets = aimed.filter((t) => hits.some((x) => x.t === t));
    // Greater magic mends what Befuddlement broke: "ended by the Greater Restoration, Heal, or
    // Wish spell".
    if (spell.id === "heal" || spell.id === "greater-restoration" || spell.id === "power-word-heal")
      for (const t of targets)
        if (spell.id !== "power-word-heal") tools.endSpell(null, "Befuddlement", t.id);
    restore(c, spell, targets);
    if (m.power_word) for (const t of new Set(targets)) powerWord(c, spell, t);
    if (m.lowers_maximum) {
      for (const { hit, t } of hits)
        if (failed(hit)) tools.drain(c, t, hit.outcome?.dealt ?? 0, spell.name);
    }
    if (m.dusts) {
      for (const { hit, t } of hits) {
        if (!failed(hit) || !hit.instances.length || tools.view(t.id).hp > 0) continue;
        if (t.monster === null && !tools.outOfFight(t)) tools.slay(t, spell.name);
        t.dusted = true;
        notes.push(message("spell.dust", { name: t.name }));
      }
      const z = e.zones.find((x) => x.id === options.dispelled);
      // "If the target is a Huge or larger object or creation of magical force, this spell
      // disintegrates a 10-foot-Cube portion of it." Of all these only a cage of 20 feet is that
      // large and doesn't go altogether: "A Disintegrate spell destroys the wall instantly" (Wall
      // of Force, p. 172).
      if (z?.unique === "forcecage" && z.choice === "cage") {
        z.breached = true;
        notes.push(message("spell.breached", { label: z.label }));
      } else if (z) tools.endSpell(z.by, z.label);
    }
    if (m.leaves) leave(c, spell, targets);
    if (m.again?.another) {
      // Eyebite: "can't target a creature again if it has succeeded on a save against this casting".
      const kept = e.marks.find(
        (x) => x.kind === "kept" && x.by === c.id && x.label === spell.name,
      )?.kept;
      const resisted = hits.filter(({ hit }) => hit.save?.success).map(({ t }) => t.id);
      if (kept) kept.saved = [...(kept.saved ?? []), ...resisted];
    }
    const heals = m.zone?.heals;
    if (heals) {
      const amount = lightHeals(c, spell, r.slot_level ?? spell.level);
      for (const t of (options.soothed ?? []).map(tools.find))
        if (!shielded(c, t, r.slot_level ?? spell.level)) soothe(t, amount, spell.name);
    }
    switch (m.unique) {
      case "divine_word":
        for (const { hit, t } of hits) if (failed(hit)) divineWord(c, spell, t);
        break;
      case "prismatic_spray":
        prismaticSpray(c, spell, aimed, r);
        break;
      case "reverse_gravity":
        for (const { hit, t } of hits)
          lift(c, spell, t, hit.save?.success === true && !hit.willing);
        break;
      case "earthquake":
        for (const { hit, t } of hits) if (failed(hit)) topple(t, spell.name);
        break;
      case "finger_of_death":
        // A Malefic Witch's doesn't raise the dead (P36).
        if (tools.view(c.id).rules.includes("leaves_the_dead")) break;
        for (const { t } of hits) {
          const dead = tools.outOfFight(t) && tools.typesOf(t).some((x) => /humanoid/i.test(x));
          if (!dead || !t.position) continue;
          e.marks.push({
            kind: "rising",
            label: spell.name,
            by: c.id,
            on: t.id,
            ends: starts(c, 1),
            damage: null,
          });
        }
        break;
      case "maze":
        for (const t of targets) {
          if (tools.outOfFight(t)) continue;
          const modifier = ModifierSchema.parse({});
          tools.addModifiers(t, c.id, spell.name, [{ modifier, ends: starts(c, 100) }], true);
          tools.sendAway(c, t, spell.name);
        }
        break;
      case "time_stop": {
        const left = 1 + dice("1d4", spell.name, c);
        c.time_stop = { left };
        notes.push(message("spell.time_stops", { name: c.name, count: left }));
        break;
      }
      case "contingency": {
        const held = lookup(ctx.catalog.spells, options.word ?? "") as SpellDef;
        const slot = tools.slotFor(c, held.level) ?? held.level;
        if (c.character !== null) tools.play(c, { type: "spend_slot", level: slot });
        // "If you cast this spell again, the effect of another Contingency spell on you ends."
        tools.endMarks(e.marks.filter((x) => x.kind === "contingent" && x.on === c.id));
        e.marks.push({
          kind: "contingent",
          label: spell.name,
          by: c.id,
          on: c.id,
          ends: null,
          concentration: false,
          damage: null,
          word: held.id,
          kept: { slot_level: slot, round: e.round },
        });
        break;
      }
      case "simulacrum":
        for (const t of targets) tools.copy(c, t, spell.name);
        break;
      case "magic_jar":
        e.marks = e.marks.filter(
          (x) => !(x.kind === "kept" && x.by === c.id && x.label === spell.name),
        );
        if (!c.position) break;
        e.marks.push({
          kind: "kept",
          label: spell.name,
          by: c.id,
          on: c.id,
          ends: null,
          concentration: false,
          damage: null,
          kept: {
            slot_level: r.slot_level ?? 6,
            round: e.round,
            point: { ...c.position },
            saved: [],
          },
        });
        tools.sendAway(c, c, spell.name);
        break;
      default:
    }
  };

  /** The Hit Points of Conjure Celestial's Healing Light, rolled once for everyone it shines on. */
  const lightHeals = (c: C, spell: SpellDef, slot: number): number => {
    const heals = spell.mechanics?.zone?.heals;
    if (!heals) return 0;
    const bonus = Math.max(0, ...tools.view(c.id).spellcasting.map((x) => x.modifier));
    const count = Number(heals.dice.split("d")[0]) + slot - spell.level;
    const sides = heals.dice.split("d")[1];
    return rollDamage([{ dice: `${count}d${sides}`, bonus, type: "healing" }], { rng }).total;
  };
  const soothe = (t: C, amount: number, label: string) => {
    if (tools.outOfFight(t) || amount <= 0) return;
    tools.applyTo(t, [{ type: "heal", amount }]);
    notes.push(message("spell.restores", { name: t.name, amount, spell: label }));
  };

  // --- areas that last ---------------------------------------------------------------------------

  /** The squares on the map in a rectangle. */
  const rectangle = (x0: number, y0: number, x1: number, y1: number): GridPoint[] => {
    const out: GridPoint[] = [];
    for (let y = Math.max(0, y0); y < y1; y++) {
      if (tools.offMap({ x: Math.max(0, x0), y })) break;
      for (let x = Math.max(0, x0); x < x1; x++) {
        if (tools.offMap({ x, y })) break;
        out.push({ x, y });
      }
    }
    return out;
  };
  /** The lines around a square of `size` squares, whose top left corner is `at`. */
  const box = ({ x, y }: GridPoint, size: number) => {
    const corners = [
      { x, y },
      { x: x + size, y },
      { x: x + size, y: y + size },
      { x, y: y + size },
    ];
    return corners.map((from, i) => ({ from, to: corners[(i + 1) % 4] as GridPoint }));
  };

  /** A tsunami's squares: 300 feet wide and 50 feet thick, with `at` in its middle. */
  const wave = (at: GridPoint, way: GridPoint): GridPoint[] =>
    way.x
      ? rectangle(at.x - 5, at.y - 30, at.x + 5, at.y + 30)
      : rectangle(at.x - 30, at.y - 5, at.x + 30, at.y + 5);

  /** What an area of one of these spells is like, once it is there. */
  const zoneMade = (
    c: C,
    spell: SpellDef,
    z: Zone,
    slot: number,
    options: HighestOptions,
  ): void => {
    const m = spell.mechanics;
    const zone = m?.zone;
    if (!m) return;
    const above = Math.max(0, slot - spell.level);
    if (m.unique) z.unique = m.unique;
    if (options.choice && m.unique) z.choice = options.choice;
    if (zone?.shields_from) z.shields_from = zone.shields_from + above;
    if (zone?.antimagic) z.antimagic = true;
    if (zone?.heals) {
      z.heals = true;
      // "A creature can be affected by this spell only once per turn."
      z.saved = [...z.saved, ...(options.soothed ?? [])];
    }
    if (zone?.hurts_types) {
      z.no_save = true;
      z.only_types = zone.hurts_types
        .filter((x) => options.creature_types?.includes(x))
        .map((x) => x.toLowerCase());
    }
    if (z.aura?.modifier.radiates === "spell_dc")
      z.aura.modifier.radiates = tools.spellDc(c, spell);
    if (m.unique === "forcecage" && z.point) {
      const size = options.word === "box" ? 2 : 4;
      z.choice = options.word;
      z.area = { ...z.area, size: size * 5 };
      if (options.word === "box") z.segments = box(z.point, size);
      const squares = new Set(
        rectangle(z.point.x, z.point.y, z.point.x + size, z.point.y + size).map(key),
      );
      const out = (t: C, at: GridPoint) => {
        const wide = tools.spaceOf(t);
        for (let i = 0; i < wide * wide; i++)
          if (squares.has(key({ x: at.x + (i % wide), y: at.y + Math.floor(i / wide) })))
            return false;
        return true;
      };
      for (const t of e.combatants) {
        if (!t.position || tools.outOfFight(t)) continue;
        if (!tools.standsIn(squares, t) || tools.standsIn(squares, t, true)) continue;
        const to = tools.nearestPlace(t, 60, (at) => out(t, at));
        if (to) tools.putAt(t, { ...to, altitude: t.altitude });
      }
    }
    if (m.unique === "storm" && z.point) {
      const { x, y } = z.point;
      z.count = 1;
      // "spreading to a radius of 300 feet": the squares whose middle is that near.
      z.squares = rectangle(
        Math.floor(x) - 60,
        Math.floor(y) - 60,
        Math.ceil(x) + 60,
        Math.ceil(y) + 60,
      ).filter((at) => Math.hypot(at.x + 0.5 - x, at.y + 0.5 - y) <= 60);
    }
    if (zone?.hurts_types && c.position) {
      const { x, y } = c.position;
      z.squares = rectangle(x - 20, y - 20, x + 20, y + 20);
    }
    if (m.unique === "earthquake" || m.unique === "delayed_blast") z.count = 0;
    if (m.unique === "tsunami" && z.point && c.position) {
      const [dx, dy] = [z.point.x - c.position.x, z.point.y - c.position.y];
      z.way =
        Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) };
      z.point = { x: Math.floor(z.point.x), y: Math.floor(z.point.y) };
      z.squares = wave(z.point, z.way);
      z.count = 0;
      for (const t of caught(z, slot)) wash(c, z, t, "6d10", true);
    }
    if (m.unique === "prismatic_wall") {
      // "The wall sheds Bright Light within 100 feet and Dim Light for an additional 100 feet."
      z.light = { bright: 100, dim: 100 };
      z.unaffected = [
        ...new Set([
          ...z.unaffected,
          c.id,
          ...e.combatants.filter((x) => tools.allied(x.id, c)).map((x) => x.id),
        ]),
      ];
    }
  };

  const wash = (c: C, z: Zone, t: C, text: string, half: boolean) => {
    if (z.saved.includes(t.id) || tools.outOfFight(t)) return;
    z.saved.push(t.id);
    const damage = [{ dice: text, bonus: 0, type: "bludgeoning" }];
    tools.strike(
      c,
      t,
      {
        ability: "str",
        dc: z.save?.dc ?? tools.spellDc(c, named(z.label) as SpellDef),
        half,
        damage,
      },
      z.label,
    );
  };

  /** Symbol's six effects (p. 167): the save, and what a failed one leaves for how many rounds. */
  const symbolStrikes = (c: C, z: Zone, t: C) => {
    const effect = SYMBOLS[z.choice ?? "death"];
    if (!effect || z.saved.includes(t.id) || tools.outOfFight(t)) return;
    z.saved.push(t.id);
    const { ability, condition, rounds } = effect;
    if (condition && tools.conditionsOf(t).has(condition)) return;
    const dc = z.save?.dc ?? 10;
    const damage = z.choice === "death" ? [{ dice: "10d10", bonus: 0, type: "necrotic" }] : [];
    const against = condition ? [condition] : [];
    const hit = tools.strike(c, t, { ability, dc, half: true, damage, against }, z.label);
    if (!hit || !failed(hit) || tools.outOfFight(t)) return;
    if (z.choice === "discord") {
      const modifier = ModifierSchema.parse({ rolls: ["attack", "check"], mode: "disadvantage" });
      tools.addModifiers(t, c.id, z.label, [{ modifier, ends: starts(c, rounds) }], false);
    }
    if (!condition) return;
    const given = give(c, t, [condition], z.label, {
      ends: starts(c, rounds),
      ...(z.choice === "sleep" ? { ends_on: ["damage" as const], wakes: true } : {}),
    });
    if (z.choice !== "fear" || !given.length) return;
    const modifier = ModifierSchema.parse({ flees: true });
    tools.addModifiers(t, c.id, z.label, [{ modifier, ends: starts(c, rounds) }], false);
  };

  /** An area of one of these spells that does its own thing to whoever sets it off. */
  const strikesZone = (z: Zone, all: readonly string[], why: Message): boolean => {
    const c = byId(z.by);
    const spell = lookup(ctx.catalog.spells, z.spell);
    if (!c || !spell) return false;
    const ids = all.filter((id) => !spared(z, tools.find(id)));
    if (z.heals && ids.length) {
      const seen = ids.filter((id) => !z.saved.includes(id) && tools.canSee(c, tools.find(id)));
      const friends = seen.filter((id) => id === c.id || tools.allied(id, c));
      const amount = friends.length ? lightHeals(c, spell, z.level ?? spell.level) : 0;
      for (const id of friends) {
        const t = tools.find(id);
        const { hp, max_hp } = tools.view(id);
        if (hp >= max_hp) continue;
        z.saved.push(id);
        soothe(t, amount, z.label);
      }
      const foes = seen.filter((id) => !friends.includes(id));
      if (foes.length) tools.zoneSave({ ...z, heals: undefined, saved: z.saved }, foes, why);
      return true;
    }
    if (z.unique === "symbol") {
      if (z.count === undefined) {
        const set = ids.map(tools.find).find((t) => t !== c && !tools.allied(t.id, c));
        if (!set) return true;
        notes.push(message("zone.bursts", { label: z.label, name: set.name }));
        z.count = 0;
        z.area = { ...z.area, shape: "sphere", size: 60 };
        z.triggers = ["enter", "end_turn"];
        z.light = "dim";
        z.ends = starts(c, 100);
        for (const t of caught(z)) symbolStrikes(c, z, t);
      } else for (const id of ids) symbolStrikes(c, z, tools.find(id));
      return true;
    }
    if (z.unique === "reverse_gravity") {
      for (const t of ids.map(tools.find)) {
        if (e.marks.some((m) => m.on === t.id && m.by === c.id && m.label === z.label)) continue;
        const hit = tools.beside(t)
          ? tools.strike(c, t, { ability: "dex", dc: z.save?.dc ?? 10 }, z.label)
          : undefined;
        lift(c, spell, t, hit?.save?.success === true);
      }
      return true;
    }
    if (z.unique === "tsunami" || z.unique === "storm" || z.unique === "earthquake") return true;
    return false;
  };

  /** A bead of Delayed Blast Fireball goes off, whatever ended the spell. */
  const zoneEnds = (z: Zone): void => {
    if (z.unique !== "delayed_blast") return;
    const damage = z.damage.map((d) => {
      const [count, sides] = (d.dice ?? "0d6").split("d");
      return { ...d, dice: `${Number(count) + (z.count ?? 0)}d${sides}` };
    });
    const blast: Zone = { ...z, unique: undefined, saved: [], damage };
    notes.push(message("spell.bead", { label: z.label }));
    tools.zoneSave(blast, tools.inZone(blast), message("why.stands_in_burst"));
  };

  // --- turns -------------------------------------------------------------------------------------

  const stormTurn = (c: C, z: Zone) => {
    z.count = (z.count ?? 1) + 1;
    const under = caught(z);
    const all = (text: string, type: string) => {
      const { total } = rollDamage([{ dice: text, bonus: 0, type }], { rng });
      tools.together(() => {
        for (const t of under)
          if (!tools.outOfFight(t)) tools.hurt(c, t, [{ amount: total, type }], z.label);
      });
    };
    notes.push(message("spell.storm", { label: z.label, turn: Math.min(5, z.count) }));
    if (z.count === 2) all("4d6", "acid");
    else if (z.count === 3) {
      const damage = [{ dice: "10d6", bonus: 0, type: "lightning" }];
      const foes = under.filter((t) => t !== c && !tools.allied(t.id, c)).slice(0, 6);
      for (const t of foes) {
        if (tools.outOfFight(t)) continue;
        tools.strike(c, t, { ability: "dex", dc: z.save?.dc ?? 10, half: true, damage }, z.label);
      }
    } else if (z.count === 4) all("2d6", "bludgeoning");
    else {
      z.difficult = true;
      z.obscures = "heavy";
      // "strong wind blows through the area", which disperses gas and vapor.
      z.gusts = true;
      all("1d6", "cold");
    }
  };

  const waveTurn = (c: C, z: Zone) => {
    if (!z.way || !z.point) return;
    const { way } = z;
    const was = tools.inZone(z).map(tools.find);
    z.count = (z.count ?? 0) + 1;
    z.point = { x: z.point.x + way.x * 10, y: z.point.y + way.y * 10 };
    z.squares = wave(z.point, way);
    notes.push(message("zone.drifts", { label: z.label, feet: 50 }));
    // The farthest first, so that nobody is in the way of someone the water carries along.
    was.sort(
      (a, b) =>
        ((b.position?.x ?? 0) - (a.position?.x ?? 0)) * way.x +
        ((b.position?.y ?? 0) - (a.position?.y ?? 0)) * way.y,
    );
    for (const t of was) {
      if (!t.position || t.altitude > 0) continue;
      let to = t.position;
      for (let i = 0; i < 10; i++) {
        const next = { x: to.x + way.x, y: to.y + way.y };
        if (tools.offMap(next) || !tools.isFree(t, { ...next, altitude: 0 })) break;
        to = next;
      }
      if (key(to) !== key(t.position)) tools.putAt(t, { ...to, altitude: 0 });
    }
    z.saved = [];
    const huge = (t: C) => tools.sizeOf(t) !== "gargantuan";
    // 50 feet lower and 1d10 less after each turn: there is water left for a sixth, without damage.
    const count = 6 - z.count;
    if (count > 0) for (const t of caught(z)) if (huge(t)) wash(c, z, t, `${count}d10`, false);
  };

  const closeTo = (z: Zone, c: C) => (tools.feetToZone(c, z) ?? Number.POSITIVE_INFINITY) <= 20;
  /** Prismatic Wall (p. 155): Blinded for 1 minute, for whoever sees it from within 20 feet. */
  const dazzle = (z: Zone, c: C): void => {
    const by = byId(z.by);
    if (!by || tools.outOfFight(c) || z.unaffected.includes(c.id)) return;
    if (tools.conditionsOf(c).has("blinded") || !tools.seesWall(z, c)) return;
    const dc = z.save?.dc ?? tools.spellDc(by, lookup(ctx.catalog.spells, z.spell) as SpellDef);
    const hit = tools.strike(by, c, { ability: "con", dc, against: ["blinded"] }, z.label);
    if (hit && failed(hit)) give(by, c, ["blinded"], z.label, { ends: starts(by, 10) });
  };

  const turnStarts = (c: C): void => {
    climbs(c);
    for (const { modifier: m } of e.marks.filter((x) => x.on === c.id)) {
      // Regenerate (p. 158): "the target regains 1 Hit Point at the start of each of its turns".
      const { hp, max_hp } = tools.view(c.id);
      if (m?.regenerates && hp < max_hp && !tools.outOfFight(c))
        tools.applyTo(c, [{ type: "heal", amount: m.regenerates }]);
    }
    for (const z of e.zones.filter((x) => x.by === c.id)) {
      if (z.unique === "storm") stormTurn(c, z);
      if (z.unique === "tsunami") waveTurn(c, z);
    }
    for (const z of [...e.zones]) {
      const by = byId(z.by);
      if (!by || tools.outOfFight(c) || z.unaffected.includes(c.id)) continue;
      if (z.unique === "tsunami" && tools.inZone(z).includes(c.id) && c.altitude <= 0) {
        // "the creature must succeed on a Strength (Athletics) check against your spell save DC to
        // move at all" (p. 171).
        const { skills, ability_checks } = tools.view(c.id);
        const d20 = dice("1d20", `${z.label} (Athletics)`, c);
        if (d20 + (skills.athletics ?? ability_checks.str) < (z.save?.dc ?? 10)) {
          const modifier = ModifierSchema.parse({ speed_zero: true });
          const ends = { at: "end" as const, of: c.id, count: 1, skip_current: false };
          tools.addModifiers(c, z.by, z.label, [{ modifier, ends }], false);
        }
      }
      if (z.unique === "prismatic_wall" && closeTo(z, c)) dazzle(z, c);
    }
  };

  const turnEnds = (c: C): void => {
    for (const z of e.zones.filter((x) => x.by === c.id)) {
      if (z.unique === "delayed_blast") z.count = (z.count ?? 0) + 1;
      if (z.unique !== "earthquake") continue;
      for (const t of caught(z)) {
        if (t.altitude > 0) continue;
        const hit = tools.strike(c, t, { ability: "dex", dc: z.save?.dc ?? 10 }, z.label);
        if (hit && failed(hit)) topple(t, z.label);
      }
      if (!z.count) fissures(c, z);
      z.count = (z.count ?? 0) + 1;
    }
  };

  /** Holy Aura: a Fiend or an Undead that hits someone in it. */
  const blinds = (c: C, t: C, dc: number, label: string): void => {
    if (tools.conditionsOf(t).has("blinded")) return;
    const hit = tools.strike(c, t, { ability: "con", dc, against: ["blinded"] }, label);
    // "until the end of its next turn", when it is hit on this one too.
    const skip_current = tools.current()?.id === t.id;
    if (hit && failed(hit))
      give(c, t, ["blinded"], label, { ends: { at: "end", of: t.id, count: 1, skip_current } });
  };
  /** Wall of Ice: whoever it cuts through as it appears. */
  const freezes = (
    c: C,
    t: C,
    save: NonNullable<NonNullable<SpellDef["mechanics"]>["save"]>,
    r: SpellCastResult,
  ): void => {
    if (tools.outOfFight(t)) return;
    const dc = r.save_dc ?? 10;
    const half = save.on_success === "half";
    tools.strike(c, t, { ability: save.ability, dc, half, damage: r.damage_parts }, r.spell);
  };

  /** What was only waiting for its caster's next turn. */
  const marksOver = (marks: readonly SpellMark[]): void => {
    for (const m of marks) {
      const c = byId(m.by);
      const t = byId(m.on);
      if (!c || !t) continue;
      if (m.kind === "violet" && !tools.outOfFight(t)) {
        const hit = tools.strike(c, t, { ability: "wis", dc: m.dc ?? 10 }, m.label);
        if (hit && failed(hit)) tools.goneForGood(t, m.label);
      }
      // A Wild Magic Surge's visitor goes home (P53).
      if (m.kind === "surge" && m.word === "visitor") tools.goneForGood(t, m.label);
      if (m.kind === "rising" && t.position && tools.outOfFight(t)) {
        t.dusted = true; // Its body is up and about: there is nobody to bring back.
        tools.bring(c, "zombie", t.position, m.label);
      }
    }
  };

  // --- after every action ------------------------------------------------------------------------

  /** What ended, or came into effect, because something changed. */
  const settle = (): boolean => {
    let any = false;
    // Prismatic Wall: "If another creature … moves within 20 feet of it".
    for (const z of e.zones.filter((x) => x.unique === "prismatic_wall")) {
      const close = e.combatants.filter((c) => c.position && closeTo(z, c) && tools.seesWall(z, c));
      const fresh = z.close ? close.filter((c) => !z.close?.includes(c.id)) : [];
      z.close = close.map((c) => c.id);
      for (const c of fresh) dazzle(z, c);
      any ||= fresh.length > 0;
    }
    for (const c of e.combatants) {
      // Simulacrum: "until it drops to 0 Hit Points, at which point it reverts to snow".
      if (!c.simulacrum || tools.outOfFight(c) || tools.view(c.id).hp > 0) continue;
      tools.goneForGood(c, "Simulacrum");
      any = true;
    }
    // Magic has taken it out of the fissure (Misty Step).
    const freed = e.marks.filter((m) => {
      const [t, at] = [byId(m.on), m.kept?.point];
      return !!m.modifier?.pit && !!at && (!t?.position || key(t.position) !== key(at));
    });
    if (freed.length) {
      e.marks = e.marks.filter((m) => !freed.includes(m));
      any = true;
    }
    for (const x of [...e.effects]) {
      // Eyebite (p. 129): "at least 60 feet away from you where it can't see you".
      if (x.condition !== "frightened" || x.label !== "Eyebite") continue;
      const [c, t] = [byId(x.source), byId(x.target)];
      if (!c || !t || tools.rangeApart(c, t) < 60 || tools.canSee(t, c)) continue;
      any = true;
      tools.endEffect(x, message("why.out_of_sight"));
      tools.endMarks(
        e.marks.filter((m) => m.on === t.id && m.by === c.id && m.label === x.label && m.modifier),
      );
    }
    for (const m of e.marks.filter(
      (x) => x.modifier?.upended || (x.modifier?.speed_zero && x.label === "Reverse Gravity"),
    )) {
      const t = byId(m.on);
      const z = e.zones.find((x) => x.by === m.by && x.label === m.label);
      const squares = z && tools.zoneSquares(z);
      if (!t || !squares || tools.standsIn(squares, t)) continue;
      tools.endMarks([m]);
      any = true;
    }
    // Magic Jar: "If the host body dies while you're in it … you make a Charisma saving throw
    // against your own spellcasting DC. On a success, you return to the container … Otherwise, you
    // die."
    for (const m of e.marks.filter((x) => x.kind === "kept" && x.kept?.host)) {
      const [c, host] = [byId(m.by), byId(m.kept?.host ?? null)];
      const spell = named(m.label);
      if (!c || !spell || !m.kept || (host && !tools.outOfFight(host))) continue;
      any = true;
      delete m.kept.host;
      const hit = tools.strike(
        undefined,
        c,
        { ability: "cha", dc: tools.spellDc(c, spell) },
        m.label,
      );
      if (hit && failed(hit)) tools.slay(c, m.label);
    }
    for (const m of e.marks.filter((x) => x.kind === "contingent")) {
      const c = byId(m.on);
      const spell = lookup(ctx.catalog.spells, m.word ?? "");
      if (!c || !spell || e.round === 0 || tools.outOfFight(c)) continue;
      const { hp, max_hp } = tools.view(c.id);
      if (2 * hp > max_hp) continue;
      any = true;
      e.marks = e.marks.filter((x) => x !== m);
      notes.push(message("spell.contingency", { name: c.name, spell: spell.name }));
      tools.castFreely(c, spell, [c.id], m.kept?.slot_level ?? spell.level);
    }
    return any;
  };

  /** Magic Jar: into the body of a Humanoid that the container is near enough to. */
  const possess = (c: C, spell: SpellDef, t: C, kept: NonNullable<SpellMark["kept"]>) => {
    kept.saved = kept.saved ?? [];
    const dc = tools.spellDc(c, spell);
    const hit = tools.strike(c, t, { ability: "cha", dc, against: ["possessed"] }, spell.name);
    if (!hit || !failed(hit)) {
      kept.saved.push(t.id);
      return;
    }
    kept.host = t.id;
    // Its body does what the caster wants. Any other way to be Charmed can't keep it from that.
    give(c, t, ["possessed"], spell.name, { controls: true });
  };

  /** Whether a spell of this level from `c` stops at a globe that `t` is in and `c` isn't. */
  const shielded = (c: C | undefined, t: C, level: number): Zone | undefined =>
    deadened(t) ??
    e.zones.find((z) => {
      if (!z.shields_from || level > z.shields_from) return false;
      const squares = tools.zoneSquares(z);
      return !!squares && tools.standsIn(squares, t) && !(c && tools.standsIn(squares, c));
    });
  /** The Antimagic Field that `c` is in, its caster always being in its own. */
  const deadened = (c: C): Zone | undefined =>
    e.zones.find((z) => {
      if (!z.antimagic) return false;
      const squares = tools.zoneSquares(z);
      return z.by === c.id || (!!squares && tools.standsIn(squares, c));
    });
  /**
   * Antimagic Field (p. 109): ongoing spells "are suppressed in the area". What lasts on a creature
   * is put aside while it is in there, its duration running on, and is there again once it is out.
   */
  const suppress = (): boolean => {
    if (!e.zones.some((z) => z.antimagic) && !e.combatants.some((c) => c.suppressed)) return false;
    let any = false;
    for (const c of e.combatants) {
      const inside = !!deadened(c);
      const aside = c.suppressed;
      if (inside) {
        const effects = e.effects.filter((x) => x.target === c.id && x.level !== undefined);
        const marks = e.marks.filter(
          (x) =>
            x.on === c.id &&
            x.level !== undefined &&
            !x.aura &&
            (x.modifier || x.kind === "shaped") &&
            !c.away,
        );
        const lasting = tools.lastingOn(c);
        if (!effects.length && !marks.length && !lasting.length) continue;
        any = true;
        // A form that a spell gave it goes, and comes back with what is left of its Temporary Hit
        // Points; so does what lasts for hours (Mage Armor, Aid).
        const shape = marks.some((x) => x.kind === "shaped") ? tools.unshape(c) : null;
        for (const x of lasting) tools.play(c, { type: "remove_lasting", spell: x.spell });
        c.suppressed = {
          ...aside,
          effects: [...(aside?.effects ?? []), ...effects],
          marks: [...(aside?.marks ?? []), ...marks],
          ...(shape ? { shape } : {}),
          ...(lasting.length ? { lasting: [...(aside?.lasting ?? []), ...lasting] } : {}),
        };
        e.effects = e.effects.filter((x) => !effects.includes(x));
        e.marks = e.marks.filter((x) => !marks.includes(x));
        for (const x of effects) {
          if (e.effects.some((y) => y.target === c.id && y.condition === x.condition)) continue;
          tools.sheds(c, x.condition);
        }
        notes.push(message("spell.suppressed", { name: c.name }));
      } else if (aside) {
        delete c.suppressed;
        any = true;
        // What needs Concentration is over if its caster has let go of it meanwhile.
        const goes = (by: string | null, label: string, needs?: boolean) => {
          const source = byId(by);
          return !needs || (!!source && tools.concentrationOf(source) === label);
        };
        for (const x of aside.effects) {
          if (!goes(x.source, x.held_by ?? x.label, x.concentration)) continue;
          tools.applyTo(c, [{ type: "add_condition", condition: x.condition }]);
          e.effects.push(x);
        }
        const back = aside.marks.filter((x) => goes(x.by, x.label, x.concentration));
        e.marks.push(...back);
        if (aside.shape && back.some((x) => x.kind === "shaped") && !tools.outOfFight(c))
          tools.reshape(c, aside.shape);
        for (const x of tools.outOfFight(c) ? [] : (aside.lasting ?? []))
          tools.play(c, { type: "add_lasting", ...x, back: true });
      }
    }
    return any;
  };

  return {
    refusal,
    cast,
    zoneMade,
    strikesZone,
    zoneEnds,
    turnStarts,
    turnEnds,
    blinds,
    freezes,
    marksOver,
    settle,
    possess,
    shielded,
    deadened,
    suppress,
  };
}

/** Symbol (p. 167): the save, the condition on a failed one, and its rounds. */
export const SYMBOLS: Readonly<
  Record<string, { ability: Ability; condition?: string; rounds: number }>
> = {
  death: { ability: "con", rounds: 0 },
  discord: { ability: "wis", rounds: 10 },
  fear: { ability: "wis", condition: "frightened", rounds: 10 },
  pain: { ability: "con", condition: "incapacitated", rounds: 10 },
  sleep: { ability: "wis", condition: "unconscious", rounds: 100 },
  stunning: { ability: "wis", condition: "stunned", rounds: 10 },
};

/** Whether Contingency can hold it: it does something to its caster, with nothing more to choose. */
export function canBeContingent(spell: SpellDef): boolean {
  const m = spell.mechanics;
  if (!m || m.attack || m.save || m.damage.length || m.area || m.wall || m.summon || m.force)
    return false;
  if (
    m.teleports ||
    m.forms ||
    m.choices ||
    m.choose_ability ||
    m.consumes ||
    m.creates ||
    m.wielded
  )
    return false;
  if (m.damage_types.length || m.weapon_bonus || m.removes || m.dispels || m.counters || m.unique)
    return false;
  return !!(m.modifiers?.length || m.grants || m.heal || m.temp_hp || m.lasts);
}
