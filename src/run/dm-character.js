// A character from a dungeon master's sheet, as it is right now, and back again (P44, part c).
//
// THE FORMAT. The dungeon master reads the sheet, in whatever form it is kept, and writes this down.
// test/run/dm/tamsin.json is an example. Names are as on the sheet ("Fire Bolt") or ids ("fire-bolt").
//
//   name, species, background    needed
//   class, level, subclass       for one class, or instead of the three:
//   classes                      [{ "class": "fighter", "level": 3, "subclass": "champion" }, { "class": "rogue", "level": 2 }],
//                                in the order they were taken
//   scores                       needed: the six final scores on the sheet, with every increase in them
//   skills, expertise, feats, cantrips, spellbook, prepared, masteries, forms
//                                lists of names. "prepared" has every spell of level 1 or higher that
//                                is known or prepared, for any class
//   chose                        other choices: a Fighting Style, Eldritch Invocations, Metamagic...
//   items                        [{ "item": "longsword", "count": 1, "worn": true, "attuned": true, "chargesLeft": 3 }].
//                                Only these, so no starting equipment is added. "worn" is worn or held,
//                                and one that is magic is written as for "carry" in a setup
//                                ("flame-tongue:greatsword")
//   expect                       { maxHp, ac, initiative, speed, spellSaveDc, spellAttack }: numbers on
//                                the sheet to check against. maxHp also sets the Hit Points per level,
//                                where they were rolled. ac is as things are now, Mage Armor included
//   now                          how the character is. What is left out is as after a Long Rest:
//     hp, tempHp, exhaustion, isStable, isDead, inspiration
//     deathSaves                 { "successes": 1, "failures": 2 }
//     slots                      spell slots LEFT, by level: { "1": 2, "2": 0 }
//     pactSlots                  Pact Magic slots left
//     hitDice                    Hit Dice left, by size: { "d6": 1 }
//     uses                       uses left, by the feature's name: { "Arcane Recovery": 0 }
//     conditions                 ["poisoned"]
//     concentration              a spell's name
//     lasting                    spells that last for hours: [{ "spell": "Mage Armor", "level": 1 }]
//     foretold                   Portent dice left, and others like them: [4, 17]
//
// This file only works on data. It doesn't read files, print or use the clock.

const later = () => {
  throw new Error('Characters from a sheet are not built yet.');
};

/**
 * Makes a simulator character of a sheet.
 * @param {object} sheet the format above
 * @param {{ catalog: object, coverage: object }} content from loadContent
 * @returns {{
 *   id: string, name: string,
 *   build: object|null, state: object|null,
 *   filled: string[], missing: { kind: string, name: string }[],
 *   differs: { what: string, sheet: number, simulator: number }[], problems: string[],
 * }} `build` is an engine build that createFight takes as a character, with "packs" as saveCharacter
 *   has them. `state` is its play state, for the `carried` of createFight.
 *   `filled` says which choices the sheet left open and what was chosen for them.
 *   `missing` is what the simulator doesn't have, such as a homebrew item or a spell that isn't in the
 *   SRD (`kind` is "spell", "item", "feat", "species"...). Those are left out, and are no problem,
 *   unless there is no character without them: the class, the species or the background.
 *   `differs` is where the numbers don't agree with `expect`.
 *   `problems` say in plain words why there is no character, all of them at once. Then `build` and
 *   `state` are null. A key that isn't in the format is a problem too, so that no typing error is lost
 */
export function readSheet(sheet, content) {
  return later(sheet, content);
}

/**
 * The other way round: how a character is, in the format of `now` and `items`, with everything in it,
 * also what is full. After a fight the simulator compares the one before with the one after.
 * @param {object} build
 * @param {object} state a play state, such as afterFight gives
 * @param {object} catalog
 * @returns {{ now: object, items: object[] }}
 */
export function sheetNow(build, state, catalog) {
  return later(build, state, catalog);
}

/**
 * What to change on the sheet, in plain sentences: "Hit Points: 11, was 20.", "Level 1 spell slots: 1
 * left, was 2.", "Used up: 1 Potion of Healing."
 * @param {{ now: object, items: object[] }} before from sheetNow
 * @param {{ now: object, items: object[] }} after from sheetNow
 * @returns {string[]} empty when nothing changed
 */
export function tellChanges(before, after) {
  return later(before, after);
}
