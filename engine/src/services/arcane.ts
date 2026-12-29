/**
 * Which spells are arcane magic (our addition). In Arbanis that goes by where a spell comes from, not
 * by its name. The Spellwise's Interrupting Strike needs it.
 */

import type { SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { spellcastingFor } from "../rules/combatant";
import type { SubclassTools } from "./subclasses";

/** The spell lists of the classes whose magic is arcane. */
export const ARCANE = ["wizard", "sorcerer", "warlock", "bard", "witch"];

/**
 * Whether the spell that `c` casts is arcane. A character's goes by the class list it comes from: a
 * species has none, so its innate magic isn't. A monster's is when it casts it with Intelligence or Charisma
 * and isn't a Celestial. The settings `spellwise.arcane` and `spellwise.notArcane` go before both.
 * `action` is the stat block's action that the spell is part of.
 */
export function isArcane(
  tools: Pick<SubclassTools, "view" | "typeOf"> & {
    readonly arcane: readonly string[];
    readonly notArcane: readonly string[];
  },
  c: EncounterCombatant,
  { spell, action }: { readonly spell: SpellDef; readonly action?: string },
): boolean {
  if (tools.arcane.includes(c.id)) return true;
  if (tools.notArcane.includes(c.id)) return false;
  // A verse that it is releasing right now is bardic magic, whoever carries it.
  if (c.verse?.spell === spell.id && c.released === c.verse) return true;
  const { spellcasting } = tools.view(c.id);
  if (c.character !== null)
    return ARCANE.includes(spellcastingFor(spellcasting, spell)?.list ?? "");
  const line = spellcasting.find((x) => x.source === action) ?? spellcasting[0];
  return (line?.ability === "int" || line?.ability === "cha") && tools.typeOf(c) !== "Celestial";
}
