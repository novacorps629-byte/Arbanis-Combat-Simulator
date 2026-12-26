/**
 * The Trickery Domain (P53, our addition), from the sheet that Allen checked against the 2024
 * Player's Handbook: the Blessing of the Trickster, and the illusion of Invoke Duplicity, which is a
 * zone of one square that stops nobody. `subclasses.ts` calls these at the same moments as its own.
 */

import type { SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { ZoneSchema } from "../models/encounter";
import { type ModeReason, modeReason } from "../rules/combatant";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const DUPLICITY = "Invoke Duplicity";
const TRANSPOSITION = "Trickster's Transposition";
const IMPROVED = "Improved Duplicity";
const BLESSING = "Blessing of the Trickster";

export function duplicitySubclass(tools: SubclassTools, kit: SubclassKit) {
  const { e, notes } = tools;
  const { knows, apart, up, foes, friends, ask, says } = kit;

  const zoneOf = (c: C) => e.zones.find((z) => z.double && z.by === c.id);
  /** The illusion, as if its caster stood there. */
  const doubleOf = (c: C): C | null => {
    const zone = zoneOf(c);
    if (!zone?.point || !c.position) return null;
    return { ...c, position: { ...zone.point }, altitude: zone.double?.altitude ?? 0 };
  };

  const canSee = (t: C, double: C) =>
    !tools.conditionsOf(t).has("blinded") && tools.seesSpace(t, double);
  /** "You have Advantage … if both you and your illusion are within 5 feet of a creature that can see it". */
  const modes = (c: C, t: C): ModeReason[] => {
    const why = () => [
      modeReason("advantage", message("reason.lasting", { name: t.name, label: DUPLICITY })),
    ];
    for (const by of e.combatants) {
      if (by !== c && !tools.allied(by.id, c)) continue;
      const double = doubleOf(by);
      if (!double || apart(double, t) > 5) continue;
      if (knows(by, "improved_duplicity")) return why();
      if (by === c && apart(c, t) <= 5 && canSee(t, double)) return why();
    }
    return [];
  };

  /** The illusion goes there, and perhaps changes places with its caster. */
  const place = (c: C, at: AirPoint): void => {
    const { altitude = 0 } = at;
    const old = zoneOf(c);
    if (old) {
      old.point = { x: at.x, y: at.y };
      old.double = { altitude };
    } else {
      const id = `zone-${e.next_effect++}`;
      e.zones.push(
        ZoneSchema.parse({
          id,
          spell: "minor-illusion",
          label: DUPLICITY,
          by: c.id,
          point: { x: at.x, y: at.y },
          area: { shape: "cube", size: 5 * tools.spaceOf(c) },
          save: null,
          triggers: [],
          concentration: false,
          double: { altitude },
          ends: { at: "start", of: c.id, count: 10, skip_current: false },
        }),
      );
      e.marks = e.marks.filter((m) => !(m.kind === "doubled" && m.by === c.id));
      e.marks.push({
        kind: "doubled",
        label: DUPLICITY,
        by: c.id,
        on: c.id,
        ends: null,
        damage: null,
        word: id,
      });
    }
    if (!knows(c, "tricksters_transposition") || !c.position) return;
    const from: AirPoint = { ...c.position, altitude: c.altitude };
    const zone = zoneOf(c);
    if (!zone) return;
    // Worth it to get away from more enemies than there are, when it is hurt.
    const near = (x: C) => foes(c).filter((t) => apart(x, t) <= 5).length;
    const { hp, max_hp } = tools.view(c.id);
    const wise = near(c) > near({ ...c, position: { x: at.x, y: at.y }, altitude });
    if (!ask(c, TRANSPOSITION, null, wise && hp <= max_hp / 2)) return;
    tools.checkTeleport(c, TRANSPOSITION, 120, { x: at.x, y: at.y, altitude });
    tools.teleport(c, { x: at.x, y: at.y, altitude });
    zone.point = { x: from.x, y: from.y };
    zone.double = { altitude: from.altitude ?? 0 };
    says(c, TRANSPOSITION);
  };

  const feature = (
    c: C,
    t: C,
    f: FeatureActionLine,
    more: { to?: AirPoint; targets: readonly C[] },
  ): boolean => {
    const at = more.to && { ...more.to, x: Math.floor(more.to.x), y: Math.floor(more.to.y) };
    switch (f.subclass) {
      case "blessing_of_the_trickster":
        if (
          t !== c &&
          (!tools.allied(t.id, c) || apart(c, t) > 30 || tools.isDead(t) || t.defeated)
        )
          tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        e.marks = e.marks.filter((m) => !(m.kind === "sly" && m.by === c.id));
        e.marks.push({
          kind: "sly",
          label: BLESSING,
          by: c.id,
          on: t.id,
          ends: null,
          damage: null,
        });
        return true;
      case "invoke_duplicity":
        tools.checkPlace(c, f.name, 30, at);
        // A new illusion takes the place of an old one, which ends.
        ends(c);
        place(c, at as AirPoint);
        return true;
      case "move_duplicity": {
        const double = doubleOf(c);
        if (!double)
          tools.fail(message("refusal.only_while_active", { name: c.name, feature: DUPLICITY }));
        tools.checkPlace(c, f.name, 120, at);
        const { x, y, altitude = 0 } = at as AirPoint;
        const d = apart(double as C, { ...c, position: { x, y }, altitude });
        if (d > 30) tools.fail(message("refusal.point_feet_away_out_2", { d, spell: f.name }));
        place(c, { x, y, altitude });
        return true;
      }
      case "end_duplicity":
        if (!zoneOf(c))
          tools.fail(message("refusal.only_while_active", { name: c.name, feature: DUPLICITY }));
        ends(c);
        return true;
      default:
        return false;
    }
  };

  /**
   * "You can cast spells as though you were in the illusion's space, but you must use your own
   * senses": puts the caster there. What it returns brings it back once the spell is cast.
   */
  const standsIn = (c: C, spell: SpellDef, targets: readonly string[]): (() => void) => {
    const double = doubleOf(c);
    if (!double?.position || !c.position)
      return tools.fail(message("refusal.only_while_active", { name: c.name, feature: DUPLICITY }));
    const m = spell.mechanics;
    if (m?.teleports || m?.arrives || m?.brings)
      tools.fail(message("refusal.cant_cast", { name: c.name, spell: spell.name }));
    for (const id of targets) {
      const t = e.combatants.find((x) => x.id === id);
      if (t && t !== c && !tools.sees(c, t))
        tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
    }
    const { position, altitude } = c;
    c.position = double.position;
    c.altitude = double.altitude;
    says(c, DUPLICITY);
    return () => {
      c.position = position;
      c.altitude = altitude;
    };
  };

  /** The illusion is over: Improved Duplicity heals its caster, or someone beside it. */
  const ends = (c: C): void => {
    const mark = e.marks.find((m) => m.kind === "doubled" && m.by === c.id);
    if (!mark) return;
    const last = doubleOf(c) ?? places.get(c.id) ?? null;
    e.zones = e.zones.filter((z) => !(z.double && z.by === c.id));
    e.marks = e.marks.filter((m) => m !== mark);
    if (!knows(c, "improved_duplicity")) return;
    const lost = (x: C) => tools.view(x.id).max_hp - tools.view(x.id).hp;
    const near = [c, ...(last ? dying(c).filter((x) => apart(last, x) <= 5) : [])]
      .filter((x) => lost(x) > 0 && !tools.isDead(x))
      // Someone who is down first, and then whoever has the smallest part left.
      .sort(
        (a, b) =>
          tools.view(a.id).hp / tools.view(a.id).max_hp -
          tools.view(b.id).hp / tools.view(b.id).max_hp,
      );
    if (!near.length) return;
    const picked = near.length > 1 ? ask(c, IMPROVED, null, true, kit.listed(near)) : near[0]?.id;
    const t = near.find(({ id }) => id === picked);
    if (!t) return;
    const level = tools.sheetOf(c)?.classes.find((x) => x.class_id === "cleric")?.level ?? 0;
    const amount = Math.min(level, lost(t));
    says(c, IMPROVED, t);
    tools.mends(t, level);
    notes.push(message("feature.heals", { name: t.name, amount }));
  };
  /** Its friends, also those at 0 Hit Points. */
  const dying = (c: C): C[] => [
    ...friends(c),
    ...e.combatants.filter((x) => x !== c && tools.allied(x.id, c) && !up(x) && x.position),
  ];
  /** Where each illusion was as this action began, for when its zone ends by itself. */
  const places = new Map(
    e.combatants.flatMap((c) => {
      const double = doubleOf(c);
      return double ? [[c.id, double] as const] : [];
    }),
  );
  const settle = (): void => {
    for (const mark of e.marks.filter((m) => m.kind === "doubled")) {
      const c = e.combatants.find((x) => x.id === mark.by);
      if (!c) {
        e.zones = e.zones.filter((z) => z.id !== mark.word);
        e.marks = e.marks.filter((m) => m !== mark);
      } else if (!zoneOf(c) || !up(c) || tools.conditionsOf(c).has("incapacitated")) ends(c);
    }
  };

  return { feature, modes, settle, standsIn };
}
