/**
 * Wild Magic Sorcery (P53, our addition): the surge, what it does by the table that Allen sent, and
 * what a Sorcerer can do about it. Rows that do nothing in a fight, or that the simulator can't
 * play in full, have the simple versions that Allen approved on 25 December 2026.
 * `subclasses.ts` calls these at the same moments as its own.
 */

import { DAMAGE_TYPES, ModifierSchema, type SpellDef } from "../models/content";
import type { EffectEnd, EncounterCombatant } from "../models/encounter";
import { type ModeReason, modeReason } from "../rules/combatant";
import { adjustDamage, type DamageInstance, type Defenses, rollDamage } from "../rules/damage";
import { message } from "../rules/messages";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const SURGE = "Wild Magic Surge";
const TIDES = "tides-of-chaos";
const ASTRAL = "astral";
/** The rounds in 1 minute. */
const MINUTE = 10;

/** The rows of the table, four numbers of the d100 each, and how good each usually is in a fight. */
const ROWS: readonly { name: string; worth: number }[] = [
  { name: "surges every turn", worth: 3 },
  { name: "a visitor", worth: 4 },
  { name: "5 Hit Points every turn", worth: 4 },
  { name: "hard to resist", worth: 4 },
  { name: "a strange change", worth: 0.5 },
  { name: "quick magic", worth: 6 },
  { name: "to the Astral Plane", worth: -3 },
  { name: "greatest damage", worth: 5 },
  { name: "Resistance to all damage", worth: 9 },
  { name: "a potted plant", worth: -9 },
  { name: "short teleports", worth: 2 },
  { name: "Invisible friends", worth: 7 },
  { name: "a floating shield", worth: 4 },
  { name: "another action", worth: 8 },
  { name: "a random spell", worth: 4 },
  { name: "burning touch", worth: 0 },
  { name: "a second life", worth: 1 },
  { name: "fear", worth: -4 },
  { name: "a teleport", worth: 1 },
  { name: "a poisoned creature", worth: 0.2 },
  { name: "blinding light", worth: 1.5 },
  { name: "stolen life", worth: 6 },
  { name: "lightning", worth: 10 },
  { name: "open to Piercing damage", worth: -1 },
  { name: "energy back", worth: 3.5 },
];
const SPELLS = [
  "confusion",
  "fireball",
  "fog-cloud",
  "fly",
  "grease",
  "levitate",
  "magic-missile",
  "mirror-image",
  "polymorph",
  "see-invisibility",
] as const;

export function wildMagic(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, apart, up, foes, friends, listed, ask, says, until } = kit;

  const poolOf = (c: C, id: string) =>
    c.character === null
      ? undefined
      : tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
  const die = (c: C, sides: number, why: string): number => {
    const rolled = rng.int(1, sides);
    rng.note?.({ kind: "chance", by: c.id, dice: [rolled], total: rolled, why });
    return rolled;
  };
  const minute = (c: C): EffectEnd => ({
    at: "start",
    of: c.id,
    count: MINUTE,
    skip_current: false,
  });
  const labelOf = (row: number): string => `${SURGE}: ${ROWS[row]?.name}`;
  /** Something that lasts, which only the rules here know about. */
  const lasts = (c: C, on: C, word: string, row: number, ends: EffectEnd | null): void => {
    e.marks = e.marks.filter((m) => !(m.kind === "surge" && m.on === on.id && m.word === word));
    const label = labelOf(row);
    e.marks.push({ kind: "surge", label, by: c.id, on: on.id, ends, damage: null, word });
  };
  const has = (c: C, word: string): boolean =>
    e.marks.some((m) => m.kind === "surge" && m.on === c.id && m.word === word);
  const over = (c: C, word: string): void => {
    e.marks = e.marks.filter((m) => !(m.kind === "surge" && m.on === c.id && m.word === word));
  };
  const modifies = (c: C, on: C, row: number, gives: object): void => {
    const list = [{ modifier: ModifierSchema.parse(gives), ends: minute(c) }];
    tools.addModifiers(on, c.id, labelOf(row), list, false);
  };
  const near = (c: C, feet: number): C[] =>
    e.combatants.filter((x) => x !== c && up(x) && x.position && c.position && apart(c, x) <= feet);
  /** Up to `most` of a list, one question for each. */
  const chosen = (c: C, row: number, from: readonly C[], most: number): C[] => {
    const left = [...from];
    const out: C[] = [];
    while (left.length && out.length < most) {
      const picked = ask(c, labelOf(row), null, true, listed(left));
      const at = left.findIndex(({ id }) => id === picked);
      if (at < 0) break;
      out.push(...left.splice(at, 1));
    }
    return out;
  };
  /** Gives it another action once this one is over. */
  let again: C | null = null;

  /** One of the eight strange changes; only two of them matter in a fight. */
  const strange = (c: C, d8: number): void => {
    if (d8 === 2) modifies(c, c, 4, { size: 1 });
    else if (d8 === 6) lasts(c, c, "eye", 4, minute(c));
  };
  const randomSpell = (c: C, row: number): void => {
    const d10 = die(c, 10, labelOf(row));
    const id = SPELLS[d10 - 1] as (typeof SPELLS)[number];
    const seen = foes(c)
      .filter((x) => x.position && apart(c, x) <= 120 && tools.sees(c, x))
      .sort((a, b) => tools.view(a.id).hp - tools.view(b.id).hp);
    if (id === "fly") {
      const all = near(c, 60);
      const t = all.length ? (all[die(c, all.length, labelOf(row)) - 1] as C) : c;
      tools.castWildly(c, id, [t.id], 3);
    } else if (id === "magic-missile") {
      if (seen[0]) tools.castWildly(c, id, Array(7).fill(seen[0].id), 5);
    } else if (id === "polymorph") {
      const dc = tools.sheetOf(c)?.spellcasting.find((x) => x.list === "sorcerer")?.save_dc ?? 10;
      if (kit.fails(c, c, "wis", dc, "Polymorph")) tools.castWildly(c, id, [c.id], 4, "goat");
    } else if (["confusion", "fireball", "fog-cloud", "grease"].includes(id)) {
      tools.castWildly(c, id, null, { confusion: 4, fireball: 3 }[id as string] ?? 1);
    } else tools.castWildly(c, id, [c.id], 2);
  };
  const energy = (c: C, row: number): void => {
    const d6 = die(c, 6, labelOf(row));
    const heals = (t: C) => {
      const part = [{ dice: "2d10", bonus: 0, type: "healing" as const }];
      const { total } = rollDamage(part, { rng });
      tools.mends(t, total);
      notes.push(message("feature.heals", { name: t.name, amount: total }));
    };
    const slot = (t: C) => {
      const now = tools.sheetOf(t)?.play;
      const spent = (now?.spell_slots ?? [])
        .filter((x) => x.spent > (x.committed ?? 0))
        .sort((a, b) => a.level - b.level)[0];
      const pact = now?.pact_magic;
      if (pact?.spent && (!spent || pact.slot_level < spent.level)) {
        tools.play(t, { type: "restore_pact_slot" });
        notes.push(message("subclass.regains_slot", { name: t.name, level: pact.slot_level }));
        return;
      }
      if (!spent) return;
      tools.play(t, { type: "restore_slot", level: spent.level });
      notes.push(message("subclass.regains_slot", { name: t.name, level: spent.level }));
    };
    const ally = (worst: (x: C) => number) =>
      chosen(
        c,
        row,
        friends(c)
          .filter((x) => apart(c, x) <= 300)
          .sort((a, b) => worst(b) - worst(a)),
        1,
      )[0];
    if (d6 === 1) heals(c);
    else if (d6 === 2) {
      const t = ally((x) => tools.view(x.id).max_hp - tools.view(x.id).hp);
      if (t) heals(t);
    } else if (d6 === 3) slot(c);
    else if (d6 === 4) {
      const lacking = (x: C) =>
        x.character !== null &&
        tools.sheetOf(x)?.play.spell_slots.some((s) => s.spent > (s.committed ?? 0));
      const t = ally((x) => Number(!!lacking(x)));
      if (t) slot(t);
    } else if (d6 === 5) {
      const points = poolOf(c, "sorcery-points");
      if (points?.spent)
        tools.play(c, { type: "restore_use", key: points.key, amount: points.spent });
    } else for (let i = 1; i <= 8; i++) strange(c, i);
  };

  /** What a row of the table does. */
  const happens = (c: C, row: number): void => {
    const label = labelOf(row);
    says(c, label);
    switch (row) {
      case 0:
        lasts(c, c, "again", row, minute(c));
        break;
      case 1:
        // Only the Unicorn has a stat block in the SRD.
        if (die(c, 4, label) === 4 && c.position) tools.visits(c, "unicorn", label, minute(c));
        break;
      case 2:
        modifies(c, c, row, { regenerates: 5 });
        break;
      case 3:
        lasts(c, c, "baneful", row, minute(c));
        break;
      case 4:
        strange(c, die(c, 8, label));
        break;
      case 5:
        lasts(c, c, "quick", row, minute(c));
        break;
      case 6:
        if (!c.position) break;
        tools.sendAway({ ...c, id: `${c.id}#${ASTRAL}` }, c, label);
        lasts(c, c, ASTRAL, row, until(c, "end"));
        break;
      case 7:
        lasts(c, c, "greatest", row, minute(c));
        break;
      case 8:
        modifies(c, c, row, { resistances: [...DAMAGE_TYPES] });
        break;
      case 9:
        lasts(c, c, "plant", row, until(c, "start"));
        tools.applyTo(c, [{ type: "add_condition", condition: "incapacitated" }]);
        tools.addEffects(c, ["incapacitated"], {
          source: c.id,
          label,
          concentration: false,
          ends: until(c, "start"),
        });
        break;
      case 10:
        lasts(c, c, "hops", row, minute(c));
        break;
      case 11: {
        const side = friends(c).filter((x) => x.position && apart(c, x) <= 30);
        for (const x of [c, ...chosen(c, row, side, 3)]) {
          if (tools.conditionsOf(x).has("invisible")) continue;
          tools.applyTo(x, [{ type: "add_condition", condition: "invisible" }]);
          tools.addEffects(x, ["invisible"], {
            source: c.id,
            label,
            concentration: false,
            ends: minute(c),
            ends_on: ["acting"],
          });
        }
        break;
      }
      case 12:
        modifies(c, c, row, { ac: 2, unaffected_by: ["magic-missile"] });
        break;
      case 13:
        again = c;
        break;
      case 14:
        randomSpell(c, row);
        break;
      case 16:
        lasts(c, c, "reborn", row, null);
        break;
      case 17: {
        const [by] = foes(c)
          .filter((x) => x.position && tools.sees(c, x))
          .sort((a, b) => apart(c, a) - apart(c, b));
        if (!by || kit.immune(by, c, "frightened")) break;
        tools.applyTo(c, [{ type: "add_condition", condition: "frightened" }]);
        if (!tools.conditionsOf(c).has("frightened")) break;
        const ends = until(c, "end");
        tools.addEffects(c, ["frightened"], { source: by.id, label, concentration: false, ends });
        break;
      }
      case 18: {
        const to = tools.goesTo(c, label, 60, false);
        if (to) tools.teleport(c, to);
        break;
      }
      case 19: {
        const all = near(c, 60);
        const t = all.length ? all[die(c, all.length, label) - 1] : undefined;
        if (!t || kit.immune(c, t, "poisoned")) break;
        tools.applyTo(t, [{ type: "add_condition", condition: "poisoned" }]);
        if (!tools.conditionsOf(t).has("poisoned")) break;
        // 1d4 hours: longer than any fight.
        const how = { source: c.id, label, concentration: false, ends: null };
        tools.addEffects(t, ["poisoned"], how);
        break;
      }
      case 20:
        lasts(c, c, "glare", row, minute(c));
        break;
      case 21:
      case 22: {
        const seen = foes(c)
          .filter((x) => x.position && apart(c, x) <= 30 && tools.sees(c, x))
          .sort((a, b) => tools.view(a.id).hp - tools.view(b.id).hp);
        const [dice, type] =
          row === 21 ? (["1d10", "necrotic"] as const) : (["4d10", "lightning"] as const);
        let gained = 0;
        tools.together(() => {
          for (const x of chosen(c, row, seen, 3)) {
            rng.note?.({ kind: "because", by: c.id, dice: [], why: label });
            const { total } = rollDamage([{ dice, bonus: 0, type }], { rng });
            const before = tools.view(x.id);
            tools.hurt(c, x, [{ amount: total, type }], label);
            const after = tools.view(x.id);
            gained += Math.max(0, before.hp + before.temp_hp - after.hp - after.temp_hp);
          }
        });
        if (row === 21 && gained) {
          tools.mends(c, gained);
          notes.push(message("feature.heals", { name: c.name, amount: gained }));
        }
        break;
      }
      case 23:
        for (const x of [c, ...near(c, 30)]) lasts(c, x, "pierced", row, minute(c));
        break;
      case 24:
        energy(c, row);
        break;
    }
  };
  /** Rolls on the table. `again`: from the row that says to, which doesn't count a second time. */
  const surges = (c: C, repeated = false): void => {
    const rolls = () => Math.ceil(die(c, 100, SURGE) / 4) - 1;
    const first = rolls();
    let row = first;
    if (knows(c, "controlled_chaos")) {
      const second = rolls();
      const ways = [...new Set([first, second])]
        .sort((a, b) => (ROWS[b]?.worth ?? 0) - (ROWS[a]?.worth ?? 0))
        .map((x) => ({ id: `row:${x}`, label: ROWS[x]?.name ?? "" }));
      const picked = ways.length > 1 ? ask(c, "Controlled Chaos", null, true, ways) : null;
      row = picked ? Number(picked.split(":")[1]) : Number(ways[0]?.id.split(":")[1]);
    }
    if (repeated && row === 0) return;
    happens(c, row);
  };

  // --- the moments it is called at -------------------------------------------------------------
  /** After any spell: what waited for this one is used up. */
  const spent = (c: C, spell: SpellDef): void => {
    if (spell.mechanics?.save) over(c, "baneful");
    if (spell.mechanics?.damage.length) over(c, "greatest");
  };
  /** After a spell cast with a slot. */
  const stirs = (c: C, spell: SpellDef): void => {
    if (e.round === 0 || !knows(c, "wild_magic_surge") || !spell.lists.includes("sorcerer")) return;
    // The spell brings Tides of Chaos back, whether the surge it owes is rolled or chosen.
    const tides = poolOf(c, TIDES);
    const owed = !!tides?.spent;
    if (tides && owed) tools.play(c, { type: "restore_use", key: tides.key });
    const tamed = poolOf(c, "tamed-surge");
    if (tamed && tamed.spent < tamed.max) {
      const ways = ROWS.slice(0, -1)
        .map(({ name, worth }, x) => ({
          id: `row:${x}`,
          label: name,
          worth: worthNow(c, x, worth),
        }))
        .sort((a, b) => b.worth - a.worth);
      const wise = (ways[0]?.worth ?? 0) >= 8;
      const options = ways.map(({ id, label }) => ({ id, label }));
      const picked = ask(c, "Tamed Surge", null, wise, options);
      if (picked) {
        tools.play(c, { type: "use", key: tamed.key });
        happens(c, Number(picked.split(":")[1]));
        return;
      }
    }
    if (owed) surges(c);
    else if (!c.features_used.includes(SURGE)) {
      c.features_used.push(SURGE);
      if (die(c, 20, SURGE) === 20) surges(c);
    }
  };
  /** How good a row is as things stand. */
  const worthNow = (c: C, row: number, worth: number): number => {
    const close = foes(c).filter((x) => x.position && apart(c, x) <= 30).length;
    if (row === 22) return 4 * Math.min(3, close);
    if (row === 21) return 2 * Math.min(3, close);
    return worth;
  };
  const turnStarts = (c: C): void => {
    if (up(c) && has(c, "again")) surges(c, true);
  };
  const turnEnds = (c: C): void => {
    if (!up(c) || !c.position) return;
    for (const m of e.marks.filter((x) => x.kind === "surge" && x.word === "glare")) {
      const by = e.combatants.find((x) => x.id === m.on);
      if (!by || by === c || !by.position || apart(by, c) > 5) continue;
      if (kit.immune(by, c, "blinded")) continue;
      tools.applyTo(c, [{ type: "add_condition", condition: "blinded" }]);
      if (!tools.conditionsOf(c).has("blinded")) continue;
      const ends = { at: "end" as const, of: c.id, count: 1, skip_current: true };
      const how = { source: by.id, label: m.label, concentration: false, ends };
      tools.addEffects(c, ["blinded"], how);
    }
  };
  const settle = (): void => {
    if (again) {
      again.used.action = false;
      again.attacks_left = 0;
      again = null;
    }
    for (const c of e.combatants) {
      if (c.away?.by === `${c.id}#${ASTRAL}` && !has(c, ASTRAL)) tools.comesBack(c);
      if (has(c, "reborn") && tools.isDead(c)) {
        over(c, "reborn");
        tools.revives(c, 1, "Reincarnate");
      }
    }
  };
  /** Disadvantage on the save of whoever its next spell is for. */
  const saveModes = (c: C, t: C): ModeReason[] =>
    has(c, "baneful")
      ? [modeReason("disadvantage", message("reason.lasting", { name: t.name, label: labelOf(3) }))]
      : [];
  /** The blow that would drop a potted plant only breaks the pot: its Hit Points stay as they were. */
  const breaks = (t: C): number | null => {
    if (!has(t, "plant")) return null;
    const { hp } = tools.view(t.id);
    over(t, "plant");
    for (const x of e.effects.filter((y) => y.target === t.id && y.label === labelOf(9)))
      tools.endEffect(x, message("why.duration_over"));
    return hp;
  };
  /** The damage to someone the table has left open to it, twice what it would be. */
  const exposed = (
    t: C,
    instances: readonly DamageInstance[],
    defenses: Defenses,
  ): DamageInstance[] | null => {
    const plant = has(t, "plant");
    if (!plant && !has(t, "pierced")) return null;
    const known = defenses.vulnerabilities ?? [];
    return instances.map((d) => {
      if (!plant && d.type !== "piercing") return d;
      if (known.includes("all") || (d.type && known.includes(d.type))) return d;
      const wanted = 2 * adjustDamage(d, defenses).amount;
      let { amount } = d;
      while (adjustDamage({ ...d, amount }, defenses).amount < wanted) amount++;
      return { ...d, amount };
    });
  };

  return { breaks, exposed, has, saveModes, settle, spent, stirs, turnEnds, turnStarts };
}
