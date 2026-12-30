/**
 * What monsters' special abilities do (P31, our addition; `MonsterEffectSchema`): what a hit or a
 * failed save leaves on a creature, where it is meanwhile (swallowed, attached), how it ends, and
 * what follows from the damage of a turn (letting out what it swallowed, a Hydra's heads, a Troll's
 * limbs). `monsterEffects` gets the encounter's own tools from `applyEncounterAction`.
 */

import { lookup } from "../content/catalog";
import type { ABILITIES, Modifier, MonsterEffect, MonsterTargets } from "../models/content";
import type {
  EffectEnd,
  Encounter,
  EncounterCombatant,
  EncounterEffect,
  SpellMark,
} from "../models/encounter";
import type { Message } from "../models/messages";
import type { PlayAction } from "../models/state";
import type { GridPoint } from "../rules/areas";
import { threatens } from "../rules/casting";
import { type Combatant, type Decide, rollSavingThrow, type SaveResult } from "../rules/combatant";
import { type DamagePart, rollDamage } from "../rules/damage";
import { roll } from "../rules/dice";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { Rng } from "../rules/rng";
import type { AttackLine } from "../rules/sheet";
import type { EncounterContext } from "./encounter";
import type { Harm } from "./subclasses-mirage";

type C = EncounterCombatant;

const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
/** Rounds in a minute, ten, an hour and a day. */
const ROUNDS: Record<string, number> = { minute: 10, ten_minutes: 100, hour: 600, day: 14_400 };

/** The effect that keeps two creatures in one place (Swallow, a stirge's bite), if one does. */
export const placeOf = (e: Encounter, a: string, b: string): EncounterEffect | undefined =>
  e.effects.find(
    (x) => x.place && ((x.target === a && x.source === b) || (x.target === b && x.source === a)),
  );

/** Whose insides a creature is in, when others can't reach it there. */
export const insideOf = (e: Encounter, id: string): string | null =>
  e.effects.find((x) => x.target === id && x.place === "inside")?.source ?? null;

/**
 * Whether the two can't reach each other at all: one is inside something that the other isn't in
 * (Total Cover), or on another plane.
 */
export function swallowedApart(e: Encounter, a: string, b: string): boolean {
  const away = (id: string) => e.combatants.find((x) => x.id === id)?.ethereal === true;
  if (away(a) !== away(b)) return true;
  // "The ghost can't be targeted by any attack, spell, or other effect" while in a body.
  // And it makes its attacks with that body, so not against it.
  if (
    e.effects.some(
      (z) =>
        z.place === "possessing" &&
        [a, b].includes(z.source ?? "") &&
        (z.source === b || z.target === b),
    )
  )
    return true;
  // Total Cover inside an item, and nothing it could reach from there (Nestle; P38).
  if (a !== b && (nestledIn(e, a) || nestledIn(e, b))) return true;
  // Its own jaws are outside its stomach too.
  if (e.effects.some((z) => z.target === b && z.source === a && z.condition === "swallowed"))
    return true;
  const [x, y] = [insideOf(e, a), insideOf(e, b)];
  return x !== y && x !== b && y !== a;
}

/** An effect that takes its source along with its target, not the other way round. */
export const hangsOn = (x: EncounterEffect): boolean =>
  x.place === "attached" || x.place === "possessing";

/** The magic item that a creature has nestled in, and who carries it (Nestle; P38). */
export const nestledIn = (e: Encounter, id: string): EncounterEffect | undefined =>
  e.effects.find((x) => x.source === id && x.condition === "nestled");

/** Whether a creature hangs on to another one, whose space it shares. */
export const attachedTo = (e: Encounter, id: string): string | null =>
  e.effects.find((x) => x.source === id && hangsOn(x))?.target ?? null;

/** The creatures of an ability (by name) that a creature holds. */
export const heldBy = (e: Encounter, id: string, label: string): EncounterEffect[] =>
  e.effects.filter((x) => x.source === id && x.label === label && !x.tied_to);

/** Feet a creature has just moved straight toward another, by the squares it went over. */
export function chargedFeet(
  run: readonly { x: number; y: number }[],
  size: number,
  target: { x: number; y: number },
  targetSize: number,
): number {
  const end = run[run.length - 1];
  if (!end || run.length < 2) return 0;
  const middle = (p: { x: number; y: number }, n: number) => ({ x: p.x + n / 2, y: p.y + n / 2 });
  const [at, to] = [middle(end, size), middle(target, targetSize)];
  let best = 0;
  for (let i = run.length - 2; i >= 0; i--) {
    const from = middle(run[i] as { x: number; y: number }, size);
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const long = Math.hypot(dx, dy);
    if (!long) break;
    const off = (p: { x: number; y: number }) =>
      Math.abs(dx * (p.y - from.y) - dy * (p.x - from.x)) / long;
    // Every square it went over lies on the line to the target, as near as squares allow, and it
    // got nearer with each.
    const passed = run.slice(i, -1).map((p) => middle(p, size));
    const wide = Math.max(0.75, (size + targetSize) / 4);
    if (off(at) > wide || passed.some((p) => off(p) > 0.75)) break;
    const far = (p: { x: number; y: number }) =>
      Math.max(Math.abs(to.x - p.x), Math.abs(to.y - p.y));
    if (far(from) <= far(middle(run[i + 1] as { x: number; y: number }, size))) break;
    best = (run.length - 1 - i) * 5;
  }
  return best;
}

export interface MonsterTools {
  readonly e: Encounter;
  readonly ctx: EncounterContext;
  readonly rng: Rng;
  readonly decide: Decide;
  readonly notes: Message[];
  find(id: string): C;
  /** Damage of `by` to `t` that comes with a saving throw (Inked Debts). */
  bySave(by: C | null | undefined, t: C, label: string, what: () => void): void;
  /** What kills `t`, whatever its Hit Points (The Lamp Goes Dark). */
  outright(t: C, what: () => void): void;
  /** No Harm Done (Mirage Walker): `t` has failed its save, and suffers nothing after all. */
  spared(t: C, harm: Harm): boolean;
  current(): C | null | undefined;
  view(id: string): Combatant;
  sizeOf(c: C): string;
  typesOf(c: C): readonly string[];
  spaceOf(c: C): number;
  conditionsOf(c: C): Set<string>;
  outOfFight(c: C): boolean;
  canSee(a: C, b: C): boolean;
  seesSpace(a: C, b: C): boolean;
  /** Whether `b` can hear what `a` says. */
  canHear(a: C, b: C): boolean;
  /** Whether no sound can be made where `c` would stand at this point (Silence). */
  hushedAt(c: C, point: GridPoint): boolean;
  feetApart(a: C, b: C): number | null;
  /** The feet between them for what has a range: infinite with one of them on another plane. */
  rangeApart(a: C, b: C): number;
  applyTo(c: C, actions: readonly PlayAction[]): void;
  /** Runs what is one effect on several creatures, for whoever shields them all at once. */
  together<T>(run: () => T): T;
  play(c: C, action: PlayAction): void;
  /** Hit Points back, not by a spell. */
  mends(c: C, amount: number): void;
  /** Off to a demiplane by `label`, to come back within so many feet of `c`, where it wants (P33). */
  banish(c: C, t: C, label: string, within: number): void;
  /** So many Exhaustion levels. */
  tire(t: C, levels: number): void;
  addEffects(
    t: C,
    conditions: readonly string[],
    opts: Pick<EncounterEffect, "source" | "label" | "ends" | "concentration"> &
      Partial<EncounterEffect>,
  ): void;
  addModifiers(
    t: C,
    by: string,
    label: string,
    list: readonly { modifier: Modifier; ends: EffectEnd | null; tied?: boolean }[],
    concentration: boolean,
  ): void;
  endEffect(effect: EncounterEffect, why: Message): void;
  displace(t: C, from: C, feet: number, way: "push" | "pull"): number | null;
  /** Straight up to this altitude. */
  raise(t: C, altitude: number): void;
  putAt(c: C, to: AirPoint): void;
  /** Where `t` is in the space of `c`, which it shares, without getting in a third one's way. */
  placeWith(c: C, t: C, place: EncounterEffect["place"]): { x: number; y: number };
  /** Takes a condition off that it has itself, and says whether it did. */
  sheds(t: C, condition: string): boolean;
  /** Whether nothing keeps it from regaining Hit Points. */
  canHeal(t: C): boolean;
  /** Why it can't stand there: a wall, or someone else. */
  isFree(c: C, to: AirPoint): boolean;
  spendLegendaryResistance(c: C, save: SaveResult | null): void;
  saveText(save: SaveResult): Message;
  dealt(parts: readonly { amount: number; type: string | null }[]): Message[];
  abilityScore(c: C, ability: (typeof ABILITIES)[number]): number;
  /** A character's wound that rests don't heal (Gray Wound; P38). */
  woundOf(c: C): { name: string; dc: number } | undefined;
  /** Its Hit Point maximum "can't be reduced" (Aura of Life). */
  keepsMaximum(c: C): boolean;
  concentrate(c: C, label: string): void;
  exhaustion(c: C): number;
  breathesWater(c: C): boolean;
  /** It "can't suffocate or drown" (a half-lamp's Half-Dead). */
  neverSuffocates(c: C): boolean;
  /** A melee attack that it makes at once against whoever is near it. */
  lashOut(c: C, why: string): void;
  /** The nonmagical armor it wears; with `metal`, only when it's of metal. */
  armorOf(c: C, metal?: boolean): { id: string; name: string; base: number } | null;
  /** The attack of a nonmagical metal weapon it has, if there is one. */
  rustable(c: C): string | null;
  /** `t`'s view for a save that `c` forces: Holy Ward and its like count. */
  guarded(c: C, t: C): Combatant;
  /** Conditions that `t` can't get from `c` (Protection from Evil and Good). */
  prevented(c: C, t: C): readonly string[];
}

/** What it all comes from: a hit or a save against `label`. */
export interface EffectCause {
  readonly label: string;
  /** Feet that the attack or the ability reaches: how far a grapple holds. */
  readonly reach?: number;
  readonly advantage?: boolean;
  readonly charged?: number;
  /** Damage the target took from it, by type, and whether that put it at 0 Hit Points. */
  readonly taken?: Readonly<Record<string, number>>;
  readonly dropped?: boolean;
  /** The save that failed. */
  readonly save?: SaveResult | null;
  /** The save's ability and DC, for repeats. */
  readonly against?: { ability: (typeof ABILITIES)[number]; dc: number };
}

export function monsterEffects(tools: MonsterTools) {
  const { e, ctx, rng, notes } = tools;
  const conditionName = (id: string) => lookup(ctx.catalog.conditions, id)?.name ?? id;

  /** Whether a creature is one of these types: a species counts ("isn't an Undead or elf"). */
  const isOneOf = (t: C, types: readonly string[]) => {
    const own = tools.typesOf(t).map((x) => x.toLowerCase());
    return types.some((x) => own.includes(x.toLowerCase()));
  };
  const traitsOf = (t: C) =>
    t.monster === null ? undefined : lookup(ctx.catalog.monsters, t.monster)?.traits;
  const smallEnough = (t: C, most: string) =>
    SIZES.indexOf(tools.sizeOf(t)) <= SIZES.indexOf(most.toLowerCase());
  const immuneTo = (c: C, t: C, label: string) =>
    e.marks.some((m) => m.kind === "immune" && m.by === c.id && m.on === t.id && m.label === label);

  /** Why `t` can't be a target of `c`'s ability `label`, or `null`. */
  const misfit = (c: C, t: C, rule: MonsterTargets | undefined, label: string): Message | null => {
    const no = (why: Parameters<typeof message>[0]) =>
      message(why, { name: t.name, by: c.name, label } as never) as Message;
    if (immuneTo(c, t, label)) return no("refusal.immune_to_ability");
    if (!rule) return null;
    // "demons succeed automatically"
    if (rule.safe && isOneOf(t, rule.safe)) return no("refusal.wrong_type_for");
    if (rule.max_size && !smallEnough(t, rule.max_size)) return no("refusal.too_large_for");
    if (rule.types && !isOneOf(t, rule.types)) return no("refusal.wrong_type_for");
    if (rule.not_types && isOneOf(t, rule.not_types)) return no("refusal.wrong_type_for");
    if (rule.conditions) {
      const has = tools.conditionsOf(t);
      const own = (id: string) =>
        e.effects.some((x) => x.target === t.id && x.source === c.id && x.condition === id);
      const charmed =
        rule.or_charmed !== undefined &&
        e.effects.some(
          (x) =>
            x.target === t.id &&
            x.source === c.id &&
            x.condition === "charmed" &&
            x.label === rule.or_charmed,
        );
      const fits = charmed || rule.conditions.some((id) => (rule.mine ? own(id) : has.has(id)));
      if (!fits) return no("refusal.lacks_condition_for");
    }
    if (
      rule.held_before &&
      !e.effects.some(
        (x) =>
          x.target === t.id &&
          x.source === c.id &&
          x.condition === "grappled" &&
          Number(x.id.replace("effect-", "")) < (c.turn_from ?? 0),
      )
    )
      return no("refusal.lacks_condition_for");
    if (rule.enemies && (t.id === c.id || t.side === c.side)) return no("refusal.enemies_only");
    if (rule.lacks && traitsOf(t)?.some((x) => x.attuned)) return no("refusal.attuned");
    if (rule.hears && !tools.canHear(c, t)) return no("refusal.must_hear_it");
    if (rule.sees && !tools.canSee(t, c)) return no("refusal.must_see_it");
    if (rule.seen && !tools.canSee(c, t)) return no("refusal.unseen_target");
    if (rule.down && tools.view(t.id).hp > 0) return no("refusal.must_be_down");
    if (rule.holds && heldBy(e, c.id, label).length >= rule.holds) return no("refusal.no_room_for");
    if (rule.metal && !tools.armorOf(t, true) && !tools.rustable(t))
      return no("refusal.lacks_metal_for");
    if (rule.unaffected && e.effects.some((x) => x.target === t.id && x.label === label))
      return no("refusal.already_affected");
    return null;
  };

  /** When something ends that `c` does to `t` now. */
  const endOf = (c: C, t: C, until: MonsterEffect["until"]): EffectEnd | null => {
    if (!until) return null;
    const now = tools.current()?.id;
    const at = (of: string, when: "start" | "end", count = 1): EffectEnd => ({
      at: when,
      of,
      count,
      skip_current: when === "end" && now === of,
    });
    if (until === "start_of_mine") return at(c.id, "start");
    if (until === "end_of_mine") return at(c.id, "end");
    if (until === "start_of_its") return at(t.id, "start");
    if (until === "end_of_its") return at(t.id, "end");
    if (until === "end_of_turn") {
      return { at: "end", of: now ?? t.id, count: 1, skip_current: false };
    }
    return at(c.id, "start", ROUNDS[until] ?? 10);
  };

  /** Part of a maximum goes, until a Long Rest. */
  const drain = (c: C, t: C, amount: number, label: string) => {
    if (amount <= 0 || tools.outOfFight(t) || tools.keepsMaximum(t)) return;
    if (t.monster === null) tools.play(t, { type: "drain", amount });
    else {
      const max = tools.view(t.id).max_hp;
      t.max_hp_lost = (t.max_hp_lost ?? 0) + Math.min(amount, Math.max(0, max - 1));
      if (t.hp !== null) t.hp = Math.min(t.hp, tools.view(t.id).max_hp);
    }
    notes.push(message("monster.drains", { name: t.name, amount, label, by: c.name }));
  };
  /** Its Hit Points go to 0 at once, or it dies outright. */
  const end = (t: C, how: "zero" | "dead" | "stable") => {
    if (tools.outOfFight(t)) return;
    const { hp, temp_hp, max_hp } = tools.view(t.id);
    if (how === "stable") {
      if (t.monster === null && hp === 0) tools.applyTo(t, [{ type: "stabilize" }]);
      return;
    }
    if (hp === 0 && t.monster !== null) return;
    const amount = hp + temp_hp + (how === "dead" ? max_hp : 0);
    if (how === "dead") notes.push(message("monster.slays", { name: t.name }));
    const ends = () => tools.applyTo(t, [{ type: "damage", amount }]);
    if (amount && how === "dead") tools.outright(t, ends);
    else if (amount) ends();
  };
  const corrode = (t: C, which: "armor" | "any", label: string) => {
    // "one nonmagical metal object—armor or a weapon" (Antennae); acid eats any armor.
    const armor = tools.armorOf(t, which === "any");
    const weapon = tools.rustable(t);
    if (!armor && !(which === "any" && weapon)) return;
    t.corroded ??= { armor: 0, weapons: {} };
    if (armor) {
      t.corroded.armor += 1;
      const left = armor.base - t.corroded.armor;
      notes.push(message("monster.corrodes", { name: t.name, item: armor.name, label }));
      if (left <= 10) {
        notes.push(message("monster.destroys", { name: t.name, item: armor.name }));
        t.corroded.armor = 0;
        if (t.monster === null) tools.play(t, { type: "remove_item", id: armor.id });
        else t.corroded.armor = armor.base - 10;
      }
      return;
    }
    if (!weapon) return;
    const worn = (t.corroded.weapons[weapon] ?? 0) + 1;
    t.corroded.weapons[weapon] = worn;
    notes.push(message("monster.corrodes", { name: t.name, item: weapon, label }));
    if (worn >= 5) notes.push(message("monster.destroys", { name: t.name, item: weapon }));
  };

  /** The nearest space to `around` that `t` fits in, within `feet` of it. */
  const nearestSpace = (t: C, around: C, feet: number): AirPoint | null => {
    if (!around.position) return null;
    const [size, own] = [tools.spaceOf(around), tools.spaceOf(t)];
    const { x, y } = around.position;
    const n = Math.max(1, Math.floor(feet / 5));
    const spots: { to: AirPoint; d: number }[] = [];
    for (let dx = -n - own + 1; dx <= size - 1 + n; dx++) {
      for (let dy = -n - own + 1; dy <= size - 1 + n; dy++) {
        const gap = (d: number) => (d < 0 ? -d - own + 1 : d >= size ? d - size + 1 : 0);
        const d = Math.max(gap(dx), gap(dy));
        const near = Math.hypot(dx + own / 2 - size / 2, dy + own / 2 - size / 2);
        spots.push({ to: { x: x + dx, y: y + dy, altitude: around.altitude }, d: d * 100 + near });
      }
    }
    spots.sort((a, b) => a.d - b.d);
    return spots.find(({ to }) => tools.isFree(t, to))?.to ?? null;
  };
  /** It leaves the space it shared: out of a swallower, or off its victim. */
  const comeOut = (effect: EncounterEffect) => {
    const t = e.combatants.find((x) => x.id === effect.target);
    const c = e.combatants.find((x) => x.id === effect.source);
    if (!t || !c) return;
    const [who, from] = hangsOn(effect) ? [c, t] : [t, c];
    if (tools.outOfFight(who) && who.monster !== null) return;
    // A corpse is in nobody's way: what it held can stay where it is.
    const to = nearestSpace(who, from, Math.max(5, effect.spits?.within ?? 5) + 15);
    if (to) tools.putAt(who, to);
    if (effect.place === "inside" && !tools.outOfFight(t))
      tools.applyTo(t, [{ type: "add_condition", condition: "prone" }]);
    if (!hangsOn(effect)) notes.push(message("monster.lets_out", { name: t.name, by: c.name }));
  };

  const harmOf = (
    c: C,
    t: C,
    x: NonNullable<MonsterEffect["turn_damage"]>,
    lets_out = false,
  ): EncounterEffect["harm"] => ({
    damage: x.damage.map((d) => ({
      dice: d.dice,
      bonus: d.dice === null ? d.average : d.bonus,
      type: d.type,
    })),
    at: x.at,
    of: x.of === "monster" ? c.id : t.id,
    ...(x.loses ? { loses: true } : {}),
    // "At the end of the frog's next turn", not of this one.
    ...(x.at === "end" && lets_out && tools.current()?.id === (x.of === "monster" ? c.id : t.id)
      ? { skip: true }
      : {}),
  });

  /** How much of what it can hold a creature takes: "one Large creature or up to two Medium or smaller" (Whelm). */
  const room = (t: C | undefined, x: MonsterEffect): number =>
    x.large_fills && t && !smallEnough(t, "medium") ? (x.holds ?? 1) : 1;
  /** Gives one effect's conditions, with what they carry. Returns whether the first one took. */
  const give = (c: C, t: C, x: MonsterEffect, cause: EffectCause): boolean => {
    const [first, ...rest] = x.conditions;
    const { label } = cause;
    if (!first) return true;
    if (tools.prevented(c, t).includes(first)) return false;
    const ends = endOf(c, t, x.until);
    const loses = x.turn_damage?.loses;
    // An infernal wound is there once, and so is a fire: a creature burns or it doesn't.
    const once = loses || first === "burning";
    if (once && e.effects.some((y) => y.target === t.id && y.condition === first)) return false;
    const old = e.effects.filter(
      (y) => y.target === t.id && y.source === c.id && y.label === label && y.condition === first,
    );
    if (x.only_one) {
      for (const y of heldBy(e, c.id, label).filter((z) => z.target !== t.id))
        tools.endEffect(y, message("why.released"));
    }
    if (first === "grappled" && old.length) return true;
    if (x.holds && !old.length) {
      const held = heldBy(e, c.id, label)
        .filter((y) => y.condition === first)
        .reduce(
          (sum, y) =>
            sum +
            room(
              e.combatants.find((z) => z.id === y.target),
              x,
            ),
          0,
        );
      // A Roper's destroyed tentacles are back on its next turn.
      const gone = e.marks.filter(
        (m) => m.kind === "severed" && m.by === c.id && m.label === label,
      );
      if (held + gone.length + room(t, x) > x.holds) return false;
    }
    tools.applyTo(t, [{ type: "add_condition", condition: first }]);
    if (!tools.conditionsOf(t).has(first)) return false;
    // The newest one counts: the same effect again only starts its time afresh.
    const gone = new Set(old.map((y) => y.id));
    const with_it = e.effects.filter((y) => gone.has(y.tied_to ?? ""));
    e.effects = e.effects.filter((y) => !gone.has(y.id) && !with_it.includes(y));
    for (const { condition } of with_it) {
      if (e.effects.some((y) => y.target === t.id && y.condition === condition)) continue;
      if (!rest.includes(condition)) tools.sheds(t, condition);
    }
    const id = `effect-${e.next_effect}`;
    const save = x.save ?? cause.against;
    if (x.concentrates) tools.concentrate(c, label);
    const base = {
      source: c.id,
      label,
      concentration: x.concentrates === true,
      ends: null as EffectEnd | null,
    };
    const on = tools.current()?.id === t.id;
    const lasting =
      x.marks.includes("no_healing") || (x.modifiers.length > 0 && (x.repeats || x.second));
    tools.addEffects(t, [first], {
      ...base,
      ends,
      ends_on: x.ends_on,
      escape_dc: x.escape_dc ?? null,
      ...(x.escape_dc ? { range: Math.max(5, cause.reach ?? 5) } : {}),
      ...(x.slippery ? { escape_hard: true } : {}),
      ...((x.repeats === "turn" || x.repeats === "turn_and_damage" || x.second) && save
        ? {
            repeat_save: {
              ability: save.ability,
              dc: save.dc,
              ...(x.second && on ? { too_soon: true } : {}),
            },
          }
        : {}),
      ...(x.repeats === "turn_and_damage" && save
        ? { repeat_on_damage: true, repeat_plain: true }
        : {}),
      ...(x.repeats === "damage" && save
        ? {
            repeat_save: { ...save, on_damage_only: true },
            repeat_on_damage: true,
            repeat_plain: true,
          }
        : {}),
      ...(x.second ? { second: x.second } : {}),
      ...(x.wakes ? { wakes: true } : {}),
      ...(x.turn_damage ? { harm: harmOf(c, t, x.turn_damage, x.lets_out) } : {}),
      ...(x.undo ? { undo: x.undo } : {}),
      ...(x.object ? { object: structuredClone(x.object) } : {}),
      ...(x.place ? { place: x.place } : {}),
      ...(x.spits ? { spits: x.spits } : {}),
      ...(x.lets_out ? { lets_out: true } : {}),
      ...(x.suffocates &&
      !tools.neverSuffocates(t) &&
      !(x.suffocates === "air" && tools.breathesWater(t))
        ? { suffocates: true }
        : {}),
      ...(x.lures ? { lures: true } : {}),
      ...(x.shares_damage ? { shares_damage: true } : {}),
      ...(x.becomes ? { becomes: x.becomes } : {}),
      ...(x.apart && rest.length ? { apart: true } : {}),
      ...(x.controls ? { controls: true } : {}),
      ...(x.others_hurt ? { repeat_spares: true } : {}),
      ...(lasting ? { with_marks: true } : {}),
    });
    if (!e.effects.some((y) => y.id === id)) return false;
    for (const condition of rest) {
      tools.applyTo(t, [{ type: "add_condition", condition }]);
      tools.addEffects(t, [condition], { ...base, tied_to: id });
    }
    notes.push(
      message("monster.gives", {
        name: t.name,
        conditions: x.conditions.map(conditionName),
        label,
      }),
    );
    if (x.place) {
      if (x.place === "inside") {
        // "which is no longer Grappled"
        for (const y of e.effects.filter(
          (z) => z.target === t.id && z.condition === "grappled" && z.id !== id,
        ))
          tools.endEffect(y, message("why.swallowed"));
      }
      const [who, by] = hangsOn({ place: x.place } as EncounterEffect) ? [c, t] : [t, c];
      if (by.position)
        tools.putAt(who, { ...tools.placeWith(by, who, x.place), altitude: by.altitude });
    }
    return true;
  };

  const markOf = (
    c: C,
    t: C,
    label: string,
    kind: SpellMark["kind"],
    ends: EffectEnd,
  ): SpellMark => ({
    kind,
    label,
    by: c.id,
    on: t.id,
    ends,
    damage: null,
  });

  /** Everything a hit or a failed save does to `t`, one after the other. */
  const apply = (c: C, t: C, list: readonly MonsterEffect[], cause: EffectCause): void => {
    const { label } = cause;
    const saves = new Map<string, SaveResult>();
    const escaped = new Set<string>();
    for (const x of list) {
      if (x.max_size && !smallEnough(t, x.max_size)) continue;
      if (x.types && !isOneOf(t, x.types)) continue;
      if (x.not_types && isOneOf(t, x.not_types)) continue;
      if (x.charge && (cause.charged ?? 0) < x.charge) continue;
      if (x.advantage && !cause.advantage) continue;
      if (x.drops && !cause.dropped) continue;
      if (x.once_a_turn) {
        const once = `once:${label}`;
        if (c.riders_used.includes(once)) continue;
        c.riders_used.push(once);
      }
      // The monster's own part of it doesn't need the target.
      if (x.own.length) {
        const ends = endOf(c, c, x.until);
        tools.addModifiers(
          c,
          c.id,
          label,
          x.own.map((modifier) => ({ modifier, ends })),
          false,
        );
      }
      // Ricochet (P38): the rest of its own turn's movement provokes nothing.
      if (x.slips_away && tools.current()?.id === c.id) c.disengaged = true;
      // Dace's Bite (P38): what it drank it keeps, whether the target lives or not.
      const drunk = x.feeds ? (cause.taken?.[x.feeds] ?? 0) : 0;
      const fed = Math.floor(drunk * (x.feeds_share ?? 1));
      if (fed > 0 && !tools.outOfFight(c)) {
        tools.mends(c, fed);
        notes.push(message("monster.feeds", { name: c.name, amount: fed }));
      }
      const down = t.monster !== null && tools.outOfFight(t);
      if (down && !x.drains) continue;
      // Gray Wound (P38): it matters for rests, so only for a character who hasn't got one yet.
      if (x.wounds && (t.character === null || tools.woundOf(t))) continue;
      if (x.save) {
        if (x.immune && immuneTo(c, t, label)) continue;
        const key = `${x.wounds?.name ?? ""} ${x.save.ability} ${x.save.dc}`;
        let save = saves.get(key);
        if (!save) {
          save = rollSavingThrow(tools.guarded(c, t), x.save.ability, x.save.dc, {
            rng,
            decide: tools.decide,
            why: x.wounds?.name ?? label,
            against: threatens(x),
          });
          saves.set(key, save);
          tools.spendLegendaryResistance(t, save);
          notes.push(message("monster.save", { name: t.name, label, save: tools.saveText(save) }));
        }
        if (save.success) {
          if (x.immune) immune(c, t, label);
          continue;
        }
        // No Harm Done (Mirage Walker): "it stops the poison, but the hit still deals its damage".
        if (escaped.has(key)) continue;
        const harm = {
          by: c,
          label,
          amount: x.damage.reduce((sum, d) => sum + d.average, 0),
          conditions: x.conditions.length,
        };
        if (tools.spared(t, harm)) {
          escaped.add(key);
          continue;
        }
        if (x.fails_by && save.total > save.dc - x.fails_by) continue;
      } else if (x.fails_by && (!cause.save || cause.save.total > cause.save.dc - x.fails_by))
        continue;
      const under = e.effects.some((y) => y.target === t.id && y.label === label && !y.tied_to);
      if (x.again_drains && under) {
        const { rolls: dice, total } = roll(x.again_drains, rng);
        rng.note?.({ kind: "chance", by: c.id, dice, total, why: label });
        drain(c, t, total, label);
        continue;
      }
      if (x.damage.length) {
        const parts: DamagePart[] = x.damage.map((d) => ({
          dice: d.dice,
          bonus: d.dice === null ? d.average : d.bonus,
          type: d.type,
        }));
        const instances = rollDamage(parts, { rng }).parts.map((p) => ({
          amount: p.total,
          type: p.type,
        }));
        notes.push(
          message("effect.turn_damage", { label, name: t.name, dealt: tools.dealt(instances) }),
        );
        const deals = () => tools.applyTo(t, [{ type: "damage", instances }]);
        if (x.save || cause.save) tools.bySave(c, t, label, deals);
        else deals();
      }
      // "the target becomes Stable, and it has the Poisoned condition": it has it at 0 Hit Points.
      const stays = x.kills === "stable" && t.monster === null;
      if (x.regains) {
        const { total: amount, rolls } = roll(x.regains, rng);
        rng.note?.({ kind: "item", by: c.id, dice: rolls, total: amount, why: label });
        tools.mends(c, amount);
        notes.push(message("monster.feeds", { name: c.name, amount }));
      }
      if (x.shields) {
        const missing = (y: C) => tools.view(y.id).hp / tools.view(y.id).max_hp;
        const near = e.combatants
          .filter((y) => y === c || (y.side === c.side && tools.canSee(c, y)))
          .filter((y) => (tools.feetApart(t, y) ?? 99) <= 10)
          .filter((y) => !tools.outOfFight(y))
          .sort((a, b) => missing(a) - missing(b));
        const { rolls: dice, total: amount } = roll(x.shields, rng);
        rng.note?.({ kind: "chance", by: c.id, dice, total: amount, why: label });
        const who = near.find((y) => tools.view(y.id).temp_hp < amount);
        if (who) {
          tools.applyTo(who, [{ type: "set_temp_hp", amount }]);
          notes.push(message("feature.temp_hp", { name: who.name, amount }));
        }
      }
      if (x.kills) {
        end(t, x.kills);
        if (tools.outOfFight(t) && !stays) continue;
      }
      if (x.drains) {
        const taken = cause.taken ?? {};
        const amount =
          x.drains === "all"
            ? Object.values(taken).reduce((a, b) => a + b, 0)
            : (taken[x.drains] ?? 0);
        drain(c, t, amount, label);
        if (x.heals && amount > 0 && !tools.outOfFight(c)) {
          tools.mends(c, amount);
          notes.push(message("monster.feeds", { name: c.name, amount }));
        }
      }
      if (tools.outOfFight(t) && !stays) continue;
      if (x.frees) {
        for (const y of e.effects.filter(
          (z) => z.target === t.id && z.source === c.id && z.condition === "grappled",
        ))
          tools.endEffect(y, message("why.released"));
      }
      if (x.weakens) {
        const { rolls: dice, total: amount } = roll(x.weakens.dice, rng);
        rng.note?.({ kind: "chance", by: c.id, dice, total: amount, why: label });
        const { ability } = x.weakens;
        notes.push(
          message("monster.weakens", {
            name: t.name,
            ability: message(`ability.${ability}`),
            amount,
          }),
        );
        if (tools.abilityScore(t, ability) - amount <= 0) {
          end(t, "dead");
          continue;
        }
        if (t.monster === null) tools.play(t, { type: "weaken", ability, amount });
        else
          t.ability_lost = {
            ...t.ability_lost,
            [ability]: (t.ability_lost?.[ability] ?? 0) + amount,
          };
      }
      if (x.babbles) {
        // "The target rolls 1d8 to determine what it does during the current turn"
        const [d8] = roll("1d8", rng).rolls;
        rng.note?.({ kind: "chance", by: t.id, dice: [d8 ?? 1], total: d8 ?? 1, why: label });
        if ((d8 ?? 1) >= 7) tools.lashOut(t, label);
      }
      if (x.wounds) {
        tools.play(t, { type: "set_open_wound", wound: x.wounds });
        rng.note?.({ kind: "changes", by: t.id, dice: [], what: "wound", label: x.wounds.name });
        notes.push(message("monster.wounds", { name: t.name, label: x.wounds.name }));
      }
      if (x.corrodes) corrode(t, x.corrodes, label);
      // Remember (P38): "loses its next Reaction".
      if (x.spends_reaction && !t.used.reaction) {
        t.used.reaction = true;
        notes.push(message("monster.reaction_lost", { name: t.name, label }));
      }
      if (x.exhausts) {
        tools.tire(t, x.exhausts);
        if (tools.outOfFight(t)) continue;
      }
      const took = give(c, t, x, cause);
      if (!took) continue;
      // What changes its rolls or its Speed lasts as long as its conditions do.
      const ends = endOf(c, t, x.until) ?? {
        at: "start",
        of: c.id,
        count: 14_400,
        skip_current: false,
      };
      if (x.modifiers.length) {
        tools.addModifiers(
          t,
          c.id,
          label,
          x.modifiers.map((modifier) => ({ modifier, ends })),
          false,
        );
      }
      for (const kind of x.marks) {
        e.marks = e.marks.filter(
          (m) => !(m.kind === kind && m.by === c.id && m.on === t.id && m.label === label),
        );
        e.marks.push({ ...markOf(c, t, label, kind, ends), ...(x.dries ? { dries: true } : {}) });
      }
      if (x.lifts && t.position) tools.raise(t, t.altitude + x.lifts);
      if (x.push) tools.displace(t, c, x.push, "push");
      if (x.pull) tools.displace(t, c, x.pull, "pull");
      if (x.banishes) tools.banish(c, t, label, x.banishes);
      if (x.grants) c.granted_attacks = { attack: x.grants, count: 1 };
    }
  };

  const immune = (c: C, t: C, label: string) => {
    if (immuneTo(c, t, label)) return;
    e.marks.push({ kind: "immune", label, by: c.id, on: t.id, ends: null, damage: null });
    notes.push(message("monster.immune_now", { name: t.name, label }));
  };

  /** "When a creature can breathe again, it removes all levels of Exhaustion it gained from suffocating." */
  const breathe = (id: string): void => {
    const t = e.combatants.find((x) => x.id === id);
    if (!t?.suffocated || e.effects.some((x) => x.target === id && x.suffocates)) return;
    const levels = t.suffocated;
    delete t.suffocated;
    const had = tools.exhaustion(t);
    // Six levels have killed it already.
    if (had < 6) tools.applyTo(t, [{ type: "set_exhaustion", level: Math.max(0, had - levels) }]);
  };

  /** The end of a creature's turn without air (page 189). */
  const suffocate = (t: C): void => {
    if (ctx.settings?.suffocating === "holds_breath" || tools.outOfFight(t)) return;
    const cause = e.effects.find((x) => x.target === t.id && x.suffocates);
    const had = tools.exhaustion(t);
    if (!cause || had >= 6) return;
    rng.note?.({ kind: "changes", by: t.id, dice: [], what: "suffocates", count: had + 1 });
    notes.push(message("item.tires", { name: t.name, count: 1 }));
    tools.applyTo(t, [{ type: "set_exhaustion", level: had + 1 }]);
    const now = tools.exhaustion(t);
    if (now > had) t.suffocated = (t.suffocated ?? 0) + 1;
  };

  /** An effect is over: what came with it goes too. */
  const ended = (effect: EncounterEffect): void => {
    for (const x of e.effects.filter((y) => y.tied_to === effect.id))
      tools.endEffect(x, message("why.with_it"));
    if (effect.with_marks) {
      e.marks = e.marks.filter(
        (m) =>
          !(
            m.on === effect.target &&
            m.by === effect.source &&
            m.label === effect.label &&
            (m.kind === "no_healing" || m.kind === "modifier")
          ),
      );
    }
    if (effect.suffocates) breathe(effect.target);
    if (effect.place) comeOut(effect);
    // "the target is immune to this ghost's Possession for 24 hours"
    if (effect.place === "possessing" && effect.source && effect.condition !== "nestled") {
      const [c, t] = [effect.source, effect.target].map((id) =>
        e.combatants.find((x) => x.id === id),
      );
      if (c && t) immune(c, t, effect.label);
    }
  };

  /** A second failure: another effect instead of the first, with a time of its own. */
  const failsAgain = (t: C, effect: EncounterEffect): boolean => {
    const { second } = effect;
    const c = e.combatants.find((x) => x.id === effect.source);
    if (!second || !c) return false;
    const save = effect.repeat_save;
    tools.endEffect(effect, message("why.fails_again"));
    const { repeats, ...rest } = second;
    give(
      c,
      t,
      {
        ...EMPTY,
        ...rest,
        ends_on: rest.ends_on ?? [],
        ...(repeats ? { repeats: "turn" as const } : {}),
        ...(second.until === undefined && repeats ? { until: "minute" as const } : {}),
      },
      {
        label: effect.label,
        ...(save ? { against: { ability: save.ability, dc: save.dc } } : {}),
      },
    );
    return true;
  };

  /** Damage that comes back every turn, to whoever it holds. */
  const harmTurn = (c: C, at: "start" | "end"): void => {
    for (const x of e.effects.filter((y) => y.harm?.at === at && y.harm.of === c.id)) {
      const t = e.combatants.find((y) => y.id === x.target);
      if (!x.harm || !t || tools.outOfFight(t) || !e.effects.includes(x)) continue;
      if (x.harm.skip) {
        x.harm = { ...x.harm, skip: false };
        continue;
      }
      rng.note?.({ kind: "because", by: x.source ?? t.id, dice: [], why: x.label });
      const rolled = rollDamage(x.harm.damage, { rng });
      if (x.harm.loses) {
        // "loses Hit Points": it isn't damage, so nothing resists it.
        const { hp, temp_hp } = tools.view(t.id);
        const amount = Math.min(hp, rolled.total);
        notes.push(message("monster.wound", { name: t.name, amount, label: x.label }));
        if (amount > 0) {
          if (temp_hp) tools.applyTo(t, [{ type: "set_temp_hp", amount: 0, replace: true }]);
          tools.applyTo(t, [{ type: "damage", amount }]);
          if (temp_hp && !tools.outOfFight(t))
            tools.applyTo(t, [{ type: "set_temp_hp", amount: temp_hp, replace: true }]);
        }
      } else {
        const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
        notes.push(
          message("effect.turn_damage", {
            label: x.label,
            name: t.name,
            dealt: tools.dealt(instances),
          }),
        );
        const deals = () => tools.applyTo(t, [{ type: "damage", instances }]);
        const by = e.combatants.find((y) => y.id === x.source);
        if (x.repeat_save) tools.bySave(by, t, x.label, deals);
        else deals();
      }
      if (x.lets_out && e.effects.some((y) => y.id === x.id))
        tools.endEffect(x, message("why.lets_out"));
    }
  };

  /** What the damage of the turn that has just ended leads to. */
  const turnOver = (): void => {
    for (const x of [...e.combatants]) {
      const { taken } = x;
      if (!taken) continue;
      const inside = e.effects.filter((y) => y.source === x.id && y.spits);
      const dealers = inside.filter((y) => (taken.by[y.target] ?? 0) >= (y.spits?.damage ?? 0));
      const first = dealers[0]?.spits;
      if (first && !tools.outOfFight(x)) {
        const save = rollSavingThrow(tools.view(x.id), "con", first.dc, {
          rng,
          decide: tools.decide,
          why: dealers[0]?.label,
        });
        tools.spendLegendaryResistance(x, save);
        notes.push(
          message("monster.save", {
            name: x.name,
            label: dealers[0]?.label ?? "",
            save: tools.saveText(save),
          }),
        );
        if (!save.success)
          for (const y of first.all ? inside : dealers) tools.endEffect(y, message("why.spat_out"));
      }
    }
  };

  return {
    apply,
    immune,
    immuneTo,
    misfit,
    smallEnough,
    ended,
    failsAgain,
    harmTurn,
    suffocate,
    turnOver,
    nearestSpace,
    endOf,
    drain,
    corrode,
    isOneOf,
  };
}

/** An effect that does nothing yet. */
export const EMPTY: MonsterEffect = {
  conditions: [],
  ends_on: [],
  modifiers: [],
  own: [],
  marks: [],
  damage: [],
};

/** The attack line's Advantage from its stat block (`MonsterActionSchema.attack.advantage`). */
export function lineAdvantage(
  e: Encounter,
  line: AttackLine,
  c: C,
  t: C,
  target: Combatant,
): boolean {
  if (line.advantage === "grappled")
    return e.effects.some(
      (x) => x.condition === "grappled" && x.target === t.id && x.source === c.id,
    );
  if (line.advantage === "damaged") return target.hp < target.max_hp;
  return line.advantage === "first_round" && e.round === 1;
}

/** Why an attack can't be made at someone now: its mouth is full, or it holds that very creature. */
export function lineBusy(e: Encounter, line: AttackLine, c: C, t: C, bloodied: boolean): boolean {
  // Dace's Bite (P38).
  if (line.when_bloodied && !bloodied) return true;
  const mine = e.effects.filter((x) => x.source === c.id && !x.tied_to);
  // "While attached to a target, the darkmantle can attack only the target".
  if (line.brings?.some((x) => x.clings) && attachedTo(e, c.id) && attachedTo(e, c.id) !== t.id)
    return true;
  if (line.spares_held && mine.some((x) => x.condition === "grappled" && x.target === t.id))
    return true;
  const { busy } = line;
  if (!busy) return false;
  const held = mine.filter((x) => x.label === busy.label);
  return busy.others ? held.some((x) => x.target !== t.id) : held.length > 0;
}
