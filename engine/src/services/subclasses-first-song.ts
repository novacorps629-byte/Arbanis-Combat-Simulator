/**
 * The Circle of the First Song, a Druid subclass of Allen's own (our addition), from the outline as
 * saved on 29 December 2026: The First Song with its verses, Voices Join In, The Thicket Closes and
 * The Land Sings Back. The Grove is a zone with a `grove`: how far it has grown, and which verses
 * the land could repeat. `encounter.ts` has what the thicket does to sight and to movement.
 */

import { ModifierSchema } from "../models/content";
import {
  type EffectEnd,
  type EncounterCombatant,
  type SongVerse,
  type SungVerse,
  type Zone,
  ZoneSchema,
} from "../models/encounter";
import type { GridPoint } from "../rules/areas";
import { rollDamage } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import { becauseOf } from "../rules/rng";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import { feetToLine } from "./subclasses-fallen-spire";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;
type Option = { id: string; label: string };

const SONG = "The First Song";
const VOICES = "Voices Join In";
const LAND = "The Land Sings Back";
export const VERSE_NAMES: Readonly<Record<SongVerse, string>> = {
  roots: "The Roots Wake",
  bough: "A Tree Bends",
  wild: "The Wild Comes In",
  thicket: "The Thicket Closes",
};
const START = 60;
const LEASH = 120;
/** Squares that the Grove can move before a verse, and that a bough can carry somebody. */
const DRIFT = 3;
const CARRY = 6;
/** Feet: how high the Grove and its thicket are. */
export const GROVE_HEIGHT = 20;
const LAST_VERSE = 3;

export interface FirstSongTools {
  /** Whether something keeps it from making a sound that can be heard. */
  mute(c: C): boolean;
  /** Squares with a living tree. */
  readonly trees: ReadonlySet<string>;
  /** Takes somebody there along a bough: not teleportation, and nothing is provoked. */
  carry(t: C, to: AirPoint, why: string): void;
}

/** What is chosen for a verse. */
interface Chosen {
  readonly on?: C | undefined;
  readonly to?: AirPoint | undefined;
  readonly targets?: readonly C[];
}

const around = ({ x, y }: GridPoint): GridPoint[] =>
  [-1, 0].flatMap((dx) => [-1, 0].map((dy) => ({ x: x + dx, y: y + dy })));
const STEPS = [-1, 0, 1]
  .flatMap((dx) => [-1, 0, 1].map((dy) => ({ dx, dy })))
  .filter(({ dx, dy }) => dx || dy);
const keyOf = ({ x, y }: GridPoint): string => `${x},${y}`;

export function firstSongSubclass(tools: SubclassTools & FirstSongTools, kit: SubclassKit) {
  const { e, rng } = tools;
  const { knows, up, apart, friends, foes, ask, says, until } = kit;
  const groveOf = (c: C): (Zone & { grove: NonNullable<Zone["grove"]> }) | undefined =>
    e.zones.find(
      (z): z is Zone & { grove: NonNullable<Zone["grove"]> } => !!z.grove && z.by === c.id,
    );
  const incapacitated = (c: C): boolean => tools.conditionsOf(c).has("incapacitated");
  const druidLevel = (c: C): number =>
    tools.sheetOf(c)?.classes.find((x) => x.class_id === "druid")?.level ?? 0;
  const diceOf = (c: C): string => {
    const level = druidLevel(c);
    return level >= 14 ? "4d6" : level >= 10 ? "3d6" : "2d6";
  };
  const dcOf = (c: C): number =>
    tools.sheetOf(c)?.spellcasting.find((x) => x.list === "druid")?.save_dc ?? 10;
  const no = (verse: SongVerse): never =>
    tools.fail(message("refusal.no_verse", { verse: VERSE_NAMES[verse] }));

  // --- the Grove --------------------------------------------------------------------------------
  /** Everybody in it, up to its 20 feet, whoever has fallen too. */
  const inside = (z: Zone): C[] => {
    const ids = tools.inZone(z);
    return e.combatants.filter(
      (x) => ids.includes(x.id) && x.altitude >= 0 && x.altitude < GROVE_HEIGHT,
    );
  };
  const corner = (at: GridPoint | undefined): at is GridPoint =>
    !!at && Number.isInteger(at.x) && Number.isInteger(at.y);
  const treeNear = (at: GridPoint): boolean =>
    [...tools.trees].some((sq) => {
      const [x = 0, y = 0] = sq.split(",").map(Number);
      return feetToLine({ x, y }, 1, { from: at, to: at }) <= 10;
    });
  const starts = (c: C, at: GridPoint | undefined): Zone => {
    const nowhere = () => tools.fail(message("refusal.no_grove", { feature: SONG }));
    if (!corner(at) || !c.position) return nowhere();
    const ground = around(at).filter(tools.standable);
    if (feetToLine(c.position, tools.spaceOf(c), { from: at, to: at }) > START) return nowhere();
    if (!ground.some((sq) => tools.seesAt(c, c, sq))) return nowhere();
    const old = groveOf(c);
    if (old) tools.endZone(old, message("why.replaced"));
    const zone = ZoneSchema.parse({
      id: `zone-${e.next_effect++}`,
      spell: "the-first-song",
      label: SONG,
      by: c.id,
      point: { x: at.x, y: at.y },
      area: { shape: "cylinder", size: 5, height: GROVE_HEIGHT },
      save: null,
      triggers: [],
      hinders_foes: true,
      grove: { sung: treeNear(at) ? 1 : 0 },
      ends: { at: "start", of: c.id, count: 10, skip_current: false } satisfies EffectEnd,
    });
    e.zones.push(zone);
    return zone;
  };
  /** Whether ground goes on from one corner of the grid to the next: no wall, gap or edge between. */
  const goesOn = (from: GridPoint, to: GridPoint): boolean => {
    const there = around(to);
    return around(from).some((sq, i) => {
      const next = there[i] as GridPoint;
      return tools.standable(sq) && tools.standable(next) && tools.open(sq, next);
    });
  };
  const moves = (z: Zone, to: GridPoint): void => {
    const { point } = z;
    if (!point || (point.x === to.x && point.y === to.y)) return;
    const nowhere = message("refusal.no_grove", { feature: SONG });
    if (!corner(to)) tools.fail(nowhere);
    let edge: GridPoint[] = [point];
    const seen = new Set([keyOf(point)]);
    for (let i = 0; i < DRIFT && !seen.has(keyOf(to)); i++) {
      edge = edge.flatMap((at) =>
        STEPS.map(({ dx, dy }) => ({ x: at.x + dx, y: at.y + dy })).filter((next) => {
          if (seen.has(keyOf(next)) || !goesOn(at, next)) return false;
          seen.add(keyOf(next));
          return true;
        }),
      );
    }
    if (!seen.has(keyOf(to))) tools.fail(nowhere);
    z.point = { x: to.x, y: to.y };
    tools.notes.push(message("zone.moves", { label: z.label, x: to.x, y: to.y }));
  };

  // --- whom a verse can be for ------------------------------------------------------------------
  /** Where a bough can set `t` down: free ground that `by` sees, with an open way there. */
  const boughPlaces = (by: C, t: C): AirPoint[] => {
    const { position } = t;
    if (!position) return [];
    const size = tools.spaceOf(t);
    const cells = (at: GridPoint) =>
      Array.from({ length: size * size }, (_, i) => ({
        x: at.x + (i % size),
        y: at.y + Math.floor(i / size),
      }));
    const seen = new Set([keyOf(position)]);
    const out: AirPoint[] = [];
    let edge: GridPoint[] = [position];
    for (let i = 0; i < CARRY; i++) {
      const next: GridPoint[] = [];
      for (const at of edge) {
        for (const { dx, dy } of STEPS) {
          const to = { x: at.x + dx, y: at.y + dy };
          if (seen.has(keyOf(to)) || tools.offMap(to)) continue;
          const there = cells(to);
          if (!cells(at).every((sq, j) => tools.open(sq, there[j] as GridPoint))) continue;
          seen.add(keyOf(to));
          next.push(to);
          const land = { ...to, altitude: 0 };
          if (!there.every(tools.standable) || !tools.isFree(t, land)) continue;
          if (there.some((sq) => tools.seesAt(by, t, sq))) out.push(land);
        }
      }
      edge = next;
    }
    return out;
  };
  /** Out of reach of the most enemies first, and then the nearest: what a friend wants by itself. */
  const safest = (t: C, places: readonly AirPoint[]): AirPoint[] => {
    const enemies = foes(t);
    const judged = places.map((at) => {
      const there = { ...t, position: { x: at.x, y: at.y }, altitude: 0 };
      return { at, near: enemies.filter((x) => apart(there, x) <= 5).length, far: apart(t, there) };
    });
    return judged.sort((a, b) => a.near - b.near || a.far - b.far).map(({ at }) => at);
  };
  const wayOf = (at: AirPoint): Option => ({
    id: `go:${at.x},${at.y}`,
    label: `to ${at.x},${at.y}`,
  });
  const willing = (c: C, t: C): boolean => t === c || tools.allied(t.id, c);

  // --- the verses -------------------------------------------------------------------------------
  const rootsOn = (c: C, t: C): void => {
    const damage = [{ dice: diceOf(c), bonus: 0, type: "bludgeoning" as const }];
    const hit = tools.strike(
      c,
      t,
      { ability: "str", dc: dcOf(c), damage, first: true },
      VERSE_NAMES.roots,
    );
    if (!hit?.save || hit.save.success || tools.outOfFight(t)) return;
    if (["huge", "gargantuan"].includes(tools.sizeOf(t))) return;
    const modifier = ModifierSchema.parse({ speed_zero: true });
    tools.addModifiers(t, c.id, VERSE_NAMES.roots, [{ modifier, ends: until(c, "start") }], false);
  };
  const bends = (c: C, t: C, to: AirPoint): void => {
    tools.carry(t, to, VERSE_NAMES.bough);
    const modifier = ModifierSchema.parse({ half_cover: true });
    tools.addModifiers(t, c.id, VERSE_NAMES.bough, [{ modifier, ends: until(c, "start") }], false);
  };
  /** The damage is rolled once for all of them (SRD p. 16), and what heals apart from it. */
  const comesIn = (c: C, targets: readonly C[], healed: C | undefined): void => {
    const roll = (type: "bludgeoning" | "healing") =>
      rollDamage([{ dice: diceOf(c), bonus: 0, type }], { rng }).total;
    if (targets.length) {
      const damage = [{ dice: null, bonus: roll("bludgeoning"), type: "bludgeoning" as const }];
      tools.together(() => {
        for (const t of targets) {
          if (tools.outOfFight(t)) continue;
          const how = { ability: "dex" as const, dc: dcOf(c), half: true, damage, first: true };
          const hit = tools.strike(c, t, how, VERSE_NAMES.wild);
          if (!hit?.save || hit.save.success || tools.outOfFight(t)) continue;
          tools.applyTo(t, [{ type: "add_condition", condition: "prone" }]);
        }
      });
    }
    if (healed && !tools.outOfFight(healed) && tools.canHeal(healed)) {
      const amount = roll("healing");
      tools.mends(healed, amount);
      tools.notes.push(message("feature.heals", { name: healed.name, amount }));
    }
  };

  /**
   * One verse, sung or repeated. The Grove grows first, so whoever it reaches now can be chosen.
   * `held`: the thicket waits for the verse that comes with it. `on`: the target that the land
   * remembers, also while that isn't in the Grove.
   */
  const sings = (
    c: C,
    z: Zone,
    verse: SongVerse,
    choose: () => Chosen | null,
    how: { repeat?: boolean; held?: boolean; on?: string | null } = {},
  ): void => {
    const { grove } = z;
    if (!grove) return;
    const { repeat = false, held = false } = how;
    grove.sung += 1;
    if (verse === "wild" && grove.sung < LAST_VERSE) no(verse);
    z.area = { ...z.area, size: 5 * Math.min(3, grove.sung) };
    const { on, to, targets = [] } = choose() ?? {};
    rng.note?.({
      kind: "song",
      by: c.id,
      dice: [],
      zone: z.id,
      verse: VERSE_NAMES[verse],
      feet: z.area.size,
      repeat,
      ...(on && verse !== "wild" ? { target: on.id } : {}),
    });
    says(c, VERSE_NAMES[verse], verse === "wild" ? null : (on ?? null));
    const sung: SungVerse = { verse, on: on?.id ?? null, repeat };
    grove.now.push(sung);
    if (verse !== "wild") grove.recent = { ...sung, on: sung.on ?? how.on ?? null };
    becauseOf(rng, c.id, VERSE_NAMES[verse], () => {
      if (verse === "thicket") grove.thicket = !held;
      else if (verse === "wild") comesIn(c, targets, on);
      else if (on && verse === "roots") rootsOn(c, on);
      else if (on && to) bends(c, on, to);
    });
    if (verse === "wild") tools.endZone(z, message("why.last_verse"));
  };

  /** The ways to sing one of these verses now, the most useful first. The last verse isn't among them. */
  const waysOf = (c: C, z: Zone, verses: readonly SongVerse[]): Option[] => {
    const here = inside(z);
    const name = (verse: SongVerse, t: C) => ({
      id: `${verse}:${t.id}`,
      label: `${VERSE_NAMES[verse]} on ${t.name}`,
    });
    const caught = here.filter((x) => up(x) && !willing(c, x) && tools.canSee(c, x));
    // Whoever has the most left to lose has the most use for its Speed.
    caught.sort((a, b) => tools.view(b.id).hp - tools.view(a.id).hp);
    const hurt = (x: C) => tools.view(x.id).hp / tools.view(x.id).max_hp;
    const carried = here.filter((x) => willing(c, x)).sort((a, b) => hurt(a) - hurt(b));
    return [
      ...(verses.includes("roots") ? caught.map((x) => name("roots", x)) : []),
      ...(verses.includes("bough")
        ? carried.filter((x) => boughPlaces(c, x).length).map((x) => name("bough", x))
        : []),
      ...(verses.includes("thicket") && knows(c, "thicket_closes")
        ? [{ id: "thicket", label: VERSE_NAMES.thicket }]
        : []),
    ];
  };
  /** Asks where a bough goes: its druid, or whoever it carries. */
  const placeFor = (asked: C, t: C, by: C): AirPoint | undefined => {
    const places = safest(t, boughPlaces(by, t));
    if (!places.length) return undefined;
    const picked = ask(asked, VERSE_NAMES.bough, t, true, places.map(wayOf));
    return places.find((at) => wayOf(at).id === picked) ?? places[0];
  };
  const sizeAfter = <T>(z: Zone, more: number, what: () => T): T => {
    const { area } = z;
    z.area = { ...area, size: 5 * Math.min(3, (z.grove?.sung ?? 0) + more) };
    const found = what();
    z.area = area;
    return found;
  };
  /** Sings the way that was picked. */
  const follow = (c: C, z: Zone, picked: string, how: { repeat?: boolean }): void => {
    const [verse, id] = picked.split(/:(.*)/) as [SongVerse, string | undefined];
    const on = e.combatants.find((x) => x.id === id);
    sings(
      c,
      z,
      verse,
      () => (on ? { on, to: verse === "bough" ? placeFor(c, on, c) : undefined } : null),
      how,
    );
  };

  // --- Voices Join In ---------------------------------------------------------------------------
  const poolOf = (c: C) =>
    tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(":voices-join-in"));
  /** Right after a verse of its own: an ally sings along, and there is a second one. */
  const joins = (c: C, z: Zone, first: SongVerse): void => {
    const pool = knows(c, "voices_join_in") ? poolOf(c) : undefined;
    if (!pool || pool.spent >= pool.max || c.features_used.includes(VOICES)) return;
    const voices = friends(c).filter(
      (x) => apart(c, x) <= 60 && tools.hasReaction(x) && tools.canHear(c, x) && !tools.mute(x),
    );
    if (!voices.length) return;
    const verses = (["roots", "bough", "thicket"] as const).filter((x) => x !== first);
    const ways = sizeAfter(z, 1, () => waysOf(c, z, verses));
    if (!ways.length) return;
    const wise = ways[0]?.id.startsWith("roots") ?? false;
    const picked = ask(c, VOICES, null, wise, ways);
    if (!picked) return;
    const who =
      voices.length > 1 ? ask(c, `${VOICES}: whose`, null, true, kit.listed(voices)) : null;
    const voice = voices.find(({ id }) => id === who) ?? (voices[0] as C);
    c.features_used.push(VOICES);
    voice.used.reaction = true;
    tools.play(c, { type: "use", key: pool.key });
    says(c, VOICES, voice);
    rng.note?.({ kind: "joins", by: voice.id, dice: [], target: c.id, why: VOICES });
    follow(c, z, picked, {});
  };

  /** "On a turn when the land repeats a verse, you can't sing that verse or use Voices Join In." */
  const repeatedNow = (c: C): SongVerse | undefined =>
    groveOf(c)?.grove.now.find((x) => x.repeat)?.verse;

  // --- singing in its own turn ------------------------------------------------------------------
  const feature = (
    c: C,
    f: FeatureActionLine,
    more: {
      verse?: SongVerse | undefined;
      point?: GridPoint;
      to?: AirPoint;
      target?: C | undefined;
      targets: readonly C[];
    },
  ): boolean => {
    if (f.subclass !== "first_song" && f.subclass !== "sing_on") return false;
    if (tools.mute(c)) tools.fail(message("refusal.no_song", { name: c.name }));
    const { verse = "roots", target, targets, to } = more;
    if (verse === "thicket" && !knows(c, "thicket_closes")) return no(verse);
    // Asked before a new song can take the place of the old one.
    const repeated = repeatedNow(c);
    if (verse === repeated) return no(verse);
    const begun = f.subclass === "first_song";
    const z = begun ? starts(c, more.point) : groveOf(c);
    if (!z?.grove) return tools.fail(message("refusal.no_grove", { feature: f.name }));
    if (!begun && more.point) moves(z, more.point);
    const { grove } = z;
    const choose = (): Chosen | null => {
      const here = inside(z);
      if (verse === "thicket") return null;
      if (verse === "wild") {
        if ([...targets, ...(target ? [target] : [])].some((x) => !here.includes(x))) no(verse);
        return { targets, on: target };
      }
      if (!target || !here.includes(target)) return no(verse);
      if (verse === "roots") return tools.canSee(c, target) ? { on: target } : no(verse);
      if (!willing(c, target)) return no(verse);
      const place = to
        ? boughPlaces(c, target).find((at) => at.x === to.x && at.y === to.y)
        : placeFor(c, target, c);
      return place ? { on: target, to: place } : no(verse);
    };
    // "Choose the other verse's targets before the thicket rises."
    sings(c, z, verse, choose, { held: verse === "thicket" });
    if (verse !== "wild" && !repeated) joins(c, z, verse);
    if (verse === "thicket") grove.thicket = true;
    return true;
  };

  // --- The Land Sings Back ----------------------------------------------------------------------
  const repeats = (c: C, z: Zone): void => {
    const { grove } = z;
    if (!grove || !knows(c, "land_sings_back")) return;
    const failing = incapacitated(c) || tools.mute(c);
    const could = grove.last.filter((x) => x.verse !== "wild" && (failing || !x.repeat));
    const recent = failing ? grove.recent : null;
    if (tools.conditionsOf(c).has("unconscious")) {
      const again = recent;
      if (!again) return;
      const how = { repeat: true, on: again.on };
      const on = e.combatants.find((x) => x.id === again.on);
      sings(
        c,
        z,
        again.verse,
        () => {
          if (!on || !inside(z).includes(on)) return null;
          if (again.verse !== "bough") return up(on) ? { on } : null;
          return { on, to: placeFor(on, on, on) };
        },
        how,
      );
      return;
    }
    const verses = could.length ? could.map((x) => x.verse) : recent ? [recent.verse] : [];
    if (!verses.length) return;
    const ways = sizeAfter(z, 1, () => waysOf(c, z, verses));
    const picked = ways.length ? ask(c, LAND, null, true, ways) : null;
    if (picked) follow(c, z, picked, { repeat: true });
  };

  // --- as time goes by --------------------------------------------------------------------------
  /** After what lasts "until the start of your next turn" has ended. */
  const turnStarts = (c: C): void => {
    const z = groveOf(c);
    if (!z) return;
    const { grove } = z;
    grove.last = grove.now;
    grove.now = [];
    grove.thicket = false;
    repeats(c, z);
  };
  const turnEnds = (c: C): void => {
    const z = groveOf(c);
    if (!z?.point) return;
    const at = { from: z.point, to: z.point };
    const far = c.position ? feetToLine(c.position, tools.spaceOf(c), at) - z.area.size : LEASH + 1;
    if (far > LEASH) tools.endZone(z, message("why.out_of_reach"));
  };
  const settle = (): void => {
    for (const z of e.zones.filter((x) => x.grove)) {
      const c = e.combatants.find((x) => x.id === z.by);
      if (!c) e.zones = e.zones.filter((x) => x !== z);
      else if (
        tools.outOfFight(c) ||
        (!knows(c, "land_sings_back") && (!up(c) || incapacitated(c)))
      )
        tools.endZone(z, message("why.source_incapacitated", { name: c.name }));
    }
  };

  return { feature, settle, turnEnds, turnStarts };
}
