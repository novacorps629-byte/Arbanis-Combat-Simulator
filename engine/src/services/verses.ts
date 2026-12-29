/**
 * Planted verses of the College of the Cant, a Bard subclass of Allen's own (our addition): a spell
 * that its carrier can release once. It is offered and cast like the power of an item that casts a
 * spell, with the numbers of the bard who planted it.
 */

import type { ItemPower, MagicItemDef, SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import type { CombatantSpellcasting } from "../rules/combatant";
import type { CarriedPower } from "./items";

export type Verse = NonNullable<EncounterCombatant["verse"]>;

/** What a verse goes by where an item has its own id. */
export const VERSE = "planted-verse";
const NAME = "Planted Verse";

/** How long the spell takes to cast; `null`: too long to be planted. */
export const verseTime = ({
  casting_time: time,
}: SpellDef): "action" | "bonus_action" | "reaction" | null =>
  /^Bonus Action/.test(time)
    ? "bonus_action"
    : /^Action/.test(time)
      ? "action"
      : /^Reaction/.test(time)
        ? "reaction"
        : null;

/** The verse as a power that its carrier can use. One for a trigger isn't listed: `hidden`. */
export function versePower(verse: Verse, spell: SpellDef): CarriedPower {
  const time = verseTime(spell);
  const { level, save_dc: dc, attack_bonus, modifier } = verse;
  const power = {
    id: "verse",
    name: spell.name,
    economy: time === "bonus_action" ? "bonus_action" : "action",
    spell: spell.id,
    level,
    dc,
    attack_bonus,
    modifier,
    cost: 0,
    recharge: "never",
    uses_up: false,
    classes: [],
    ...(verse.earworm || time === "reaction" ? { hidden: true } : {}),
  } satisfies ItemPower & { modifier: number };
  const magic = { id: VERSE, name: NAME, category: "verse", powers: [power] };
  return {
    item: {
      id: VERSE,
      name: NAME,
      base: null,
      magic: magic as unknown as MagicItemDef,
      qty: 1,
      equipped: true,
      active: true,
      attuned: false,
      variant: null,
    },
    instance: { id: VERSE, item: VERSE } as CarriedPower["instance"],
    power,
    spell,
    toggle: null,
    on: false,
    charges: [0],
    uses: null,
    blocked: null,
  };
}

/** The bard's numbers for a spell that somebody has released, while it lasts. */
export const verseLine = (
  c: EncounterCombatant,
  spell: Pick<SpellDef, "id">,
): CombatantSpellcasting | undefined => {
  const verse = c.released;
  if (verse?.spell !== spell.id) return undefined;
  const { ability, save_dc, attack_bonus, modifier } = verse;
  return { source: NAME, list: null, ability, save_dc, attack_bonus, modifier };
};
