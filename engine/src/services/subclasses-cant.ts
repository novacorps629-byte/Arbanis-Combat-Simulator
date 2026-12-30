/**
 * The College of the Cant, a Bard subclass of Allen's own (our addition), from his draft of 29
 * December 2026: Planted Verse, Lifted Lines, An Ear in Every Room and Earworm. What a verse does
 * when it is released is in `encounter.ts`, where every spell is cast.
 */

import type { Catalog } from "../content/catalog";
import { lookup } from "../content/catalog";
import type { SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { decision, rollAbilityCheck, spellcastingFor } from "../rules/combatant";
import { canSpeak, sharesLanguage } from "../rules/languages";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import { ARCANE, isArcane } from "./arcane";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";
import type { Casting } from "./subclasses-spellwise";
import { type Verse, verseTime } from "./verses";

type C = EncounterCombatant;

const EAR = "An Ear in Every Room";
const LINES = "Lifted Lines";
const WORM = "Earworm";
const DELIVERY = "Strong Delivery";
/** An Earworm has been released this turn. */
const BLURTED = "earworm";
const FAR = 5280;

export interface CantTools {
  readonly catalog: Catalog;
  /** One of the costly things a spell uses up, taken from what it carries. */
  provides(c: C, item: string): boolean;
  /** What a stat block says about its languages. `null` for a character, who always speaks Common. */
  languagesOf(c: C): string | null;
  /** Whether the shape it has now can't speak. */
  shapeIsMute(c: C): boolean;
}

export function cantSubclass(tools: SubclassTools & CantTools, kit: SubclassKit) {
  const { e, rng, notes, catalog } = tools;
  const { knows, up, apart, says, fails, immune } = kit;
  const find = (id: string): C | undefined => e.combatants.find((x) => x.id === id);
  const spellOf = (id: string): SpellDef | undefined => lookup(catalog.spells, id);
  const plantedBy = (c: C): C[] => e.combatants.filter((x) => x.verse?.by === c.id);
  const listens = (c: C, t: C): boolean =>
    e.marks.some((m) => m.kind === "listens" && m.by === c.id && m.on === t.id);
  const dead = (c: C): boolean => c.defeated || tools.isDead(c);

  /** "Only one verse at a time can hold a spell that requires Concentration", released or not. */
  const holdsConcentration = (c: C, except: C): boolean =>
    e.combatants.some((x) => {
      if (x === except) return false;
      const [waits, lasts] = [x.verse, x.released].map((v) =>
        v?.by === c.id ? spellOf(v.spell) : undefined,
      );
      return !!waits?.concentration || (!!lasts && tools.concentrationOf(x) === lasts.name);
    });

  /** Whether it can speak at all: a stat block may say that it only understands a language. */
  const speaks = (c: C): boolean =>
    !tools.shapeIsMute(c) && canSpeak(tools.languagesOf(c) ?? "Common");
  /** Whether `t` speaks a language that `c` knows, or with `heard` only has to understand one. */
  const shares = (c: C, t: C, heard: boolean): boolean => {
    const theirs = tools.languagesOf(t);
    const known = Object.keys(tools.sheetOf(c)?.languages ?? {});
    if (!heard && tools.shapeIsMute(t)) return false;
    return theirs === null || sharesLanguage(known, theirs, heard);
  };

  /** Teaches a verse to `t`, or performs an Earworm for it, before a fight. */
  const plant = (c: C, t: C, id: string, level: number, worm: boolean): void => {
    const spell = spellOf(id);
    const sheet = tools.sheetOf(c);
    const no: (why: string) => never = (why) =>
      tools.fail(message("refusal.cant_plant", { name: c.name, spell: spell?.name ?? id, why }));
    if (!spell || !sheet?.rules.includes("planted_verse")) no("no_feature");
    if (worm && !sheet.rules.includes("earworm")) no("no_feature");
    if (e.round > 0) no("in_fight");
    const line = tools.view(c.id).spellcasting.find((x) => x.list === "bard");
    if (!line) no("no_feature");
    const own = line.spells?.includes(id) === true;
    if (spell.level < 1 || !(own || c.lifted?.includes(id))) no("unknown");
    if (level < spell.level || level > 3) no("level");
    const time = verseTime(spell);
    if (!time || (worm && time === "reaction")) no("time");
    if (c === t || t.summon || dead(t) || tools.allied(t.id, c) === worm) no("carrier");
    const { conditions } = tools.view(t.id);
    if (conditions.includes("deafened") || conditions.includes("unconscious")) no("carrier");
    // "can speak a language you know", or for an Earworm "understands your words".
    if (!shares(c, t, worm)) no("language");
    // The bard can end a verse to plant another one with the same creature.
    if (t.verse && t.verse.by !== c.id) no("carrier");
    if (worm && spell.concentration) no("earworm_concentration");
    if (spell.concentration && holdsConcentration(c, t)) no("concentration");
    const others = plantedBy(c).filter((x) => x !== t).length;
    if (others >= tools.view(c.id).proficiency_bonus) no("too_many");
    const { ability, save_dc, attack_bonus, modifier } = line;
    const slot = sheet.play.spell_slots.find((x) => x.level === level);
    if (!slot || slot.spent >= slot.total) no("slot");
    if (worm) {
      const pool = sheet.play.uses.find((u) => u.key.endsWith(":earworm"));
      if (!pool || pool.spent >= pool.max) no("spent");
      tools.play(c, { type: "use", key: pool.key });
      says(c, WORM, t);
      if (immune(c, t, "charmed") || !fails(c, t, "wis", save_dc, WORM)) return;
    }
    const needs = spell.mechanics?.consumes;
    if (needs && !tools.provides(c, needs)) no("material");
    tools.play(c, { type: "spend_slot", level });
    t.verse = {
      by: c.id,
      spell: id,
      level,
      ability,
      save_dc,
      attack_bonus,
      modifier,
      ...(worm ? { earworm: true } : {}),
    };
    rng.note?.({ kind: "changes", by: t.id, dice: [], what: "carries", label: spell.name });
    notes.push(message("verse.planted", { name: c.name, spell: spell.name, target: t.name }));
  };

  /** Writes down what it has lifted before the fight. Whether the sources were arcane is up to the table. */
  const learn = (c: C, spells: readonly string[]): void => {
    const fits = spells.every((id) => {
      const spell = spellOf(id);
      return (
        spell && spell.level > 0 && spell.level < 4 && spell.lists.some((x) => ARCANE.includes(x))
      );
    });
    if (!knows(c, "lifted_lines") || new Set(spells).size !== spells.length || spells.length > 2)
      tools.fail(message("refusal.cant_lift", { name: c.name }));
    if (!fits || e.round > 0) tools.fail(message("refusal.cant_lift", { name: c.name }));
    c.lifted = [...spells];
  };

  /** "When you see and hear another creature within 60 feet of yourself casting an arcane spell". */
  const lifts = (c: C, how: Casting): void => {
    const { spell, level, action } = how;
    if (level < 1 || level > 3 || !/\bV\b/.test(how.components)) return;
    for (const x of tools.inTurnOrder()) {
      if (x === c || !up(x) || !knows(x, "lifted_lines") || !tools.hasReaction(x)) continue;
      const had = x.lifted ?? [];
      if (had.includes(spell.id) || apart(x, c) > 60) continue;
      if (!tools.sees(x, c) || !tools.canHear(c, x)) continue;
      how.allowed();
      const names = { name: x.name, feature: LINES, target: `${c.name}, ${spell.name}` };
      const about = {
        moment: "spell_cast",
        by: c.id,
        target: null,
        feature: LINES,
        spell: spell.id,
        level,
      } as const;
      const options =
        had.length < 2
          ? [{ id: "lift", label: LINES }]
          : had.map((id) => ({
              id: `forget:${id}`,
              label: `${LINES}, and forget ${spellOf(id)?.name ?? id}`,
            }));
      const question = message("decision.feature", names);
      // What it learns is for the next verse, so it changes nothing in this fight.
      const picked = tools.pick(
        decision("feature_choice", tools.view(x.id), question, false, { about, options }),
      );
      if (!picked) continue;
      x.used.reaction = true;
      rng.note?.({ kind: "reacts", by: x.id, target: c.id, dice: [], why: LINES });
      says(x, LINES, c);
      const lines = tools.view(c.id).spellcasting;
      const line = lines.find((y) => y.source === action) ?? spellcastingFor(lines, spell);
      const check = tools.allied(x.id, c)
        ? null
        : rollAbilityCheck(tools.view(x.id), { skill: "performance" }, line?.save_dc ?? 10, {
            rng,
            decide: tools.decide,
          });
      if (check) tools.usedInspiration(x, check.inspiration);
      const learnt = (check?.success ?? true) && isArcane(tools, c, how);
      if (learnt) x.lifted = [...had.filter((id) => `forget:${id}` !== picked), spell.id];
      const what = learnt ? "verse.lifted" : "verse.not_lifted";
      notes.push(message(what, { name: x.name, spell: spell.name }));
    }
  };

  const feature = (c: C, t: C, f: FeatureActionLine): boolean => {
    if (f.subclass !== "ear_in_every_room") return false;
    if (t.verse?.by !== c.id || apart(c, t) > FAR)
      tools.fail(message("refusal.not_a_carrier", { name: c.name, target: t.name }));
    e.marks = e.marks.filter((m) => !(m.kind === "listens" && m.by === c.id));
    tools.concentrate(c, EAR);
    const ends = { at: "start" as const, of: c.id, count: 100, skip_current: true };
    e.marks.push({ kind: "listens", label: EAR, by: c.id, on: t.id, ends, damage: null });
    return true;
  };

  /** After each action: what ends a verse, and what goes with it. */
  const settle = (): void => {
    for (const t of e.combatants) {
      const by = t.verse && find(t.verse.by);
      if (t.verse && (!by || dead(by) || dead(t))) delete t.verse;
      const { released } = t;
      if (!released) continue;
      const label = spellOf(released.spell)?.name;
      const lasts =
        tools.concentrationOf(t) === label ||
        [...e.marks, ...e.zones].some((x) => x.by === t.id && x.label === label) ||
        e.effects.some((x) => x.source === t.id && x.label === label) ||
        e.combatants.some((x) => x.summon?.by === t.id && x.summon.label === label);
      if (!lasts) delete t.released;
    }
    // "The spell slot stays committed until the verse ends".
    for (const c of e.combatants) {
      if (c.character === null || !knows(c, "planted_verse")) continue;
      const levels = plantedBy(c).map((x) => x.verse?.level ?? 1);
      const held = tools
        .sheetOf(c)
        ?.play.spell_slots.flatMap((x) => Array(x.committed ?? 0).fill(x.level));
      if (`${levels.sort()}` !== `${held ?? []}`) tools.play(c, { type: "commit_slots", levels });
    }
    for (const c of e.combatants) {
      if (tools.concentrationOf(c) !== EAR) continue;
      const on = e.marks.find((m) => m.kind === "listens" && m.by === c.id)?.on;
      const t = on === undefined ? undefined : find(on);
      if (t?.verse?.by !== c.id || apart(c, t) > FAR) tools.loseConcentration(c, EAR);
    }
    e.marks = e.marks.filter((m) => {
      const by = m.kind === "listens" ? find(m.by) : undefined;
      return m.kind !== "listens" || (!!by && tools.concentrationOf(by) === EAR);
    });
  };

  /**
   * Strong Delivery: the bard's own Inspiration die goes on one damage or healing roll. The carrier
   * says so when it releases the verse. With an attack roll, the die is spent and rolled only once an
   * attack hits (Allen, 29 December 2026).
   */
  const delivery = (
    c: C,
    verse: Verse,
    spell: SpellDef,
    placeOnly: boolean,
  ): (() => number) | undefined => {
    const m = spell.mechanics;
    if (c.inspiration?.by !== verse.by || !m) return undefined;
    if (!m.heal && (!m.damage.length || placeOnly || m.wielded)) return undefined;
    if (!kit.ask(c, DELIVERY, null, true)) return undefined;
    const spend = (): number => {
      if (c.inspiration?.by !== verse.by) return 0;
      const rolled = rng.int(1, c.inspiration.die);
      rng.note?.({ kind: "chance", by: c.id, dice: [rolled], total: rolled, why: DELIVERY });
      says(c, DELIVERY);
      c.inspiration = null;
      return rolled;
    };
    if (m.attack) return spend;
    const rolled = spend();
    return () => rolled;
  };

  /**
   * Whether `speaker` can make the carrier `c` of an Earworm blurt it out now, at these targets. Its
   * default target is the nearest creature: who sees the carrier or listens to it can choose others.
   */
  const blurts = (
    c: C,
    verse: Verse,
    speaker: C | undefined,
    aim: { targets?: readonly string[]; point?: { x: number; y: number } },
  ): void => {
    const no: (why: string) => never = (why) =>
      tools.fail(message("refusal.earworm", { name: c.name, why }));
    const now = tools.current();
    if (!speaker || speaker === c || now !== speaker) no("nobody_speaks");
    const mute = e.marks.some((m) => m.on === speaker.id && m.modifier?.no_verbal);
    if (!up(speaker) || mute || tools.view(speaker.id).conditions.includes("incapacitated"))
      no("nobody_speaks");
    const isBard = speaker.id === verse.by;
    if (!speaks(c)) no("mute");
    if (!tools.canHear(speaker, c) && !(isBard && listens(speaker, c))) no("unheard");
    if (now.features_used.includes(BLURTED)) no("one_a_turn");
    const by = find(verse.by);
    if (!by || tools.sees(by, c) || listens(by, c)) return;
    const near = e.combatants
      .filter((x) => x !== c && up(x))
      .sort((a, b) => apart(c, a) - apart(c, b))[0];
    const at = c.position;
    const { targets, point } = aim;
    // "an area centered on the carrier": over the middle of its space, or its corner for a Cube.
    const half = tools.spaceOf(c) / 2;
    const usual = point
      ? !!at && [0, half].some((d) => point.x === at.x + d && point.y === at.y + d)
      : !targets?.length || targets.every((id) => id === near?.id || id === c.id);
    if (!usual) no("default_target");
  };
  const blurted = (): void => {
    tools.current()?.features_used.push(BLURTED);
  };

  return { blurted, blurts, delivery, feature, learn, lifts, plant, settle, speaks };
}
