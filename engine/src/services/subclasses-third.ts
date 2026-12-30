/**
 * The third group of subclasses outside the SRD (P53, our addition), from the sheets that Allen
 * checked against the 2024 Player's Handbook: Eldritch Knight, Arcane Trickster, Light Domain and
 * College of Glamour, and the Circles of the Moon, the Sea and the Stars.
 * `subclasses.ts` calls these at the same moments as its own.
 */

import { type DamageType, ModifierSchema, type SpellDef } from "../models/content";
import type { EncounterCombatant, SpellMark } from "../models/encounter";
import { type AttackResult, type Combatant, type ModeReason, modeReason } from "../rules/combatant";
import { type DamagePart, rollDamage } from "../rules/damage";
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
const FOUNT = "Fount of Moonlight";
const LUNAR = "Lunar Form";
const STEP = "Moonlight Step";
const SEA = "Wrath of the Sea";
const CHALICE = "Starry Form: Chalice";
const TWINKLING = "Twinkling Constellations";
const OMEN = "Cosmic Omen";
/** The hand is gone when it is more than 30 feet away, and it hovers up to 5 feet from its target. */
const HAND = 35;
const STARRY = ["archer", "chalice", "dragon"] as const;

/** The damage types a spell deals, at once or for as long as it lasts. */
export const burnsOf = (spell: SpellDef): string[] =>
  (spell.mechanics?.damage ?? []).map((x) => x.type);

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
  const landed = (
    c: C,
    t: C,
    line: AttackLine | undefined,
    hit: Pick<AttackResult, "hit">,
  ): void => {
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
    if (burns(burnsOf(spell)) && shone(t)) add(CORONA);
    return out;
  };

  // --- Arcane Trickster ------------------------------------------------------------------------
  /** Versatile Trickster: a Trip also goes for whoever the Mage Hand hovers beside. */
  const tripsToo = (c: C, first: C, dc: number): void => {
    if (!knows(c, "versatile_trickster")) return;
    const hand = e.marks.find((m) => m.kind === "handed" && m.by === c.id && m.on !== first.id);
    const t = hand && e.combatants.find((x) => x.id === hand.on);
    if (!t || !up(t) || apart(c, t) > HAND || ["huge", "gargantuan"].includes(tools.sizeOf(t)))
      return;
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
      says(t, THIEF, c);
      const dc = tools.sheetOf(t)?.spellcasting.find((x) => x.list === "wizard")?.save_dc ?? 10;
      if (!fails(t, c, "int", dc, THIEF)) return true;
      const slots = tools.sheetOf(t)?.play.spell_slots ?? [];
      if (spell.level > 0 && slots.some((x) => x.level >= spell.level)) {
        // "Once you steal a spell with this feature": only then is it used up.
        spend(t, "spell-thief");
        mark("stolen", THIEF, t, c, { word: spell.id });
        notes.push(message("subclass.steals", { name: t.name, spell: spell.name, from: c.name }));
      }
      return false;
    });

  // --- Light Domain ----------------------------------------------------------------------------
  const burns = (types: readonly string[]) => types.includes("fire") || types.includes("radiant");
  /** An enemy in the Bright Light of its Corona of Light. */
  const inCorona = (c: C, t: C): boolean =>
    active(c, "corona-of-light") && !tools.allied(t.id, c) && apart(c, t) <= 60;
  /** In that of anyone: "any spell that deals Fire or Radiant damage", whoever casts it. */
  const shone = (t: C): boolean => e.combatants.some((c) => c.character !== null && inCorona(c, t));
  /** `view` as it saves later on against a spell with these damage types. */
  const dazzled = (t: C, types: readonly string[], view: Combatant): Combatant => {
    if (!burns(types) || !shone(t)) return view;
    const mode = { label: CORONA, mode: "disadvantage" as const, rolls: ["save" as const] };
    const all = [...(view.roll_modes ?? []), { ...mode, abilities: [], against: false }];
    return { ...view, roll_modes: all };
  };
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
    pours(c, spell);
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
    const picked = ask(
      c,
      BEGUILING,
      null,
      !again || leftOf(c, "bardic-inspiration") > 1,
      listed(near),
    );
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
      const hand = e.marks.find((m) => m.kind === "handed" && m.by === c.id);
      const beside = hand && e.combatants.find((x) => x.id === hand.on);
      if (beside && apart(c, beside) > HAND) e.marks = e.marks.filter((m) => m !== hand);
      const sheet = tools.sheetOf(c);
      const on = sheet?.toggles.find((x) => x.active && x.key.endsWith(":mantle-of-majesty"));
      const holds = sheet?.play.concentration === MAJESTY;
      if (on && !holds) tools.play(c, { type: "deactivate", key: on.key });
      if (!on && holds) tools.play(c, { type: "set_concentration", spell: null });
    }
    ebbs();
    dazed();
  };

  // --- Circle of the Moon ----------------------------------------------------------------------
  /** Lunar Form: once per turn, a hit in a Wild Shape form deals more. */
  const lunar = (c: C, line: AttackLine | undefined): DamagePart[] => {
    if (!line || !knows(c, "lunar_form") || c.features_used.includes(LUNAR)) return [];
    if (!tools.sheetOf(c)?.form) return [];
    c.features_used.push(LUNAR);
    return [{ dice: "2d10", bonus: 0, type: "radiant", from: "Lunar Form" }];
  };
  /** Who has been hurt by whom in this action, while a Fount of Moonlight is around someone. */
  let wounds: { on: C; by: C }[] = [];
  const wounded = (on: C, by: C): void => {
    if (e.marks.some((m) => m.on === on.id && m.label === FOUNT)) wounds.push({ on, by });
  };
  const dazed = (): void => {
    const all = wounds;
    wounds = [];
    for (const { on, by } of all) {
      const fount = e.marks.find((m) => m.on === on.id && m.label === FOUNT);
      if (!fount || !up(on) || !up(by) || !tools.hasReaction(on) || apart(on, by) > 60) continue;
      if (tools.allied(by.id, on) || !tools.sees(on, by)) continue;
      if (kit.immune(on, by, "blinded") || tools.conditionsOf(by).has("blinded")) continue;
      if (!ask(on, FOUNT, by, true)) continue;
      on.used.reaction = true;
      says(on, FOUNT, by);
      const casting = tools.view(on.id).spellcasting;
      const dc = Math.max(10, ...casting.map((x) => x.save_dc ?? 0));
      if (!fails(on, by, "con", dc, FOUNT, ["blinded"])) continue;
      tools.applyTo(by, [{ type: "add_condition", condition: "blinded" }]);
      const how = { source: on.id, label: FOUNT, concentration: false, ends: until(on, "end") };
      if (tools.conditionsOf(by).has("blinded")) tools.addEffects(by, ["blinded"], how);
    }
  };

  // --- Circle of the Sea -----------------------------------------------------------------------
  const oceans = (c: C): C[] =>
    e.combatants.filter((x) =>
      e.marks.some((m) => m.label === SEA && m.by === c.id && m.on === x.id),
    );
  const druidDc = (c: C): number =>
    tools.sheetOf(c)?.spellcasting.find((x) => x.list === "druid")?.save_dc ?? 10;
  const druidLevel = (c: C): number =>
    tools.sheetOf(c)?.classes.find((x) => x.class_id === "druid")?.level ?? 0;
  /** The spray around one creature after another: once in all, at whoever is easiest to finish. */
  const crashes = (c: C): void => {
    const feet = druidLevel(c) >= 6 ? 10 : 5;
    // "another creature you can see in the Emanation".
    const near = foes(c)
      .filter((x) => tools.sees(c, x))
      .map((x) => ({ x, at: oceans(c).find((o) => apart(o, x) <= feet) }))
      .filter((one): one is { x: C; at: C } => one.at !== undefined)
      .sort((a, b) => tools.view(a.x.id).hp - tools.view(b.x.id).hp);
    const picked = near.length ? ask(c, SEA, null, true, listed(near.map(({ x }) => x))) : null;
    const hit = near.find(({ x }) => x.id === picked);
    if (!hit) return;
    if (!fails(c, hit.x, "con", druidDc(c), SEA)) return;
    const dice = `${Math.max(1, tools.view(c.id).modifiers.wis)}d6`;
    rng.note?.({ kind: "because", by: hit.x.id, dice: [], why: SEA });
    const dealt = rollDamage([{ dice, bonus: 0, type: "cold" }], { rng }).parts;
    const parts = dealt.map((p) => ({ amount: p.total, type: p.type }));
    tools.hurt(c, hit.x, parts, SEA);
    if (up(hit.x) && !["huge", "gargantuan"].includes(tools.sizeOf(hit.x)))
      tools.displace(hit.x, hit.at, 15, "push");
  };
  /** Wrath of the Sea begins, around these. An earlier one ends. */
  const rises = (c: C, on: readonly C[]): void => {
    tools.endMarks(e.marks.filter((m) => m.label === SEA && m.by === c.id));
    const strong = druidLevel(c) >= 10;
    const modifier = ModifierSchema.parse(
      strong ? { speeds: { fly: "speed" }, resists: ["cold", "lightning", "thunder"] } : {},
    );
    const ends = { at: "start" as const, of: c.id, count: 100, skip_current: false };
    for (const x of on) tools.addModifiers(x, c.id, SEA, [{ modifier, ends }], false);
    crashes(c);
  };
  /** It ends when its Druid is Incapacitated. */
  const ebbs = (): void => {
    const over = e.marks.filter((m) => {
      const by = m.label === SEA && e.combatants.find((x) => x.id === m.by);
      return by && (!up(by) || tools.conditionsOf(by).has("incapacitated"));
    });
    if (over.length) tools.endMarks(over);
  };

  // --- Circle of the Stars ---------------------------------------------------------------------
  /** The Chalice: whoever heals with a spell slot heals someone near as well. */
  const pours = (c: C, spell: SpellDef): void => {
    if (!spell.mechanics?.heal || !knows(c, "chalice_constellation")) return;
    const lost = (x: C) => {
      const { hp, max_hp } = tools.view(x.id);
      return max_hp - hp;
    };
    const near = e.combatants
      .filter((x) => x.position && !tools.outOfFight(x) && (x === c || tools.allied(x.id, c)))
      .filter((x) => lost(x) > 0 && apart(c, x) <= 30)
      .sort((a, b) => tools.view(a.id).hp - tools.view(b.id).hp);
    const picked = near.length ? ask(c, CHALICE, null, true, listed(near)) : null;
    const t = near.find(({ id }) => id === picked);
    if (!t) return;
    const dice = knows(c, "twinkling_constellations") ? "2d8" : "1d8";
    const amount = rollOf(dice, tools.view(c.id).modifiers.wis);
    says(c, CHALICE, t);
    tools.mends(t, amount);
    notes.push(message("feature.heals", { name: t.name, amount }));
  };
  const starryNow = (c: C) =>
    tools.sheetOf(c)?.toggles.find((x) => x.active && /:starry-\w+$/.test(x.key));
  /** Twinkling Constellations: another one as its turn starts. */
  const turnStarts = (c: C): void => {
    const now = knows(c, "twinkling_constellations") ? starryNow(c) : undefined;
    if (!now || !up(c)) return;
    // The Chalice only pays with a healing spell, and that is sure to come when a friend is down.
    const fallen = e.combatants.some(
      (x) =>
        x !== c &&
        tools.allied(x.id, c) &&
        !!tools.sheetOf(x) &&
        !up(x) &&
        !tools.sheetOf(x)?.play.dead,
    );
    const slots = tools.sheetOf(c)?.play.spell_slots.some((x) => x.spent < x.total) ?? false;
    const best = fallen && slots ? "chalice" : "archer";
    const ways = [best, ...STARRY.filter((x) => x !== best)]
      .filter((x) => !now.key.endsWith(`-${x}`))
      .map((id) => ({ id, label: `${id[0]?.toUpperCase()}${id.slice(1)}` }));
    const picked = ask(c, TWINKLING, null, !now.key.endsWith(`-${best}`), ways);
    const next = tools.sheetOf(c)?.toggles.find((x) => x.key.endsWith(`:starry-${picked}`));
    if (!picked || !next) return;
    const left = c.toggle_rounds[now.key];
    tools.play(c, { type: "deactivate", key: now.key });
    tools.play(c, { type: "activate", key: next.key });
    if (left !== undefined) c.toggle_rounds[next.key] = left;
    says(c, next.name);
  };
  /** Cosmic Omen: what the Star Map said after the last Long Rest, read as the fight begins. */
  const reads = (): void => {
    for (const c of e.combatants) {
      if (!knows(c, "cosmic_omen") || e.marks.some((m) => m.kind === "omen" && m.on === c.id))
        continue;
      const rolled = rng.int(1, 6);
      const why = rolled % 2 ? `${OMEN}: Woe` : `${OMEN}: Weal`;
      rng.note?.({ kind: "bonus_die", by: c.id, dice: [rolled], total: rolled, why });
      mark("omen", OMEN, c, c, { word: rolled % 2 ? "woe" : "weal" });
    }
  };
  /** Whether a reaction to a roll is the one its omen gave. */
  const foretold = (c: C, key: string): boolean => {
    const omen = /:cosmic-omen-(weal|woe)$/.exec(key)?.[1];
    return !omen || e.marks.some((m) => m.kind === "omen" && m.on === c.id && m.word === omen);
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
          // However little of it the Emanation reaches.
          if (apart(c, { ...c, position: at }) > 30 + z.area.size) continue;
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
      case "moonlight_step": {
        const along = more.targets.filter((x) => x !== c);
        const at = more.to && { ...more.to, x: Math.floor(more.to.x), y: Math.floor(more.to.y) };
        if (along.length > (knows(c, "lunar_form") ? 1 : 0))
          tools.fail(message("refusal.too_many_targets", { feature: f.name, most: 1 }));
        if (along.some((x) => apart(c, x) > 10 || !tools.allied(x.id, c)))
          tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        tools.checkTeleport(c, f.name, 30, at);
        tools.teleport(c, at as AirPoint);
        for (const x of along) {
          const { x: a, y: b, altitude = 0 } = at as AirPoint;
          const there = { ...x, position: { x: a, y: b }, altitude };
          const close = (p: { x: number; y: number }) =>
            apart(c, { ...there, position: p }) <= 10 && tools.seesAt(c, there, p);
          const free = tools.nearestPlace(there, 10, close);
          if (free) tools.teleport(x, { ...free, altitude });
        }
        e.marks = e.marks.filter((m) => !(m.kind === "stepped" && m.on === c.id));
        mark("stepped", STEP, c, c, { word: "any", ends: kit.thisTurn(c) });
        return true;
      }
      case "wrath_of_the_sea":
        rises(c, [c]);
        return true;
      case "oceanic_gift":
      case "oceanic_gift_for_both":
        if (t === c || apart(c, t) > 60 || !tools.allied(t.id, c))
          tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        rises(c, f.subclass === "oceanic_gift" ? [t] : [c, t]);
        return true;
      case "crashing_waves":
        if (!oceans(c).length)
          tools.fail(message("refusal.only_while_active", { name: c.name, feature: SEA }));
        crashes(c);
        return true;
      case "starry_form": {
        const id = f.key.slice(f.key.lastIndexOf(":") + 1);
        for (const x of tools.sheetOf(c)?.toggles ?? [])
          if (x.active && /:starry-\w+$/.test(x.key) && !x.key.endsWith(`:${id}`))
            tools.play(c, { type: "deactivate", key: x.key });
        if (id === "starry-archer")
          c.granted_attacks = { attack: "Luminous Arrow", count: 1, feature: f.key };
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
        if (apart(c, t) > 30) tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        e.marks = e.marks.filter((m) => !(m.kind === "handed" && m.by === c.id));
        mark("handed", "Mage Hand", c, t, {
          ends: { at: "start", of: c.id, count: 10, skip_current: false },
        });
        return true;
    }
    return false;
  };

  return {
    dazzled,
    dazzles,
    enchants,
    feature,
    flares,
    foretold,
    landed,
    lunar,
    majestic,
    majesty,
    obeys,
    reads,
    saveModes,
    settle,
    stolenBy,
    stolenFrom,
    steals,
    tripsToo,
    turnStarts,
    wounded,
  };
}
