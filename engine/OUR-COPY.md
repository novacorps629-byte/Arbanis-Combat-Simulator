# Our copy of srd-rules-engine

- **Source:** https://github.com/luigibrb/srd-rules-engine, by Luigi Barba and contributors
- **Commit:** 4c9f4e2695633628a8696394d23c6399ad2b98bd (3 November 2026)
- **Copied:** 2026-12-24, for piece P02
- **License:** the code is under the MIT License (LICENSE). The rules content is from the SRD 5.2.1, under CC BY 4.0 (DATA-SOURCES.md). Both files are unchanged.
- **Left out:** `.git`, `.github` and `CLAUDE.md`

This is a plain copy, not a fork. Never fork the original on GitHub, because a fork of a public repository is public too. Take newer versions only when Allen asks.

Install with `npm ci --ignore-scripts`.

## Our changes

Every change to a file in this folder is listed here with its reason.

### Hagstone: a reaction that makes a hit be rolled again (P02, 2026-12-24)

The engine's reactions to a roll could only add or subtract. `modifies_roll` now also takes `sign: reroll`: once an enemy's attack roll is known to hit the reactor or an ally, the attacker rolls the d20 again and the lower one counts, so a Critical Hit can be lost. The range is measured to the creature that was hit. It costs what the action costs (a use and the Reaction).

- `src/models/content.ts`, `src/rules/sheet.ts`: the new value.
- `src/rules/combatant.ts`: `rerollHit`, used by weapon attacks.
- `src/rules/casting.ts`: the same for spell attacks.
- `src/services/encounter.ts`: who may use it (side, range, Reaction, uses left).
- `src/messages/en.ts`: the line in the log.
- `schemas/`: regenerated with `npm run content`.

The reactor must also see the creature it needs to see, since P06. Not covered yet: a second reactor rerolling the same hit after the first.

### Speed: each character sheet is worked out once (P02, 2026-12-24)

The engine worked out every character's whole sheet again each time it needed any number from it, many times an action. `src/services/play.ts` now keeps the sheet for each build and for the parts of the state it depends on (choices, inventory, conditions, exhaustion, active features). HP and spent resources are still read fresh each time. The same seeds give the same logs, byte for byte, with and without this change, and fights run about eight times faster.

### One engine test corrected for Windows (P02, 2026-12-24)

`tests/api.test.ts` compared file names written with `/` against Windows names written with `\`, so it failed on Windows whatever the engine did (839 of 840 passed there). The names are now turned into the `/` form first. What the test checks is the same, and on Windows it now really checks it.

### Our own grid can answer for the engine (P16, 2026-12-24)

The engine's map has no height, light, smoke, doors, windows or marked cover. Instead of adding them here, the fight's context now takes an optional `grid`, which `src/core/engine-grid.js` makes from our maps. With it, the engine asks our grid for distances, steps and their cost, cover, the squares of an area, and who can see whom. Without it, everything works as before.

- `src/rules/grid.ts`: what a `grid` must answer (`CallerGrid`, `Senses`), and asking it for steps.
- `src/services/encounter.ts`: asking it everywhere else. Two things are new and only happen with a `grid`: attacks have Disadvantage against a target the attacker can't see and Advantage from one the target can't see, and an enemy that can't see you doesn't hinder your ranged attacks. Hiding is allowed when no enemy can see you.
- `src/services/options.ts`: uses the same cover as the attacks.
- `src/models/encounter.ts`, `src/rules/areas.ts`: an area's point can be the middle of a square (such as 7.5, 1.5) as well as a corner.
- `src/index.ts`, `src/messages/en.ts`: the new types, and the line in the log.
- `schemas/`: regenerated with `npm run content`.

### Every die says what it was for (P04, 2026-12-24)

The engine gave the dice of an action as a bare list. The random generator given to it can now have a `note` function. Each roll tells it who rolled, every die, the bonus and the result: attacks, damage, saves, checks, Initiative, Death Saving Throws, Recharge, Hit Dice, healing items, and the dice that Reactions add. It also hears about cover, the damage taken after Resistance and Temporary HP, healing, and where a new turn starts. The event log is made from this. Without a `note` function nothing changes, and the dice are rolled in the same order as before.

- `src/rules/rng.ts`: the notes (`RollNote`), and `passNotes`.
- `src/rules/combatant.ts`, `src/rules/damage.ts`, `src/rules/casting.ts`, `src/services/play.ts`, `src/services/encounter.ts`: giving them. `rollSavingThrow` takes `why`, for saves that aren't the action's own, such as Concentration.

### Three traits that were only text (P04, 2026-12-24)

- A part of a creature's damage can have `when: advantage`, and then only counts when the attack roll had Advantage (the goblins' extra 1d4). The chances that `options.ts` gives count it the same way.
- `save_advantage: bloodied` gives Advantage on every save while Bloodied (the Berserker's Bloodied Frenzy).
- `fortitude` is Undead Fortitude: a Constitution save, DC `dc` plus the damage taken, to drop to 1 Hit Point instead of 0, unless some of the damage is of a type in `stopped_by` or it's a Critical Hit.

`src/models/content.ts`, `src/rules/combatant.ts`, `src/services/encounter.ts` and `src/messages/en.ts`, with `schemas/` regenerated. Our own `content/srd/patches.json` switches them on for the creatures.

### Smaller changes for our layer (P04, 2026-12-24)

- `src/rules/combatant.ts`: a creature's "Melee or Ranged Attack Roll" can be thrown. Before, it could only be used in melee.
- `src/rules/grid.ts`, `src/services/previews.ts`, `src/models/previews.ts`: every square in `reachableSquares` comes with the `path` of the cheapest way there. This is how we get round the first movement problem listed below.
- `src/index.ts`: `seesSpace` can be used from outside, to work out what a side can see. The list of public names in `tests/__snapshots__/api.test.ts.snap` has that one name more, updated the way the test's own comment says to.
- `src/services/play.ts`, `src/services/encounter.ts`: a character's size is looked up without working out the rest of the sheet, because every distance asks for it.
- `CHANGELOG.md`: one line that points here.

### Climbing, flying, crawling, falling and pushes (P05, 2026-12-24)

The engine only spent walking Speed on flat ground, let a Prone creature walk, and described a push without moving anyone.

- `src/models/encounter.ts`: a creature has an `altitude`, feet above the ground under it. The squares of a `path`, and `place`, can have one too. A move can be `onward`: a piece of a longer one, which may end in a space it's only passing through. `dash` takes a `speed`.
- `src/rules/grid.ts`: what a step costs when crawling, climbing with a Climb Speed, or flying. A caller's `grid` is told which of these it is, and can answer two more questions: whether the ground stops a push, and how far it drops.
- `src/services/encounter.ts`: `speedOf` gives each Speed. `moverOf` says what a step takes, with the cheapest Speed that still has movement left, and is what the engine's own moves use. A Frightened creature can't step closer to what it fears. Pushes from Shove, the Push mastery, Open Hand Technique and Forceful Blow move the target straight away, square by square, until something is in the way, and count as entering areas. A creature falls when it's pushed over a drop of 10 feet or more, or when it's in the air and Prone, Incapacitated, without a Fly Speed or at 0 HP. Falling does 1d6 for each 10 feet. A Grapple ends when the two are too far apart. Ending a turn in another creature's space gives the Prone condition.
- Told to move to a square, a creature now walks round a fallen one when crossing it would cost too much. This was a problem listed below.
- `src/rules/areas.ts`: an area from a caller's `grid` can say whether it reaches a creature in the air.
- `src/rules/rng.ts`: the note `because`, for dice that come from falling and not from the action.
- `src/models/events.ts`, `src/services/events.ts`: the `moved` event gives the altitude, and comes for going straight up or down.
- `src/index.ts`: `moverOf`, `spaceTakenBy` and `zoneArea` can be used from outside, and are in the list of public names.
- `src/messages/en.ts`: the lines in the log. `schemas/`: regenerated.

In the trial's Fight 1, one of the ten saved fights changed (seed 7): a Prone Cleric walked 30 feet there, and now has to crawl. Its fingerprint was saved again. The other nine are the same, die for die.

### Reactions for monsters, and before a roll (P06, 2026-12-24)

The engine could only stop for a character's Reaction after a roll. An action can now also stop for these, in initiative order from the creature whose turn it is:

- **Parry.** A monster's action can have `parry`, the number it adds to its AC against one melee attack that hits it. It is asked for every such hit except a natural 20, and `recommended` says whether it would make the attack miss. The engine doesn't track what a creature holds, so its weapon is taken to be in its hand, unless it is told otherwise (see the stage 1 corrections below).
- **Redirect Attack.** A monster's action can have `redirect`. The creature swaps places with a Small or Medium ally within 5 feet, and that ally is the target instead. The new setting `redirect` says whether it is asked before the roll or once the attack is known to hit.
- **Before a roll.** `modifies_roll` takes `when: before`, and then the reaction is asked for before any die is rolled. It can give Advantage or Disadvantage, or replace the d20 with a set number (`sign: replace`). `against` limits it to rolls aimed at the reactor, and `sees` says whom it must see.

A decision can now carry `options` (when there is more than yes or no) and `about` (the moment, who is rolling, and the target), and an answer can be the id of an option.

- `src/models/content.ts`, `src/models/encounter.ts`, `src/rules/sheet.ts`: the new values.
- `src/rules/combatant.ts`, `src/rules/casting.ts`: using them, for weapon attacks and spell attacks.
- `src/services/encounter.ts`: who may react, and the swap. `src/rules/rng.ts`: a note for the swap.

### Dice, AC, Speed and Advantage that change for a while (P06, 2026-12-24)

A spell can have `modifiers`, and the new action `modify` gives one directly. A modifier adds a die or a number to some kinds of roll or takes it away, gives Advantage or Disadvantage, or changes AC or Speed, until its time is up or the caster's Concentration ends. The same effect from two casters counts once. No SRD spell has any yet, because the spells are piece P07.

- `src/models/content.ts`, `src/models/encounter.ts`, `src/models/events.ts`, `src/services/events.ts`, `src/services/lifetimes.ts`, `src/services/encounter.ts`, `src/rules/combatant.ts`, `src/rules/casting.ts`.

### Sight counts in more places (P06, 2026-12-24)

- `src/rules/grid.ts`, `src/services/encounter.ts`: our grid is told who is Blinded or Invisible. Reactions, spells aimed at "a creature you can see" and the fear of someone you can see now need sight.
- A lasting area can have `obscures`, so that a spell can fill part of the map with fog, smoke or Darkness, and an area can stay on the map without doing anything else.
- `src/index.ts`: `canSee` and `canReact` can be used from outside. The list of public names in `tests/__snapshots__/api.test.ts.snap` has those two more, updated the way the test's own comment says to.

### Petrified monsters (P06, 2026-12-24)

`src/rules/combatant.ts`, `src/services/encounter.ts`: a Petrified monster now has Resistance to all damage and can't be Poisoned, as the condition says. Before, only characters did.

### Concentration and Temporary Hit Points (P06, 2026-12-24)

`src/rules/damage.ts`: any damage taken calls for a Concentration save, also when Temporary Hit Points take all of it, and the DC counts all the damage. Before, only the damage that got past them counted. Allen decided this (D37 in Rulings). `docs/ARCHITECTURE.md` says so too, and `tests/damage.test.ts` has a test for it.

`src/messages/en.ts` has the lines for all of P06, and `schemas/` and `src/content/data/` are regenerated with `npm run content`.

### Spells that last, change and end (P07, 2026-12-24)

New fields for a spell's mechanics, all optional, so nothing changes for a spell without them. `src/models/content.ts` says what each one means, and `src/models/encounter.ts`, `src/rules/casting.ts` and `src/services/encounter.ts` carry them out.

- Saves: `ignores_cover` (Sacred Flame), `advantage_sizes` (Ensnaring Strike), `sleepless_succeed` (Sleep), `grounded` (Entangle) and `spares` (who an area leaves out). A save that succeeds without a roll is now noted for the log too.
- Conditions: `worsens_to`, `wakes` (Sleep), `repeat_on_damage`, `held` (Hideous Laughter), `escape_by_others` and `turn_damage` (Ensnaring Strike).
- The spell: `ends_when_free` ends Concentration once nobody is affected. `only_types` limits the targets, `removes` ends a condition (Lesser Restoration), `stabilizes` and `range_doubles` are Spare the Dying, `creates` puts an item in the caster's inventory (Goodberry), `pulls` is Thorn Whip, `weapon_bonus` is Magic Weapon, `force` is Spiritual Weapon and `commands` is Command. `no_combat_effect` marks a spell that does nothing in a fight.
- Modifiers: `from_types` and `prevents` (Protection from Evil and Good), `once` (Vicious Mockery) and `weapon`.
- Actions: `wake`, `use_item` and `strike`, a `target` for `escape`, `weapon` and `word` for `cast`, and `extra` for a move that isn't part of the creature's own movement.
- Bless and Bane count for Death Saving Throws (`src/services/play.ts` takes a `bonus`).

The Command mark only keeps the word. `src/handlers/command.js`, outside the engine, carries it out.

### Class, species and feat features (P07, 2026-12-24)

- Heroic Inspiration rolls a failed attack or save again as a decision of its own, `heroic_inspiration`, and the result keeps both numbers. `set_inspiration` gives or takes it.
- Savage Attacker rolls the weapon's dice twice, keeps the higher total and gives the other dice in `unused`.
- A feature can have an `area` (Breath Weapon), take the place of one attack (`economy: attack`), take as long as its spell (`economy: spell`), give an attack with any weapon (`attacks: "*"`) and add to one's own roll without a Reaction (`own_roll_free`, Guided Strike).
- A feature can cast the spell that was picked for it (`$spell`, Magic Initiate). `src/content/catalog.ts` doesn't look such a spell up, and lets a potion be starting equipment.
- Gear can have `stabilizes` (Healer's Kit) and `restores` (Goodberry).
- `src/rules/sheet.ts` and `src/services/options.ts` give and list all of this. `src/index.ts` exports `creatureTypeOf`, and the list of public names in `tests/__snapshots__/api.test.ts.snap` has it too.

`src/messages/en.ts` has the lines for all of P07, and `schemas/` is regenerated with `npm run content`.

### The witch (P08, 2026-12-24)

What the build kit witch needs, as new fields that change nothing for content without them. `src/models/content.ts` says what each one means.

- **Spell slots of her own:** `progression: own` with `own_slots`. They don't count for multiclassing yet.
- **Curses:** a condition can have `first_attack_only` (Evil Eye), `speed_halved` and `no_reactions` (Heavy Limbs), and `curse`. A feature's save with `curse: true` gives the use back on a success and leaves a `curse_resisted` mark, and on a failure it is repeated at the end of each turn except the first (`too_soon`). A combatant's `attacked` says whether it has made an attack roll on its own turn.
- **Charms:** a save with `until_its_turn` (Knotted Cord). `marks_fate` leaves a `fated` mark, and a Reaction with `fate` can then spend that resource instead of the Reaction, through `fate: true` on the action or as a second choice for a roll. `src/handlers/knotted-cord.js`, outside the engine, says when the Cord can be used.
- **Brews:** a magic item can have `temp_hp`, or `throws` with a spell and a save DC. `use_item` takes an `area` for those.
- **Crann:** an action with `economy: before_fight`, a `turn` in a summon request, and an attack with `hunts_cursed` and damage with `when: cursed`.
- `src/index.ts` exports `monsterDef`, the stat block of a creature with a summoned one's numbers filled in, and `tests/__snapshots__/api.test.ts.snap` has it too.

The rest is in `src/services/encounter.ts`, `src/services/lifetimes.ts`, `src/services/options.ts`, `src/rules/sheet.ts`, `src/rules/combatant.ts`, `src/rules/damage.ts` and `src/content/catalog.ts`. `src/messages/en.ts` has the lines, and `schemas/` is regenerated with `npm run content`.

### Spells that last for hours, Shield and shared healing (P11, 2026-12-24)

- `lasts` in a spell's mechanics is for Mage Armor and Aid, which outlast a fight. A character's state keeps them in `lasting`, and `add_lasting` and `remove_lasting` change it. The sheet works out Armor Class and maximum Hit Points from it. A Long Rest ends them, and putting on armor ends Mage Armor. `lasting` is part of the key in `playedSheet`.
- `shields` is for the spell Shield: a decision of the kind `parry`, for melee and ranged hits, that takes a spell slot and lasts until the start of the caster's next turn.
- `save.disadvantage_types` (Shatter against a Construct) and `zone.moves` (Moonbeam). `move_zone` takes the zone's caster as `id`, who then pays with a Magic action.
- A feature's action can have a Sphere at a point, leave creatures out and heal one creature in it (Land's Aid), and can share out Hit Points among the Bloodied, none past half (`shares`, Preserve Life).
- `short_rest` takes `recover_slots` for Arcane Recovery.
- Darts, rays and beams left over after a target is defeated are lost. Before, the engine stopped with an error.

These are in `src/models/content.ts`, `src/models/state.ts`, `src/models/encounter.ts`, `src/rules/sheet.ts`, `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/services/play.ts`, `src/services/encounter.ts` and `src/services/events.ts`. `src/messages/en.ts` has the lines, and `schemas/` is regenerated with `npm run content`. The tests are in `test/rules/comparison.rules.js`, outside the engine.

### Corrections to the stage 1 creatures (2026-12-24)

- The fight's context takes an optional `empty_handed`, the ids of combatants that hold no weapon now. They can't Parry, which needs "while holding a weapon". Our `src/rules/hands.js` keeps track of it.
- `creatureTypeOf` leaves out the tags in parentheses, so a "Fey (Goblinoid)" is Fey for Protection from Evil and Good and everything else that asks.

Both are in `src/services/encounter.ts`.

### Corrections to the stage 1 spells (2026-12-24)

Found by comparing the spells with the SRD PDF. `test/rules/spells-srd.rules.js`, outside the engine, has a test for each.

- `pushes` in a spell's mechanics moves whoever fails the save straight away from the caster (Thunderwave).
- An area can have a `height`, for a Cylinder (Moonbeam: 40 feet). Our own grid uses it; the engine's has no height.
- `save.grounded` also counts while an area lasts, so Grease leaves creatures in the air alone until they land in it.
- Faerie Fire gives Advantage only to an attacker who can see the creature.
- Spare the Dying is listed for targets within its doubled range. Before, only casting it knew the range.

These are in `src/models/content.ts`, `src/models/encounter.ts`, `src/services/encounter.ts` and `src/services/options.ts`, and `schemas/` is regenerated with `npm run content`.

### Ready, Reactions to a damage roll, special Speeds, jumping and dragging (P19, 2026-12-24)

- **Ready.** A readied action can wait without a target, and can be an action with a save. `release` takes `with`: the target, the targets, the area or the word, chosen when the trigger comes. A readied action with a save spends the Reaction, as an attack does. Holding a spell that needs no Concentration of its own ends when it is let go. A move with `apart` is a readied one: it has the creature's whole Speed, apart from what it moved on its turn. A `release` that is `onward` is one attack of a readied Multiattack: the Reaction is spent with the first, and `with` can name another `attack` for the next. When to ask, and about which trigger, is for our `src/rules/ready.js`.
- **Reactions to a damage roll.** `modifies_roll` can list `damage`, and then the Reaction is asked for after the damage dice are rolled and before anyone takes the damage. Cutting Words has it (page 35). The moment is `damage_rolled`, and the generator gets a note through `damage`.
- **Special Speeds.** A feature's effects can have the targets `speed.climb`, `speed.fly` and `speed.swim`. With `add`, the default, it is the creature's Speed plus the value, and with `set` a number of feet. A modifier can lend one for a while, in `speeds`. The sheet gives them as `special_speeds`, and `speedOf` counts them. Second-Story Work, Roving and Gift of the Depths have them. A Swim Speed is a fourth kind of Speed for moving and for Dash.
- **Jumping.** A step of a `path` can be a `jump`. Consecutive ones are one leap, at most `jumpLimit` feet, and `leap` remembers the run-up. Straight up is a High Jump: it ends after the next action, or with the action `land`. Landing in Difficult Terrain takes the DC 10 Acrobatics check, and landing 10 feet lower is a fall. The rule `dexterity_jump` is the Thief's.
- **Dragging.** A move can have `drags`, the creatures it has Grappled and takes along. Each costs 1 extra foot a foot, unless it is Tiny or two sizes smaller. They are not moving themselves, but they do enter areas.
- **Difficult ground.** A caller's `grid` can say whether a square is Difficult Terrain, for landing, and is told when a creature swims.

The code is in `src/services/encounter.ts`, `src/rules/damage.ts`, `src/rules/sheet.ts`, `src/rules/grid.ts`, `src/models` and `src/messages/en.ts`, and the data in `content/srd-5.2.1`. `jumpLimit` is a new public name. `tests/special-speeds.test.ts` is ours. In `tests/roll-reactions.test.ts`, the Bard who declines Cutting Words on the attack roll is now asked about the damage roll as well, and the saved text of the demo battle has two such questions more. The schemas are regenerated.

### Corrections after the review of P04 (2026-12-24)

- A dead or otherwise beaten character no longer hinders ranged attacks next to it, and no longer counts as an ally for Pack Tactics or Sneak Attack (pp. 15 and 364). Massive Damage kills a character without marking the combatant as defeated, so `outOfFight` is asked instead.
- The Light property's extra attack can be made once per turn, with Nick or without (p. 90). A combatant's `light_extra_used` remembers it. `nick_used` means what it did.
- Exhaustion counts for Death Saving Throws (p. 181).
- `help` takes `stabilize`, for first aid: a DC 10 Wisdom (Medicine) check on a creature at 0 Hit Points (p. 18). Whoever runs the fight decides how near the helper must be.
- An attack line has `too_heavy` when its Heavy weapon is too much for the character's Strength or Dexterity, and the attack then has Disadvantage (p. 89). Before, that was only text.
- Every monster can make an Unarmed Strike for damage: its Strength modifier plus Proficiency Bonus to hit, 1 plus its Strength modifier in Bludgeoning damage (pp. 177, 190 and 256). It comes last in its list of attacks.
- With grouped Initiative, identical creatures on opposing sides are two groups (p. 13).
- The note on damage taken says which defenses changed it (`defenses`), so that Resistance that turns 1 damage into 0 isn't taken for Immunity.

These are in `src/services/encounter.ts`, `src/services/options.ts`, `src/services/play.ts`, `src/rules/combatant.ts`, `src/rules/sheet.ts`, `src/rules/damage.ts`, `src/rules/rng.ts` and `src/models/encounter.ts`. `src/messages/en.ts` has the lines, and `schemas/` is regenerated with `npm run content`. Four expectations in `tests/monsters.test.ts`, `tests/options.test.ts` and `tests/summons.test.ts` list the Unarmed Strike now. The new tests are in `test/rules/p04-corrections.rules.js`, outside the engine.

### Effects that many spells share (P20, 2026-12-24)

Each is a field in a spell's mechanics, so that a later spell only needs data. The spells named are the ones that use it now, in `content/srd/patches.json`.

- **More actions and other Speeds.** A modifier can have `speed_times`, an `extra_action` with what it may be spent on (Haste), `no_reactions`, `action_or_bonus` and `one_attack` (Slow). `extraAction` is a new public name. The engine spends the extra action by itself where the turn's own action is gone or can be spared.
- **What an ending brings.** A modifier can leave something behind when it ends, in `after`: Haste leaves its target Incapacitated with Speed 0 until the end of its next turn.
- **Spells that fail.** `spell_fails` is a chance in a hundred: Slow makes a spell with a Somatic component fail one time in four. The note is of kind `chance`. The slot is spent.
- **Teleports.** `teleports` moves the caster without walking (Misty Step). It leaves reach without provoking and ends a Grapple. A cast has `to`.
- **Stopping a spell.** A spell with `counters` is a decision of the new kind `counterspell`, asked when a spell with a component is cast, before anything of it happens. Whoever fails the save loses the action and keeps the slot. A readied spell is stopped when it is readied. Counterspell can be stopped in the same way. To know whether a cast is allowed at all, it is tried out first on a copy, and nobody is asked in that trial.
- **Ending a spell.** `dispels` ends the spells on a target (Dispel Magic). Marks and conditions from spells remember the `level` they were cast at. `undispellable` is for a spell that it can't end.
- **Lifting and carrying.** `levitates` raises a creature and `carries` moves it any way, and both hold it there (Levitate and Telekinesis). The new action `lift` moves it again. It floats down or falls when the effect ends.
- **Conditions without a save.** `grants` gives a willing creature a condition, which can end when it acts (Invisibility).
- **Death and revival.** `wards` catches a drop to 0 Hit Points or an instant death once (Death Ward). `revives` brings back whoever died in the last minute (Revivify). A costly component is used up, through `consumes`.
- **Items that expire.** An item in a character's state can have `expires`. A Long Rest takes it away (Goodberry).
- **Walls.** A wall can be a ring or a dome as well as straight, can hurt on one side of it, can push whoever it goes through to a side, and can consist of sections with an Armor Class and Hit Points. The new action `batter` attacks one. A creature shut in can have a save to slip out.
- **Settings.** `counterspell` and `dispel` in the encounter's settings hold the two readings that Rulings asks Allen about (Q46 and Q47).

The code is in `src/services/encounter.ts`, `src/services/options.ts`, `src/services/play.ts`, `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/rng.ts`, `src/models` and `src/messages/en.ts`. The schemas are regenerated, and the saved list of public names has `extraAction`. The tests are in `test/rules/shared-spells.rules.js` and `test/ai/shared-spells.rules.js`, outside the engine.

### Corrections after the review of P06 (2026-12-24)

- A monster's Concentration ends when it is Incapacitated or drops to 0 Hit Points, without a save (p. 179). Before, only a character's did.
- A grapple ends when the grappler dies (p. 182), also when it is a monster or a character killed outright.
- Dodge doesn't hinder an attacker that the dodging creature can't see (p. 181).
- Someone Charmed can't catch the charmer in an area that deals damage or forces a save, or aim a feature with a save at it (pp. 178 and 190). The rest of the condition is in our `src/rules`.
- A Petrified character can't be Poisoned (p. 186). The section "Petrified monsters" above says characters had this already, but they didn't.
- An attack that is redirected once it is known to hit is a Critical Hit if the new target is Paralyzed or Unconscious and within 5 feet (p. 290).
- Two new settings for what the SRD leaves open: `fear` (whether Frightened needs the source to be seen) and `blindsight` (whether Blinded still changes the attack rolls of someone with Blindsight).

These are in `src/services/encounter.ts`, `src/services/lifetimes.ts`, `src/rules/combatant.ts`, `src/rules/casting.ts`, `src/rules/sheet.ts`, `src/models/encounter.ts` and `src/messages/en.ts`. `schemas/` is regenerated. The tests are in `test/rules/p06-corrections.rules.js`, outside the engine.

### Corrections after the review of the quick fights (2026-12-24)

- Agonizing Blast, taken again, needs a different cantrip (p. 72). The builder no longer offers the same one, or the invocation when no other cantrip is left, and a build that has it twice anyway adds Charisma once.
- Armor worn without training (pp. 92 and 177) gives Disadvantage on attack rolls, saves, checks and Initiative with Strength or Dexterity, and the wearer can't cast spells. Before, it was only a warning on the sheet.
- A Shield adds to AC only for someone trained with it (p. 92).

These are in `src/rules/build-resolution.ts`, `src/rules/sheet.ts`, `src/rules/combatant.ts`, `src/services/play.ts`, `src/services/encounter.ts` and `src/messages/en.ts`. The tests are in `test/run/quick-corrections.rules.js`, outside the engine.

### The Barbarian, Fighter, Monk and Rogue (P21, 2026-12-24)

Many features of these four classes and their SRD subclasses were only text, or worked only in part. `content/srd-5.2.1` now has data for them in `classes`, `subclasses.yaml` and `feats.yaml`, and the code reads it. The pages are in the comments.

- **Features in the data.** A feature's action can start or need an active effect (`activates`, `while_active`), be only for the first attack roll or the start of a turn (`first_attack`, `turn_start`), give uses back (`restores`), give Temporary Hit Points (`temp_hp`), double jumps, take a friend along, need a hit with an Unarmed Strike or Monk weapon (`after_hit_with`), teleport, make Invisible, or have a save that is repeated. The economy `initiative` is for what happens when Initiative is rolled. Of two features with the same key, the one from the higher level counts, so Flurry of Blows changes at level 10.
- **Rage** is entered and extended with actions of its own. Only an attack roll against an enemy, a save forced on an enemy, or that Bonus Action extends it. Before, any Bonus Action did. Persistent Rage needs none of them.
- **Rolls.** Primal Knowledge, Indomitable Might, Tactical Mind, Disciplined Survivor, Stroke of Luck (a 20 on an attack roll is a Critical Hit), Peerless Aim and Slow Fall are asked about, or count, as the roll is made. Elusive takes Advantage away.
- **Damage.** Great Weapon Fighting counts a 1 or 2 as a 3, Overwhelming Strike adds its score on a 20, and `ignores_resistance` gets past Resistance.
- **Attacks.** Tactical Master, Studied Attacks, Steady Aim, Empowered Strikes, and which hits were made with an Unarmed Strike or a Monk weapon. A Brutal Strike is one a turn. A Monk's Grapple and Shove use the better of Strength and Dexterity. Uncanny Dodge needs an attacker that is seen.
- **Turns.** Heroic Warrior, Fleet Step, Blink Steps, Supreme Sneak (looked at as the turn ends), Quivering Palm's vibrations as a mark, and Thief's Reflexes: the Rogue is twice in `order` in the first round.
- **Moves on a map.** With `positions: required`, the engine no longer adds Withdraw and Forceful Blow to a creature's movement. Whoever runs the fight makes those moves right after the attack.
- **Boons.** Combat Prowess, Dimensional Travel, Fate, Irresistible Offense, the Night Spirit and Truesight. A caller's `grid` can say how bright a space is, in `light`, for the Night Spirit.

The code is in `src/models`, `src/rules/combatant.ts`, `src/rules/damage.ts`, `src/rules/sheet.ts`, `src/rules/grid.ts`, `src/services` (`encounter.ts`, `play.ts`, `events.ts`, `options.ts`, `by-hand.ts`, `lifetimes.ts`) and `src/messages/en.ts`. `schemas/` is regenerated with `npm run content`. The tests are in `test/rules/martial-classes.rules.js`, outside the engine.

`tests/json-schemas.test.ts` compiles each schema once, and in a test of its own. It compiled the same one again for every action, which took more than the 5 seconds a test gets on Windows once the schemas grew.

### Corrections after the review of P05 (2026-12-24)

- Hide needs cover or Heavily Obscured ground from every enemy that isn't Unconscious, also from those Paralyzed or Stunned, who still see (p. 183). When all enemies are Unconscious, it needs that from one of them all the same.
- An attack roll made with a spell ends hiding, also when the spell has no Verbal component, such as Ice Knife (p. 183).
- A dead character no longer takes up its space (p. 191). Someone at 0 Hit Points who is alive still does.
- A push or pull through the air goes over low furniture, as flying does.
- Whoever falls Prone in the middle of a move stops there, with the movement it has left (p. 186).
- A grapple made with an Unarmed Strike has a range of 5 feet, whatever the grappler's weapons reach (pp. 182 and 190). An effect can say so with the new field `range`.
- Two settings for what the SRD leaves open: `dash` (whether a Dash with a Fly, Climb or Swim Speed adds to every kind of movement or only to its own), and the grid can now tell a pull, which goes uphill (D67), from a push, which does not (`pushBlocked`).

These are in `src/services/encounter.ts`, `src/models/encounter.ts` and `src/rules/grid.ts`. `schemas/` is regenerated. The tests are in `test/rules/p05-corrections.rules.js`, outside the engine.

### Corrections after the review of P07 (2026-12-24)

- Divine Spark needs to see its target (p. 37). A feature can say so with the new field `needs_sight`.
- A feature that takes an action can't be used with the action of Action Surge, because each of them is a Magic action (p. 48).
- `last_hit` also says whether the hit was with a weapon, and it is gone as soon as its creature does anything else. So Ensnaring Strike follows a hit with a weapon and no Unarmed Strike (p. 128), and it and the smites come immediately after the hit. A hit on someone else's turn doesn't count on one's own.
- The extra damage of Hunter's Mark and Hex also comes with an attack roll made with a spell (p. 141): `extraOnHit` in `castSpell`.
- Magic Weapon can be cast on one of several identical weapons, such as Javelins. It counts for one weapon (pp. 146-147): that one is thrown first, and the bonus goes with it.
- A `release` can add riders, such as Colossus Slayer, to a readied attack.

These are in `src/services/encounter.ts`, `src/rules/casting.ts`, `src/rules/sheet.ts`, `src/models/` and `content/srd-5.2.1/classes/cleric.yaml`. `schemas/` and the bundled content are regenerated. The tests are in `test/rules/p07-corrections.rules.js`, outside the engine.

### Magic weapons, armor, potions and worn items (P45, 2026-12-24)

The engine had all 275 magic items of the SRD, with Attunement, charges and plain bonuses. What an item does besides that was only text. The data for the 240 that aren't wands, staffs, rods or scrolls is outside the engine, in `content/srd/magic-items.json`, with the page of each. The code reads these new fields:

- **Powers.** An item can have `powers`: a spell it casts with its own DC, attack bonus and level (`spell`), something of its own that works as a spell does (`does`), or a switch (`toggles`). A power has a cost (`economy`, `charges`, `uses`), and can use the item up. What `does` is filed among the spells as `item--power`, with `item_power`, so everything that lists spells has to leave those out. The actions `cast` and `use_item` name the item and the `power`.
- **Hits.** `on_hit` says what a magic weapon does besides its bonus: more damage, only against some creature types or on a 20, a save, healing itself, taking off a head. Some only count while a switch is on.
- **Weapons.** `weapon` changes the weapon itself: its damage type, properties and range, a Bonus Action attack, or no ammunition.
- **Kinds.** `variants` for items that come in kinds, such as a Potion of Resistance.
- **Rules.** New rules for armor, rings and cloaks, such as `no_criticals`, `spell_resistance`, `displaced`, `free_action` and `evasion_charges`. They are listed at `FEATURE_RULES`.
- **Creatures carry items.** A combatant with a stat block can have `items`, worn, held and attuned to. A magic weapon takes the place of an attack of its own with such a weapon. Potions work for them too.
- **Creatures with items count what they have** (corrected 2026-12-25). `services/items.ts` reads the Gear of a stat block. A Shield or armor it hasn't got counts in full (p. 255), and Bracers of Defense and the Robe of the Archmagi work without armor. Bracers of Archery and a Helm of Brilliance add their damage (`withPlainRiders`), Goggles of Night lengthen Darkvision, and an Amulet of Health raises the Hit Point maximum. A creature with a class tag is of that class for Attunement (p. 256).
- **Exhaustion of a monster**, from a Sword of Sharpness, is a mark that lowers its D20 Tests and its Speed.
- **Damage.** `resistances` and `immunities` can come with one instance of damage, and the notes for the log count them.
- A mark or a modifier without an end and without Concentration now lasts. Before, it was swept away at once.
- A monster's attack counts as one with a weapon when it has the name of one, such as "Light Crossbow", for the Shield of Missile Attraction and the Gloves of Missile Snaring.

`FIRES`, `carrierOf`, `carriedPowers` and `carriedItems` are new exports, so the snapshot in `tests/api.test.ts` has them. The code is in `src/models`, `src/content/catalog.ts`, `src/rules` (`items.ts` is new), `src/services` (`items.ts` is new) and `src/messages/en.ts`. `schemas/` is regenerated. The tests are in `test/rules/items-weapons.rules.js`, `items-armor-potions.rules.js` and `items-worn.rules.js`, outside the engine.

### Correction after the review of P22 (2026-12-25)

- A magic item whose curse does something here has `cursed` (Armor of Vulnerability, p. 211). Remove Curse (p. 158) and Greater Restoration (p. 137) end its owner's Attunement to it, so its magic stops, the good and the bad: `curseLabels` and `endCurse` in `src/services/encounter.ts`, with the message `item.unattuned`. The items whose curse is left out aren't marked, because ending the Attunement would only take their magic away. `schemas/` is regenerated.

### Corrections after the review of P08 (2026-12-24)

- A monster's or summoned creature's attack can say `spell_attack`, as Crann's Ill-Wishing does. It can't be an Opportunity Attack, which is made with a weapon or an Unarmed Strike (p. 185).
- Magic Resistance doesn't help against a thrown brew. It is for spells and other magical effects (p. 185 says what counts as magical), and nothing in the witch's rules calls a brew magical: `nonmagical` in `castSpell`.
- A limited use can come back only in part on a Long Rest: `long_rest_regain`. A Seer gains 2 charm charges, with a cap of 3.
- The size of a list that grows with the class can add an ability modifier: `count_ability` in `scaling`. A witch prepares her Wisdom modifier plus her witch level (at least 1).

These are in `src/services/encounter.ts`, `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/sheet.ts`, `src/rules/build-resolution.ts`, `src/services/play.ts` and `src/models/content.ts`. `schemas/` is regenerated. The tests are in `test/rules/p08-corrections.rules.js`, outside the engine.

### Corrections after the review of P19 (2026-12-24)

- Readying a spell with a slot counts as the one spell slot of the turn (pp. 105 and 187), like casting it.
- During a Long Jump a creature isn't in what covers the ground, such as Grease (`grounded`). It enters where it lands (pp. 137 and 184).
- Taking a readied move ends it: `move` with `apart` clears `readied`.
- A run-up for a High Jump is on foot, so swimming and climbing don't count (p. 183): `leap.on_foot`. For a Long Jump they do (p. 184).
- Someone who falls into water can use a Reaction for a DC 15 check to halve the damage (p. 182). The new question is `fall_into_water`.
- A grid can say whether a Long Jump bends (`jumpBends`) and whether a space is in the water (`water`). Both are optional.

These are in `src/services/encounter.ts`, `src/rules/grid.ts`, `src/rules/combatant.ts` and `src/models/encounter.ts`. `schemas/` is regenerated. The tests are in `test/rules/p19-corrections.rules.js`, outside the engine.

### Corrections after the review of P11 (2026-12-24)

- Shield isn't offered to someone who can't cast spells, for example while raging (p. 29).
- A lasting area that its caster can move, such as Moonbeam's, can't be moved on the turn it appears (p. 151): `fresh` on a zone.
- Preserve Life needs a way past Total Cover to whoever it heals (pp. 179 and 190).
- A lasting area can be filled with Dim Light: `light` in a spell's `zone`, and on the zone itself. Only a caller's `grid` can act on it. Ours also gives Dim Light around creatures with a `revealed` mark (Faerie Fire and Starry Wisp).

These are in `src/services/encounter.ts`, `src/models/encounter.ts` and `src/models/content.ts`. `schemas/` is regenerated. The tests are in `test/rules/p11-corrections.rules.js`, outside the engine.

### Wizard and Sorcerer spells up to level 2 (P23, 2026-12-24)

As in P20, each of these is a field in a spell's mechanics, so that a later spell only needs data. The data is in `content/srd/patches.json`.

- **Dice that burst.** Sorcerous Burst rolls another die for each 8, up to the spellcasting modifier (p. 163). `rollDamageParts` has the option `bursts`.
- **A weapon attack as a spell.** `weapon_attack` lets a cast make one attack with a weapon, with the spellcasting ability and a choice of damage type (True Strike, p. 171). The cast has `weapon` and `two_handed`.
- **Leaps.** Chromatic Orb asks a decision of the new kind `leap` when two dice show the same (pp. 115 and 116).
- **Falls.** Feather Fall is a decision of the new kind `feather_fall`, asked before a fall does its damage (p. 130). The note is of the new kind `catches`.
- **Shield against Magic Missile.** It is asked when the darts are aimed, and takes none of them (p. 161).
- **Images and phantasms.** An image is a zone that blocks the sight of whoever takes it for real. The new action `study` is an Intelligence (Investigation) check against the save DC, and touching the image finds it out as well (Minor Illusion, Silent Image and Phantasmal Force, pp. 149, 162 and 151).
- **Spells that go on giving actions.** The new action `wield` uses a spell that is already there: the breath of Dragon's Breath, the blade of Flame Blade, the other form of Alter Self (pp. 126, 132 and 107).
- **Duplicates.** Mirror Image rolls a d6 for each duplicate when an attack hits, and a hit can go to one of them (p. 150). The note is of the new kind `duplicates`. An attack that hit one has `decoy`.
- **Zones that act on the map.** Flaming Sphere rolls into a creature (`ram`), Gust of Wind can be turned, slows and pushes, and blows fog away, and Darkness ends light of level 2 or lower (pp. 132, 138 and 122).
- **Charmed people.** Charm Person gives Advantage on the save in a fight, spares the caster's whole side and ends when that side hurts the target, also with an area that lasts. Whoever Suggestion sends away only leaves, until that side hurts it (pp. 115 and 166).
- **Smaller fields.** Damage at the end of the target's next turn (Acid Arrow), no healing (Chill Touch), damage that is lower or higher by a die (Ray of Enfeeblement, Enlarge/Reduce), a Dash as a Bonus Action (Expeditious Retreat), one long jump a turn (Jump), and seeing the Invisible (See Invisibility).
- **Familiars.** A familiar delivers a touch spell of its caster with its Reaction, within 100 feet (p. 130).
- **Spells on oneself.** A spell with the range Self goes to its caster when no target is named.
- **Settings.** `images` and `wind` in the encounter's settings hold two readings that Allen decided (D90 and D91).
- `boundsOf` is a new public name: our layer uses it to find where a jump can go.

The code is in `src/services/encounter.ts`, `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/damage.ts`, `src/rules/grid.ts`, `src/rules/rng.ts`, `src/models` and `src/messages/en.ts`. The schemas are regenerated, and the saved list of public names has `boundsOf`. The tests are in `test/rules/arcane-spells.rules.js`, `test/rules/arcane-level-2.rules.js` and `test/ai/arcane-spells.rules.js`, outside the engine.
### The Cleric and the Paladin (P22, 2026-12-24)

The features of both classes and their SRD subclasses that were only text have data now, in `classes/cleric.yaml`, `classes/paladin.yaml`, `subclasses.yaml` and `feats.yaml`. The 33 spells of level 0 to 5 that were still missing from their lists have their mechanics in `content/srd/patches.json`, outside the engine. The pages are in the comments.

- **Features.** Sear Undead, Divine Intervention and the Greater one (a spell cast with `free`), Potent Spellcasting's Temporary Hit Points (`vitality`), Abjure Foes (`dazes`, `most`), Radiant Strikes, Restoring Touch, Holy Nimbus and its level 5 slot, and Smite of Protection. Sacred Weapon is on one weapon, can deal Radiant damage, sheds light, and starts the Attack action if that hasn't begun (p. 56).
- **The Aura of Protection** belongs to the Paladin and is worked out from where everyone stands: saves, Aura of Courage, Aura of Devotion, Half Cover and burning. A caller lends the auras with `lendAuras()`.
- **What a spell can change** has more to it: Resistance to a chosen type, less damage once a turn, shared damage (Warding Bond), Temporary Hit Points each turn (Heroism), a save before someone is aimed at and a new target (Sanctuary), curses, the most from healing, and no Difficult Terrain or bonds.
- **Areas** can be silent, bright, halve Speed for enemies, spare those the caster picks, keep kinds of creatures out, do a fixed amount of damage up to a limit, and explode once.
- **Banishment** takes its target off the map: its position is `null` until the spell ends, and it comes back to the nearest free space (p. 112).
- **Steeds and the dead.** Find Steed and Animate Dead bring their creatures, and a rider and its steed share a turn and a place.
- **Concentration.** Casting a spell again while concentrating on it ends the first casting before the new one begins (p. 179). Before, the first target of Hold Person stayed held.
- **The Boon of Spell Recall** rolls a 1d4 whenever a slot of level 1 to 4 is spent (p. 88), also for a readied spell.
- A modifier of a spell without Concentration that has no end in the fight is kept (Contagion).

The code is in `src/services` (`encounter.ts`, `lifetimes.ts`, `options.ts`, `play.ts`), `src/models`, `src/rules` (`casting.ts`, `combatant.ts`, `damage.ts`, `grid.ts`, `rng.ts`, `sheet.ts`) and `src/messages/en.ts`. `schemas/` and the bundled content are regenerated. The tests are in `test/rules/holy-spells.rules.js` and `test/rules/holy-classes.rules.js`, outside the engine.

### Corrections after the review of the tactics (2026-12-24)

- Casting or readying a spell that needs Concentration ends the one before it also when it is the same spell again (p. 179). A second Hold Person left whoever the first one held Paralyzed, because both have the same label.

This is `startAnew` in `src/services/encounter.ts`. The tests are in `test/rules/same-concentration.rules.js`, outside the engine.

### Corrections after the reviews of P20 and P21 (2026-12-25)

- **Entering a wall.** `zoneEntrance` gives the squares where entering a zone counts. For a wall those are its own squares: the hot side of a Wall of Fire only burns whoever ends its turn there (p. 172).
- **Falling.** Whoever a spell held up falls in the same action that ends the spell (Telekinesis, pp. 167 and 179), and so does whoever loses a Fly Speed. Before, it hung there until the next action.
- **Willing creatures.** A spell with `willing` in its mechanics is refused on an enemy (Haste, p. 139). Fourteen spells have it, five of them from P22 (Resistance, Heroism, Protection from Energy, Warding Bond and Freedom of Movement). A new spell that says "a willing creature" needs it too.
- **Levitate on oneself** costs a foot of movement for each foot up or down, and can't be done at Speed 0 (p. 144).
- **Brought back from the dead.** `revive` takes away 1 Exhaustion level and ends Attunement (p. 180).
- **Brutal Strike** is refused when anything gives the roll Disadvantage, also when Advantage would cancel it out (`hindered` from `attackMode`, pp. 8 and 29).
- **Merge with Shadows** only outlasts the Bonus Action that began it (p. 88).
- **Total Cover.** A feature with `emanates` (Intimidating Presence, pp. 30 and 177) and the redirect of a ranged attack (Deflect Attacks, p. 51) don't reach a creature behind Total Cover.
- **Death Saving Throws.** `rollDeathSave` counts Beacon of Hope's Advantage (P22), and offers Disciplined Survivor's reroll, others' reactions such as Improve Fate, and Stroke of Luck. `deathSaveModifiers` adds the Proficiency Bonus of Disciplined Survivor (pp. 52, 63, 88 and 180). The action `death_save` can say which `dice` its `roll` came from.
- **Spell attacks.** Stroke of Luck, Peerless Aim, Overwhelming Strike and Studied Attacks are for any attack roll, so for a spell's too (pp. 48, 63, 88 and 177). `missed` in `castSpell` tells of each miss.
- **Overcome Defenses** gets past Resistance with all the Bludgeoning, Piercing and Slashing damage its owner deals, not only a weapon's (p. 88). A fall is nobody's damage.
- **Martial Arts.** `other_weapons` in the context names who holds a weapon that isn't a Monk weapon. Its Unarmed Strikes and Monk weapons go without the Martial Arts die and Dexterity (p. 50). Our `src/rules/hands.js` keeps track of it.
- **Blink Steps** follows every Magic action, also a feature's, an item's or an ongoing spell's such as Dispel Evil and Good (`magicBy`, pp. 88 and 185).
- **Fast Hands.** `use_item`, and `cast` from an item, can have `bonus_action` for whatever takes the Utilize action or the Magic action of a magic item (p. 64).

The code is in `src/services/encounter.ts`, `src/services/play.ts`, `src/services/previews.ts`, `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/sheet.ts`, `src/models` and `content/srd-5.2.1/subclasses.yaml`. `schemas/` and the bundled content are regenerated, and the saved list of public names has `coverBetween`, `deathSaveModifiers` and `zoneEntrance`. The tests are in `test/rules/p20-p21-corrections.rules.js`, outside the engine.

### Speed: less work done twice (P14, 2026-12-25)

- The sheet in play (HP and spent resources too) is kept for each frozen state, in `src/services/play.ts`.
- A summoned creature's stat block is looked up by its template instead of by the template's whole text, in `src/services/encounter.ts`.
- A trial of an action, which only asks whether it is allowed, no longer checks the fight that it throws away against the schema.

The same seeds give the same logs, byte for byte, with and without these changes.

### Monster traits, movement, burrowing, sunlight and Exhaustion (P30, 2026-12-25)

The 93 monster traits and movement rules of P30 now work from structured fields on a monster's traits (`content/srd/patches.json` outside the engine).

- **Movement and spaces.** Burrowing (`burrow` in `SpeedKind` and `moverOf`, one level deep at negative `altitude`, Total Cover and no sight below ground, `burrows_rock` for Tunneler and Earth Glide), Spider Climb (`clings` on a wall), Ice Walk (`ice_walk`), Amorphous (`flows`), Incorporeal Movement (`incorporeal`, passing through walls except Wall of Force), sharing spaces (`shares_space` for elementals and swarms, Prone on ending a turn in an elemental's space), Fire Form (`entering`), Standing Leap (`leap`), Abduct (`light_drag`), and Aberrant Ground (`rough_ground`).
- **Light, water and ground.** A caller's `grid` can answer `ground(at, size)` (`sunlit`, `water`, `running`, `inside`, `wall`). Sunlight Sensitivity / Hypersensitivity (`light_weakness`), Water Susceptibility (`harmed_by_water`), Running Water (`running_water`), and Magic Resistance / Steam Mephit Blur / Invisible Stalker (`blur`, `invisible`).
- **Touch, corrosion and special traits.** Corrosive Form (`corrodes`, tracking `corroded: { armor, weapons }` on a combatant and `magical` on weapon attack lines), Adhesive (`sticks`, with `escape_hard` giving Disadvantage on escape checks), Barbed Hide (`barbed`), Stake to the Heart (`stake`), Berserk (`berserk`), Aversion to Fire / Freeze (`hurt_by`), Reactive (`reactive`), Rakshasa's Limited Magic Immunity and Bless-opened Piercing vulnerability (`immune_spells`, `opened_by`), Shield Guardian's Bound (`bound`), Half-Dragon's Draconic Origin (`withChoices` swapping fire for the chosen type), and Swarm of Insects' climbing/flying speed (`insects.speed`).
- **Exhaustion for monsters.** `exhaustion` is a number on `EncounterCombatant` (p. 181: −2 per level to D20 Tests, −5 feet per level to Speed, death at 6).
- **Zone point check.** `checkZonePoint` now refuses place-only `sphere`, `cylinder` and `cube` zones without a `point` when the caster is positioned, and `toward` is stored only on `line` and `cone` zones (fixing a crash in `darken` when probing `Darkness` out of range).

`src/rules/traits.ts` is new; `depthOf` and `traitWith` are exported in `src/index.ts` (and `tests/__snapshots__/api.test.ts.snap`). The rest is in `src/services/encounter.ts`, `src/rules` (`grid.ts`, `areas.ts`, `casting.ts`, `combatant.ts`, `sheet.ts`), `src/models`, `src/messages/en.ts`, with `schemas/` regenerated. The tests are in `test/rules/monster-traits.rules.js` and `test/ai/monster-traits.rules.js`, outside the engine.

### Monsters' special attacks and Reactions (P31, 2026-12-25)

A stat block's own text now works from structured fields, on `attack`, `save`, traits and reactions in `src/models/content.ts`. The data is in `content/srd/patches.json`, outside the engine.

- **What a hit or a failed save leaves.** `on_hit`, `effects` and `always` are lists of effects: conditions with an end (`until`, `ends_on`, `repeats`, `second`), an escape DC, damage each turn, an action that ends it (`undo`), something that can be destroyed (`object`), marks, modifiers, curses (`becomes`), drained maximums (`drains`), weakened scores and corrosion. `targets` says whom a save can be used on. `src/services/monster-effects.ts` is new and carries them out.
- **Being inside or on another creature.** `place` is `inside`, `engulfed`, `attached` or `possessing`. Whoever is there moves along, has the right cover, and comes out when the monster dies. A creature inside gives its swallower no cover, and can't be attacked by it. `suffocates` gives Exhaustion each turn (p. 189).
- **Deeds without a roll.** The action `deed` does a `deed` of the data: teleport, move, Hasten, Reel, Vanish, Ethereal Jaunt, War Cry, Darkness Aura, Swallow. The caller makes the moves itself. `sweeps` moves through others and makes them save (Engulf, Trampling Charge, Deadly Leap).
- **More new actions.** `undo`, `sever` and `let_go` end what holds a creature. `save_action` takes `multiattack` and `replaces`, for an ability that is part of a Multiattack.
- **Reactions.** `reacts` in the data: Split, Whirlwind of Sand, Riposte, Protection, Deflect Missile, Burst of Ingenuity, Unnerving Gaze, Pursuit, Reflexive Antennae and Ink Cloud.
- **Bodies.** The Hydra's `heads`, the Troll's `limbs`, and creatures that join the fight in the middle of it (`joins`), which act right after the one they come from.
- **Auras at a turn's start or end** (`trigger`), and `underwater` for what only works in the water.
- **Changed for this.** Domination and Dominate Mind share one way to change sides, a saving throw can cost a Bonus Action, and effects with a `place` end when their source is down (`lifetimes.ts`).
- **After Antigravity's review.** The save of an attack's hit goes through `guarded()`, so that Holy Ward counts, and `give` leaves out what Protection from Evil and Good prevents, now possession too. `guardOf` answers spell attacks. A reaction with a Recharge has to recharge. `mends` gives Hit Points back without a spell, which leaves an infernal wound open. `stays` leaves a zone with the ability's own save (Create Whirlwind). `large_fills`, `others_hurt` and the targets' `holds` and `metal` are new in the data. A possessed creature is on the ghost's side.
- **Two settings.** `split_maximum` and `suffocating`.

`src/messages/en.ts`, `schemas/`, `src/rules` (`combatant.ts`, `damage.ts`, `rng.ts`, `sheet.ts`) and `src/services` (`encounter.ts`, `options.ts`, `play.ts`) changed with it. The tests are `test/rules/monster-hits`, `monster-specials`, `monster-marks`, `monster-bodies`, `monster-reactions`, `monster-corrections` and `monster-water.rules.js`, and `test/ai/monster-specials.rules.js`, outside the engine.

## Problems found in the engine, not fixed

- Darkness can't be cast on an object that is then carried around, only on a place.
- A wall that can be broken is only hurt by attack rolls with a weapon or an Unarmed Strike, not by spells or areas.
- Only Moonbeam has the `height` of its Cylinder. The other spells with a Cylinder still have no top.
- Spells with `lasts` work only on characters, not on monsters.
- Heroic Inspiration isn't offered for a Death Saving Throw, a check or a damage roll.
- Indomitable and Bardic Inspiration aren't offered for a Death Saving Throw either, and what adds to every saving throw (Cloak of Protection) doesn't count for it.
- After the fight (`src/rules/rest.js`), a Death Saving Throw has its bonuses, but nobody is asked to spend anything on it.
- Steady Aim gives no Advantage on a spell attack roll, and Adamantine Armor doesn't stop a spell attack's Critical Hit.
- With the action of Action Surge, a spell that is already going on can still be used again with a Magic action (Levitate on another creature, Telekinesis, Call Lightning).
- Arrows and other ammunition aren't counted down. The engine doesn't enforce the Loading rule or changing weapons between attacks. Our `src/rules/hands.js` does, for characters.
- A few spells in stat blocks are only text, because the importer doesn't read "casts the _..._ spell" and some other wordings. The Cultist Fanatic's Spiritual Weapon is corrected in `content/srd/patches.json`. Still to do, none of them in stage 1: Cloaker, Cloud Giant (Misty Step), Dust Mephit, Ghost, Pit Fiend, Stone Golem, Succubus, Unicorn and the hags' Coven Magic.
- The number of attacks in a Multiattack is wrong for a few creatures, none of them in stage 1. It adds up alternatives for the Barbed Devil, Clay Golem and Medusa, which is corrected in `content/srd/patches.json`. The Clay Golem has 2, and 3 in the turns it uses Hasten. It is missing for five more. The Oni and Vampire have theirs, 2, in the same file. The Dryad, Hydra and Mummy Lord are left to P29. For the Dryad and Mummy Lord that makes no difference, but the Hydra makes one attack instead of one for each head.
- The Storm Giant's Lightning Storm had no area, and the Giant Ape's Boulder Toss no range. Both are corrected in `content/srd/patches.json`.
- A dead character still makes the save at the end of its last turn against an effect such as Hold Person. It changes nothing.

- A thin wall gives no cover to someone right behind it: two creatures on either side of one have no cover from each other, and further back it can count as Half. Our own grid gets this right, so it only matters without a `grid`.
- A line can slip past a wall where it meets another wall or the edge of the map, so someone completely walled off can have less than Total Cover. Our own grid gets this right too.

- Leaving the reach of someone at 0 HP still produces the note that they can make an Opportunity Attack. The attack itself must be left out by whoever runs the fight.
- It also names enemies that can't see the mover, and it names them after the whole move. `src/rules/movement.js` sends a move in pieces and works out Opportunity Attacks itself, so none of this matters to our fights.
- Draconic Flight, which a Dragonborn turns on for a while, is still only text. The effect it needs, `speeds` in a modifier, is there.
- An area that lasts can't be aimed at a point in the air. It does tell whether a creature in the air is inside it.

### Changing shape, the Druid and the Ranger (P25, 2026-12-24)

The features are data in `content/srd-5.2.1/classes/druid.yaml`, `classes/ranger.yaml` and `subclasses.yaml` where they can be, and the spells are changed in our `content/srd/patches.json`. The pages are in the comments.

- **Other shapes.** The new file `src/rules/shapes.ts` gives a character the statistics of a Beast for Wild Shape (pp. 42 and 43) and Polymorph (p. 153): the better of its own and the stat block's skills and saves, its own mental scores and Hit Points, and its Concentration. A character's state has `shape`, a build has `forms`, and the action `shift` changes shape or back. `build-validation.ts` checks the forms.
- **Spells that go on.** `again` does a kept spell's effect again (Call Lightning, Heat Metal), `stride` goes from tree to tree (Tree Stride), `moves_along` moves an area with its caster (Conjure Animals), and `quick` gives a Bonus Action (Conjure Woodland Beings).
- **Spells on the ground and on others.** `plants` and `cost` (Plant Growth, Speak with Plants), `bars_except` (Antilife Shell), `windy` (Wind Wall), `imbues` (Shillelagh), `heats_metal`, `conceals` (Pass without Trace), `ac_min` (Barkskin), `hurls` (Produce Flame) and the Charm that spares only its caster (Animal Friendship). The caller's `grid` says where plants grow, in `plants`.
- **The Druid.** Wild Resurgence and Nature Magician (`limited_by`, `for_slot`), a use of Wild Shape with Initiative, cantrips 300 feet farther (`reachesFar`), Circle Spells that count as Druid spells for Potent Spellcasting (p. 42), Natural Recovery (`recovery` on a cast), Nature's Ward and Nature's Sanctuary (`shelters`, a zone that `move_zone` can move). Wild Companion can also be used before the fight.
- **The Ranger.** Tireless, Relentless Hunter, Nature's Veil (`veils`), Precise Hunter, Feral Senses (`blindsight` on the sheet), Foe Slayer, Hunter's Lore, Horde Breaker (`horde` on an attack), both Defensive Tactics, Superior Hunter's Prey (`spreads_mark`) and Superior Hunter's Defense, a decision of its own.

The code is in `src/models`, `src/rules` (`shapes.ts`, `sheet.ts`, `combatant.ts`, `casting.ts`, `grid.ts`, `build-validation.ts`), `src/services` (`encounter.ts`, `options.ts`, `play.ts`) and `src/messages/en.ts`. `schemas/` is regenerated, and the saved list of public names has `boundsOf`, `challenge`, `formProblem`, `formsKnown`, `isBeast`, `knownForms`, `metalOn`, `reachesFar` and `statBlockOf`. The tests are in `test/rules/shapes.rules.js`, `druid-ranger.rules.js` and `druid-ranger-features.rules.js`, outside the engine.

### Wizard and Sorcerer, part two (P24, 2026-12-25)

As before, each of these is a field in a spell's mechanics or a feature's data, and the data is in `content/srd/patches.json`. Pages are from the SRD 5.2.1.

- **Metamagic and class features (pp. 65 to 70, 80 and 83).** A cast can have two options with Sorcery Incarnate (`metamagic_more`) and one free with Arcane Apotheosis. Extended Spell doubles the duration and gives Advantage on Concentration. Empowered Spell and Seeking Spell are decisions of their own. Overchannel takes the highest dice. Spell Mastery and Signature Spells cast the chosen spells without a slot (`chosen` and `at_will` in a resource's `casts`). Dragon Wings give a Fly Speed of 60 feet, not 60 more than walking.
- **Spells on a creature.** `blinks`, `strikes_back` (Fire Shield), `vapor` (Gaseous Form), `flees` (Fear), `confused`, `double` (Mislead), `enclosed` (Resilient Sphere) and `repeat_hurts` (Phantasmal Killer) are parts of a modifier. The new action `take_shape` ends Gaseous Form.
- **Dominated creatures.** `dominates` puts the target on the caster's side for as long as it is Charmed, with a new save each time it takes damage (pp. 125 and 126). The combatant keeps its own side in `dominated`.
- **Areas that do more.** `gas`, `drifts` and `obscures` (Cloudkill, Stinking Cloud, Sleet Storm), `boosts` and `hinders_foes` (Conjure Minor Elementals), `seizes` (Conjure Elemental), `bites` and `leash` (Faithful Hound), and `passage` (Passwall), which the caller's `grid` opens.
- **Arcane Hand.** `acts` names what a force can do besides its attack, chosen with `word`, and `force.space` is its size.
- **What is called.** A summon can last for some rounds without Concentration, share a Resistance (Summon Dragon), carry its caster (`mounts`) at a `speed` of its own, and end when it is damaged (Phantom Steed).
- **Dimension Door** takes someone along (`brings`), and hurts both when the place is taken.

The code is in `src/models`, `src/rules` (`casting.ts`, `combatant.ts`, `damage.ts`, `rng.ts`, `sheet.ts`), `src/services` (`encounter.ts`, `lifetimes.ts`, `options.ts`, `play.ts`, `spell-turn.ts`) and `src/messages/en.ts`. `schemas/` and the bundled content are regenerated. The tests are in `test/rules/higher-spells.rules.js` and `metamagic.rules.js`, outside the engine.

### Corrections to the Cleric's and the Paladin's features (P22, 2026-12-25)

After an independent review. Pages are from the SRD 5.2.1.

- **Lay On Hands (p. 54)** has a range of 5 feet in `classes/paladin.yaml`, and `cures` can end Poisoned beside the healing and Restoring Touch. No condition counts twice.
- **Aura of Protection (p. 55).** `death_save_bonus` gives a dying Paladin another Paladin's bonus on Death Saving Throws. Of two auras with the same bonus, the one that does more counts.
- **Aura of Devotion (p. 56).** `spareCharmer` lets go of a Charmed creature that shrugs the condition off.
- **Holy Ward (p. 57).** `warded` is the part of `guarded` that gives the Advantage, and the saves that didn't use it now do: repeated ones, Counterspell, weapon masteries, Cunning Strike, Open Hand Technique, magic weapons, walls and Unarmed Strikes.
- **Improved Blessed Strikes (p. 38)** looks at the damage after Immunity.
- **Divine Intervention (p. 38)** takes a cantrip too.
- **Improve Fate (p. 88)** works on its owner's own D20 Tests.
- **Truesight (p. 190)** sees through an image, and through Mirror Image only within its range.

The tests are in `test/rules/p22-corrections.rules.js`, outside the engine.

### Spells paid with points, foretelling rolls and Dissonant Whispers (P37, 2026-12-25)

For the Warrior of the Weird Sisterhood, in `content/arbanis`. Nobody else's sheet or dice change.

- **Points for spells.** A resource's `casts` can have `costs` (what each spell takes, from which class level), `raises` (how many uses can go into one spell, a level for each beyond the first cost, only for a spell with an `upcast`), and `heard` (a Deafened target can't be chosen). The setting `raised` says whether `raises` and `heard` are for `all` of the spells or only for those of the `first` feature. `usesFor` gives the number of uses, and the options list the levels that the uses left can pay for.
- **Foretelling rolls.** The rule `prescience` rolls two d20s with a Long Rest, or with the `foretell` action, and keeps them in the character's state as `foretold`. Before an attack roll, save or check in a fight, `before_roll` asks about each different number, once a turn. It takes no Reaction. A Death Saving Throw now asks what comes before the roll too.
- **`uncanny_observation`** adds the Proficiency Bonus to Passive Perception.
- **What is asked before a roll** also tells a save's `dc` and the `d20` a feature would set.
- **Dissonant Whispers** has `bolts`: whoever fails spends its Reaction and gets a `bolting` mark. The simulator makes the move.

The code is in `src/models`, `src/rules` (`combatant.ts`, `rng.ts`, `sheet.ts`), `src/services` (`encounter.ts`, `options.ts`, `play.ts`), `src/index.ts` and `src/messages/en.ts`. `schemas/` is regenerated. The tests are in `test/rules/weird-sisterhood.rules.js`, outside the engine.

### The Bard and the Warlock (P26, 2026-12-25)

The class features and Eldritch Invocations are data in `content/srd-5.2.1/classes/bard.yaml`, `classes/warlock.yaml`, `subclasses.yaml` and `features.yaml`, and the spell additions are in `content/srd/patches.json`. Pages are from the SRD 5.2.1.

- **Bard and College of Lore (pp. 31 to 35).** Font of Inspiration (`restores.amount` with `for_slot`), Countercharm (`reroll_advantage`, `conditions` and `self_ok` on `modifies_roll`), Superior Inspiration (`economy: initiative`), Words of Creation (`words_of_creation`, second target within 10 feet of the first for Power Word Heal and Power Word Kill), and Peerless Skill (`peerless_skill` decision on missed attacks and failed ability checks, expending Bardic Inspiration only on success).
- **Warlock and Fiend Patron (pp. 71 to 75).** Magical Cunning and Eldritch Master (`magical_cunning`, `eldritch_master`), Mystic Arcanum level 6 to 9 free casts (`chosen: { choice: mystic_arcanum }`), Dark One's Own Luck (`dark_ones_own_luck` decision adding 1d10 to a failed ability check or saving throw), and Hurl Through Hell (`hurls_through_hell`, CHA save, 8d10 Psychic to non-Fiends, banished and Incapacitated until the end of the Warlock's next turn, restorable via `restores.for_pact_slot`).
- **Eldritch Invocations (pp. 72 to 75).** Pact of the Blade (`binds_blade`, `set_pact_weapon`, `pact_weapon` attack line with CHA and Necrotic/Psychic/Radiant damage choice), Thirsting Blade and Devouring Blade (`pact_attacks` 2 and 3), Eldritch Smite (`eldritch_smite`, `after_hit_with: pact`), Lifedrinker (`lifedrinker`, `spend_hit_die`), Eldritch Spear (`spell_range` and `spellRangeBonus`), Repelling Blast (`spell_push`), Eldritch Mind (Advantage on Concentration saves), Devil's Sight (`devils_sight: 120` on `Senses`), Witch Sight (Truesight 30 ft), Gift of the Protectors (`protects`, `protector` modifier, 1/Long Rest ward to 1 HP), Pact of the Chain (at-will Find Familiar with 7 special forms and `commands_familiar: attack`), Investment of the Chain Master (`chain_master` 40 ft Fly/Swim speed, owner spell save DC, Necrotic/Radiant familiar damage, `commands_familiar: bonus_attack`, and `chain_resistance` Reaction decision), and at-will casts with `self_only`, `max_dice` (Fiendish Vigor) and `in_shadow` (One with Shadows).
- **Spells (pp. 117 and 140).** Compulsion (`compels`, `compelled` modifier, Bonus Action direction via `again` with `word`, and repeat WIS save via `compulsion_save`), Hellish Rebuke (Reaction check in `cast`, triggered in `src/handlers/hellish-rebuke.js`), and Hex (transferring its ability-check Disadvantage modifier in `move_mark`).

The code is in `src/models`, `src/rules` (`casting.ts`, `combatant.ts`, `grid.ts`, `sheet.ts`), `src/services` (`encounter.ts`, `options.ts`, `play.ts`) and `src/messages/en.ts`. `schemas/` and the bundled content are regenerated, and the saved list of public names has `spellRangeBonus`. The tests are in `test/rules/bard-warlock.rules.js`, `test/rules/warlock-invocations.rules.js` and `test/ai/bard-warlock.rules.js`, outside the engine.

### Corrections to the Bard and the Warlock (P26, 2026-12-25)

After an independent review. Pages are from the SRD 5.2.1.

- **Thirsting Blade and Devouring Blade (pp. 72, 74).** The attacks they add are for the pact weapon only (`pact_extra`).
- **Death Ward (p. 122)** works again on damage that would kill outright. Only Gift of the Protectors (p. 73) leaves that out, and it ends when its Warlock is dead.
- **"Once per turn when you hit".** `hits`, `monk_hits`, `pact_hits` and `features_used` start afresh with every turn, not only at the end of the creature's own.
- **Hurl Through Hell (p. 76).** Its target comes back when the Warlock's next turn would have ended, also if the Warlock has died.
- **Peerless Skill (p. 35).** Each attack of a spell can use it while uses are left (`peerless_uses`), and Dispel Magic's check (p. 124) spends the use too.
- **Compulsion (p. 117)** takes any of the eight directions on the map. **Hex (p. 140)** keeps its ability when it moves.
- **Lifedrinker (p. 73)** spends no Hit Point Die while something keeps the Warlock from regaining Hit Points.

The tests are in `test/rules/p26-corrections.rules.js`, outside the engine.

### Corrections to the higher spells, and foretelling rolls for Initiative (P24 and P37, 2026-12-25)

After an independent review. Pages are from the SRD 5.2.1.

- **Confusion (p. 117)** grows with its slot: `spellArea` takes the slot level.
- **Stinking Cloud (p. 165)** takes the actions only of someone who gets the zone's condition.
- **Fly and Gaseous Form (pp. 133 and 135).** `hover` in a modifier keeps it in the air, and so does `vapor`. The Potion of Flying has it too.
- **Gaseous Form (p. 135)** also stops readied attacks and spells, Parry, Shield and Counterspell, and the features that attack, cast, or hold something up (`presents`, for the Holy Symbol, and for the notes and words of Countercharm).
- **Dimension Door (p. 124)** fails with 4d6 Force damage each when no space is free for the companion, or in solid ground. The caller's `grid` can say what is `offMap`.
- **Faithful Hound (p. 129)** bites whoever is in its own space, too.
- **Arcane Hand (p. 110).** What it holds gets free when it is more than 5 feet from the hand, not from the caster.
- **Blink (p. 114)** asks where to come back, as the decision `returns`.
- **Summon Dragon (p. 166).** The type of the breath is a choice of its own (`breath`), and is the shared Resistance (`same_as`) when nobody says.
- **Suggestion and Mass Suggestion (pp. 166 and 148)** have `heard`: not for the Deafened, nor for a creature without a language. Mass Suggestion ends as a whole, and only by damage from its caster's side.
- **`heard`** counts the Deafened condition of a Silence.
- **Prescience** is asked about before each Initiative roll (`initiative_declared`), also before the first round. All of them together count as one turn.

The code is in `src/models`, `src/rules` (`combatant.ts`, `grid.ts`, `rng.ts`, `sheet.ts`, `summons.ts`), `src/services/encounter.ts` and `src/messages/en.ts`. `schemas/` and the bundled content are regenerated. The tests are in `test/rules/spell-corrections.rules.js`, outside the engine.

### Corrections to changing shape, the Druid and the Ranger (P25, 2026-12-25)

After an independent review. Pages are from the SRD 5.2.1.

- **Wild Shape and Polymorph (pp. 42, 153 and 187).** A form that burrows has its Burrow Speed (`burrow` in `special_speeds`).
- **Polymorph (p. 153)** "replaces" the statistics: `polymorphSheet` also leaves out the target's own Blindsight, Truesight, Immunities, Vulnerabilities, defense against missiles, untrained armor and its other features.
- **Polymorph's limit (p. 153).** `formLimit` gives the highest Challenge Rating a creature can become. What a spell called has "CR None" and no level, which counted as no limit. It is now 0, or the level of its spell with the setting `unrated`.
- **Immutable Form (p. 274).** A golem "can't shape-shift", so Polymorph can't be cast on it (`keepsShape`).
- **Primal Strike (p. 43)** has `own_turn`: "Once on each of your turns", so not with an Opportunity Attack.
- **Giant Insect (p. 136).** Venomous Spew's Poisoned condition ends at the start of the insect's next turn, Web Bolt makes the target's Speed 0 until then, and the spider clings (`clings`).
- **Precise Hunter (p. 59) and Multiattack Defense (p. 61)** go for the attack rolls of spells as well (`hunterModes`).
- **Superior Hunter's Prey (p. 61)** comes after any damage to the marked creature, a spell's too (`landed` in `casting.ts`), and not when no damage was taken. Superior Hunter's Defense can also answer 1 damage.

The code is in `src/models/encounter.ts`, `src/rules` (`casting.ts`, `shapes.ts`, `sheet.ts`), `src/services/encounter.ts`, `src/index.ts` and `content/srd-5.2.1`. The bundled content is regenerated, and the saved list of public names has `formLimit` and `keepsShape`. The tests are in `test/rules/p25-corrections.rules.js`, outside the engine.

### Spells of levels 6 to 9 (P27, 2026-12-25)

The 59 spells that were still missing. What each does is data in `content/srd/patches.json`, and what no other spell does is in the new `src/services/highest-spells.ts`, which `encounter.ts` calls at fixed moments: when a spell is cast, a turn starts or ends, someone is moved or hit, an effect or an area ends. Pages are from the SRD 5.2.1.

- **What a spell can say.** `unique` (a rule of its own, such as `time_stop`, `maze`, `tsunami` or `prismatic_wall`), `areas` (several areas at once: Meteor Swarm, Fire Storm), `leaves` (its caster and others leave the fight: Teleport, Plane Shift, Word of Recall, Etherealness, Gate), `power_word`, `within`, `form_rules` (`casts`, `lasting`, `without`, `most_cr`, `max_size`, `any`), `restores.pool` and `slays`. A zone can say `heals`, `shields_from`, `antimagic`, `stays`, `moves_along` and `close`, and a wall `round` and `breaks`.
- **Actions.** `recover` (out of a Maze or an Irresistible Dance), `end_zone` (the bead of Delayed Blast Fireball), and `again` with a `condition` (Eyebite), a `form` (Shapechange, Animal Shapes), a new line (Sunbeam) or a body (Magic Jar). A cast can have `wish`, which takes a level 9 slot for another spell and skips its components.
- **Shapes.** `shapechangeSheet` keeps the mind, the proficiencies and the Spellcasting of whoever cast Shapechange (p. 161). It builds on `polymorphSheet`.
- **Time Stop (p. 169)** gives its caster 1d4 + 1 turns in a row, in which nobody else's effects run on. It ends as soon as someone else is affected.
- **Antimagic Field (p. 109)** puts aside what lasts on a creature while it is inside, and refuses spells and Magic actions in and into it.
- **Globe of Invulnerability (p. 136)** stops spells of level 5 or lower, or higher with a higher slot, that are cast from outside.
- **Contingency (p. 119)** waits for its caster to be at half its Hit Points. `canBeContingent` says which spells it can hold.
- **Disintegrate (p. 124)** also ends what is in `FORCE_SPELLS`. Both names are public.
- **A ring of a Prismatic Wall (p. 155)** isn't measured against the 90 feet of a straight one.

The code is in `src/models`, `src/rules` (`casting.ts`, `shapes.ts`, `sheet.ts`), `src/services` (`encounter.ts`, `highest-spells.ts`, `options.ts`, `play.ts`), `src/index.ts` and `src/messages/en.ts`. `schemas/`, the bundled content and the saved list of public names are regenerated. The tests are in `test/rules/highest-spells.rules.js` and `test/ai/highest-spells.rules.js`, outside the engine.

`tests/json-schemas.test.ts` gives the compiling of a schema 30 seconds instead of 5: the monsters' schema needs most of 5 by itself. What it checks is the same.

### The Assassin (P51, 2026-12-25)

The rules of a Rogue subclass that isn't in the SRD, from the sheet Allen checked. The subclass itself is in `content/arbanis/subclasses/assassin.json`, outside the engine. Four new `rules`:

- **`surprising_strikes`.** In round 1, Advantage on attacks against anyone whose turn hasn't started, and a Sneak Attack adds the Rogue level to its damage. The level is a flat bonus (`rider_bonus` in `prepareAttack`), so a Critical Hit doesn't double it.
- **`roving_aim`.** Steady Aim leaves the Speed as it is.
- **`envenom_weapons`.** 2d6 Poison with each failed save against Cunning Strike's Poison, past Resistance. The repeated saves keep it in `repeat_save.hurts`.
- **`death_strike`.** A Sneak Attack that hits in round 1 asks for a Constitution save, and on a failure all of the attack's damage is doubled.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/combatant.ts`, `src/services/encounter.ts`: the rules.
- `src/messages/en.ts`: the lines in the log.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules/assassin.rules.js`, outside the engine.

### Wands, staffs, rods and Spell Scrolls (P46, 2026-12-25)

What each item does is data in `content/srd/magic-items.json`. These are the rules it can name. Pages are from the SRD 5.2.1.

- **Spells from an item.** A power can say `changes`, for a spell that the item casts differently: Wand of Fear's Cone of 60 feet (p. 250). `addItemPowers` files that version as a spell of its own (`item_version`), on no class's list. Item spells take no Material components.
- **Last charges (`last_charge`).** The d20 after the last charge: destroyed or turned into another item on a 1, charges back on a 20 (pp. 245 to 251). `regains` can be a number, and `starts` says how many charges a new item has.
- **Powers used on a hit or a save (`reacts`).** Staff of Striking, Staff of Withering, Staff of Thunder and Lightning and Rod of Lordly Might ask after a hit (decision `item_hit`). Staff of Charming (p. 245) turns a failed save into a success (`resist_enchantment`) and a spell back on its caster (`reflect_enchantment`).
- **Absorbing (`absorbs`).** Rod of Absorption (p. 241) and Staff of the Magi (p. 246) take in a spell cast at their holder alone, with the decision `absorb_spell`. `makes_slot` turns the rod's energy into a spell slot.
- **Retributive Strike (`breaks`; pp. 245 and 246).** The staff breaks, for so many times its charges.
- **Spell Scrolls (p. 244).** A scroll is a `variant` for each spell there is (`"$variant"`). `services/items.ts` has the table of save DCs and attack bonuses. A spell of too high a level takes a check (`readsScroll`), and one that takes longer than an action can't be read in a fight.
- **Wand of Wonder (p. 251).** Its table is the new `services/wonder.ts`. Powers that only the table uses are `hidden`.
- **Shapes of an item (`shifts`).** Rod of Lordly Might is a Mace, Longsword, Battleaxe or Spear (p. 241). Staff of the Python is called back with `recalls`, and `shatters` when its snake dies (p. 247).
- **Rules.** `spells_past_half_cover` (Wands of the War Mage, p. 251), `resist_enchantment` and `use_magic_device` (Thief, p. 64: a d6 that can save the charges, and any scroll with Intelligence).
- **Zones.** `clear_to_caster` (the cloud of the Staff of Swarming Insects, p. 246), and the space where a Rod of Alertness is planted is in its own light.

The code is in `src/models`, `src/content/catalog.ts`, `src/rules` (`combatant.ts`, `grid.ts`, `items.ts`, `rng.ts`), `src/services` (`encounter.ts`, `items.ts`, `options.ts`, `play.ts`, `wonder.ts`), `src/index.ts` and `src/messages/en.ts`. `schemas/` is regenerated. The tests are in `test/rules/items-wands.rules.js` and `test/ai/items.rules.js`, outside the engine.

### Correction after the review of P46 (2026-12-26)

- **Magic Resistance (p. 185, and "Magic Items", p. 205)** helps against whatever an item does. Only a witch's thrown brew is `nonmagical`. The new rule `magic_resistance` is "against spells and other magical effects" (Holy Avenger p. 226, Robe of the Archmagi p. 240, Spellguard Shield p. 244), and `spell_resistance` stays "against spells": `resistsMagic` in `src/rules/combatant.ts`.
- **Out of its holder's hands (`away` on an item).** A planted Rod of Alertness (`planted` on its zone, p. 241) and a Staff of the Python that is a snake (p. 247) give nothing and aren't attacked with. The new action `pull_up` takes the rod from the ground, for anyone within 5 feet.
- **Creatures its user can see (`seen` on a save):** Terrify (p. 242) and Rod of Rulership (p. 242).
- **Rod of Lordly Might (pp. 241 and 242):** its powers need a melee attack, so not a throw, and a hit can use more than one. Drain Life heals half of the damage that gets through.
- **Spells from an item are at the lowest caster level (p. 206)**, which is what a cantrip goes by. Use Magic Device adds Intelligence (p. 64).
- **Staff of Charming (p. 245)** resists cantrips too, and the question says which spell it is.
- **Wand of Wonder (pp. 251 and 252):** the Restrained creature turns to stone, its Lines end at the chosen point, Polymorph does nothing to a creature that keeps its shape, and Enlarge falls on the holder when the nearest creature can't be seen.

The tests are in `test/rules/items-wands.rules.js` and `test/ai/items.rules.js`.

### The Battle Master, Gloom Stalker, Oath of Vengeance, Path of the Zealot and College of Valor (P50, P51 and P53, 2026-12-25)

The rules of five subclasses that aren't in the SRD, from the sheets Allen checked. The subclasses and the maneuvers are in `content/arbanis`, outside the engine. `src/services/subclasses.ts` is new and holds what they do. `encounter.ts` calls it where an attack, a save, a turn or a fall to 0 Hit Points needs it.

- **New `rules`**, one for each maneuver (`maneuver_...`) and for the features that a fight has to know of, such as `umbral_sight`, `fanatical_focus` and `rage_of_the_gods`. An action's `subclass` says which of these features it starts.
- **A damage rider can add half a level** (`half_level`), for Divine Fury.
- **A question about any of these** is a `feature_choice`, with the best way first.
- **New marks:** `vowed`, `feinted`, `lunging`, `known`, and `others` (Distracting Strike). `known` lasts for the whole fight.
- **`free_move`** is a move that a feature gives outside a turn: Relentless Avenger, Maneuvering Attack.
- **A cantrip in place of an attack** (`in_attack` on `cast`), for the College of Valor.
- **Simplified:** whoever moves by Maneuvering Attack provokes no Opportunity Attack from anyone, not only from the target.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/sheet.ts`, `src/rules/combatant.ts`, `src/services/encounter.ts`, `src/services/lifetimes.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log. `src/index.ts`: `superiorityOf`.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules` (one file for each subclass) and `test/ai/phb-martial.rules.js`, outside the engine.

### The Wild Heart, World Tree, Dance, Elements, Mercy, Shadow, Glory and Ancients (P53, group 2, 2026-12-25)

The rules of eight more subclasses that aren't in the SRD, from the sheets Allen checked. The subclasses are in `content/arbanis`, outside the engine. `src/services/subclasses-second.ts` is new and holds what they do. `subclasses.ts` calls it at the same moments as its own.

- **New `rules`** for what a fight has to know of, such as `rage_of_the_wilds`, `battering_roots` and `glorious_defense`. Some belong to a toggle, so that they only count while it is on: `elemental_attunement`, `cloaked`, `living_legend`, `swift_spells`.
- **New `subclass` values** on an action: `travel_along_the_tree`, `shadow_step`, `move_darkness`, `cloak_of_shadows`, `elemental_attunement`, `hand_of_healing`, `hand_of_healing_in_flurry`, `inspiring_smite`.
- **`to` on a `feature` action:** where it takes someone, or where the Darkness goes.
- **`damage_type` on an attack** can be one of the five elements, for a Warrior of the Elements.
- **`bonus_action` on `cast`** works for any spell that takes an action while Elder Champion is on.
- **New marks:** `tree_life` (Temporary Hit Points that end with a Rage) and `stepped` (Shadow Step's Advantage).
- **Simplified:** Destructive Stride deals the element that its target resists least. Inspiring Smite is shared out evenly. A friend who stays in an Aura of Alacrity always has its 10 feet. Hand of Ultimate Mercy, Animal Speaker, Nature Speaker and the longer jumps of Peerless Athlete do nothing in a fight.
- **Improved Shadow Step** gives its Unarmed Strike only for the Focus Point, which `amount` on the action spends in the shade too (Allen, 25 December 2026).
- **Rage of the Gods** (group 1) can save the Zealot too, as Allen decided on the same day. It isn't checked against the book.
- **Left out:** Beast Sense (Wild Heart) and Yolande's Regal Presence (Glory, level 17), which aren't in the SRD.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/sheet.ts`, `src/rules/combatant.ts`, `src/services/encounter.ts`, `src/services/lifetimes.ts`, `src/services/subclasses.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log. `src/index.ts`: `inShadow`.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules` (one file for each subclass) and `test/ai/phb-second.rules.js`, outside the engine.

### Corrections to the five and the eight (P50, P51 and P53, 2026-12-25)

From Antigravity's review. Each point was checked against two public summaries of the 2024 rules (AideDD and Roll20), not against the book.

- **Avenging Angel** frightens an enemy that starts its turn in the aura, and no longer one that walks in or is walked up to. `haunts` is gone.
- **Vow of Enmity and Sacred Weapon** come only with the Attack action (`startAttacking`), which `features_used` remembers as `attack-action`.
- **Any attack roll.** `strikeFor` in `castSpell` lets a spell's attack roll have what subclasses do: Precision, Feinting, Disarming, Distracting, Goading, Maneuvering and Menacing Attack, and both sides of Combat Inspiration. Parry, Riposte and Glorious Defense answer one too. `parryFor` gives a list.
- **Battle Magic** gives an attack with a weapon (`granted_attacks` of `weapon`), and no Unarmed Strike.
- **Relentless** asks whether to roll its d8 or to spend a bigger die.
- **Maneuvers.** One whose effect can't work still adds its die to the damage. Rally, Maneuvering Attack and Commander's Strike, and Tandem Footwork (Dance), need someone who can see or hear. Bait and Switch works between different sizes, and not with someone Incapacitated. Lunging Attack counts any 5 feet moved just before. Sweeping Attack and Commander's Strike let the player pick.
- **`expects`** in a decision's `about` says what the rest of a hit should do, so that tactics don't waste a die.
- **Left as it was:** the die for a check is offered after a failure against a known DC. A disarmed creature picks its weapon up on its next turn, as the SRD lets it.

The code is in `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/services/encounter.ts`, `options.ts`, `subclasses.ts` and `subclasses-second.ts`, `src/models/encounter.ts` and `src/messages/en.ts`. The tests are with those of each subclass.

### The witch to level 20 and the War Domain to 17 (P35, 2026-12-25)

The rules are Allen's (the build kit V4, and the War Domain sheet, D177), so none has an SRD page. The data is in `content/arbanis`, outside the engine. New fields change nothing for content without them, and `src/models/content.ts` says what each one means.

- **Charms.** `charm` names one of fourteen in the new `src/services/witchcraft.ts`, which `encounter.ts` calls when an attack, a save, damage, a spell or a Legendary Action happens. A charm costs a charge and the Reaction, or a use of Marked Fate, and asks with the decision `charm`. What answers a hit or damage waits until that is over.
- **Curses.** Conditions can be `branded`, `fewer_attacks`, `wastes` and `dooms`, and a curse can last `until_its_turn_ends`.
- **Withering, omens and One Shadow.** `withers` on a free casting, the rules `omens`, `threads_in_hand`, `one_shadow` and `old_magic_remembers`, and `recalls`. Omens use the foretelling rolls of P37. Without the feature, as in the form of a Shapechange, nobody can use the rolls.
- **Brews.** `brew` on an item gives its doses by witch level.
- **War God's Blessing.** `blessed` and `spends` on a free casting.
- **Spells outside the SRD.** `drags`, `arrives`, `crowns`, `force.reach`, and `starts` on a zone. The decision `crown` asks whom someone under a Crown of Madness attacks.
- **Choices.** Choices of one class with the same `tag` never offer the same option twice.
- **Settings.** `charms_hurt` and `corn_dolly`.
- **Changing shape.** Whoever had burrowed in a form that ends, and can't burrow itself, comes up out of the ground. The rules don't say what happens to it.
- **After Antigravity's review of pull request 69.** `fixed_hit_points` on a class refuses a rolled level. `force.unoccupied` has a force appear in a free space its caster can see (Grasping Vine). `needs_melee_weapon` asks for the Material component of Steel Wind Strike. The modifier `lends_temp_hp` takes a brew's Temporary Hit Points away when its time is over, unless others have taken their place. A save against the last of a brew still counts as one against a brew.

The code is in `src/models`, `src/rules` (`build-resolution.ts`, `casting.ts`, `combatant.ts`, `sheet.ts`), `src/services` (`encounter.ts`, `play.ts`, `witchcraft.ts`), `src/index.ts` and `src/messages/en.ts`. `schemas/` and the saved list of public names are regenerated. The tests are in `test/rules/witch-levels.rules.js`, `witch-charms.rules.js`, `war-domain.rules.js` and `test/ai/arbanis.rules.js`, outside the engine.

### The Cauldron Witch and the Malefic Witch (P36, 2026-12-26)

The rules are Allen's (the build kit V4), so none has an SRD page. The mephits' stat blocks are the SRD's. The data is in `content/arbanis`, outside the engine, and new fields change nothing for content without them.

- **Curses in layers.** The feature rules `layered_hex`, `malign_bite`, `harsher_curses`, `baleful`, `ripening`, `curse_burst` and `passed_down` are played in `src/services/witchcraft.ts`. The penalty to Charisma saves is counted per witch, up to 4. A creature never has the same curse twice.
- **Festering Hex.** A condition can be `festers`, and its effect counts how far the die has grown. The first save at the end of its turn can't end it.
- **When a cursed creature dies**, its curses burst first, and then the witch is asked whether to pass one on (the decision `charm`, with the new moment `creature_dies`). This also works when the curse itself, a burst or something other than damage is what kills it.
- **Brews.** `cauldron` on a feature's action is `boil_over`, `transmute` or `share`, with `becomes` and `variant` on the action that uses it. `potent_brewing` gives the strong doses early. A sheet lists the `recipes` its owner knows.
- **Summons.** `at_most` on a feature's summons sends the oldest away for a new one, and `rounds` says how long they last.
- **Resources.** `max.plus` adds to what another source gives. The rule `leaves_the_dead` keeps Finger of Death from raising a zombie.
- **Choices.** A choice whose tag was already given in full by an earlier feature offers only what is new.

The code is in `src/models` (`content.ts`, `encounter.ts`), `src/rules` (`build-resolution.ts`, `combatant.ts`, `sheet.ts`), `src/services` (`encounter.ts`, `highest-spells.ts`, `witchcraft.ts`) and `src/messages/en.ts`. `schemas/` is regenerated. The tests are in `test/rules/malefic-witch.rules.js`, `test/rules/cauldron-witch.rules.js` and `test/ai/witch-traditions.rules.js`, outside the engine.

After Antigravity's review, `src/services/witchcraft.ts` also lets a witch use her own brews at her own strength, and gives everyone else the strongest on their side. Passed Down reaches whoever her familiar sees from level 18 (One Shadow).

### Casters, shape-changers and summoners (P32, 2026-12-25)

What monsters do with spells, forms and other creatures, as data in `content/srd/patches.json`. Pages are from the SRD 5.2.1.

- **What a stat block can say.** `casts.twice` (Hellfire Spellcasting: two spells with one action, one of them this one), `casts.shuns_light` (Phantasms), the note "another creature" on a spell (Unicorn's Blessing), `stores` (Spell Storing), `escapes` (Misty Escape), `targets.or_charmed` (a vampire's Bite), and the deeds `shift`, `raise`, `animate` and `ethereal` with `brings`.
- **Casting in a Multiattack.** `cast` takes `multiattack` and `replaces`, like `save_action`: the spell is one of the attacks, or goes beside them. Which spells may do that is for the caller, who reads the text.
- **Shape-Shift.** A combatant's `form` is one of the forms of its own stat block. `formedMonster` in `src/rules/shapes.ts` gives that form's size, Speeds and abilities ("Bite (Wolf or Hybrid Form Only)"), and `formOf` says which it is. Hit Points and everything else stay. A vampire's mist takes no actions and resists everything but sunlight. The settings `mimic` and `shapes` say which form a creature starts in.
- **Moonbeam (p. 151)** gives a shape-shifted creature that fails its save the true form back, also from Wild Shape and Polymorph, and keeps it so until it has left the light (`beamed`).
- **Create Specter and Animate Trees.** `bring` has become `bringOne`, which can also say what the new creature lacks, its scores, and how far from its maker it lasts (`leash`). The caller says where the trees are.
- **Shield as a monster's Reaction.** `shieldOf` and the Counterspell of a stat block share one count of uses (`reactionSpell`).
- **The new action `store`** puts a spell in a Shield Guardian before the fight starts, with its caster's numbers. It keeps the caster's ability modifier (`casts.modifier`) and the spell's own casting time.
- **After Antigravity's review of pull request 68.** The deed `ethereal` can be a spell (`spell`, the ghost's), can't be done in an Antimagic Field (p. 109) or while befuddled, and needs a save in a Forcecage (p. 134). Moonbeam holds only whoever was shape-shifted when it failed the save, and a vampire that it holds is destroyed at 0 Hit Points. A cloud of mist can't be on a water square, only above it (p. 336). The dryad's Charm Monster ends when it casts the spell again (p. 282).

The code is in `src/models` (`content.ts`, `encounter.ts`), `src/rules` (`shapes.ts`, `rng.ts`), `src/services` (`encounter.ts`, `monster-effects.ts`, `options.ts`), `src/index.ts` and `src/messages/en.ts`. `schemas/` and the bundled content are regenerated. The tests are in `test/rules/casters-shapes.rules.js` and `test/ai/casters-shapes.rules.js`, outside the engine.

### Legendary Actions (P33, 2026-12-26)

The engine had Legendary Resistance and Legendary Actions of one step. Now they can do several things in the order of their text, as data in `content/srd/patches.json`. Pages are from the SRD 5.2.1; the rule is on p. 257.

- **What a stat block can say.** A Legendary Action can have a `deed` that moves or teleports before its attack, or after its spell or save (`deed_last`), Hit Points it `regains` (Psychic Drain, p. 258), and a `wave` around the monster or around the space it left (Deathly Teleport, p. 304; World-Shaking Movement, p. 332). `bolster` can shield someone else for a time (Shimmering Shield, p. 334). Effects can have `concentration_saves` (Cloud of Insects, p. 264), `banishes` (Banish, p. 292) and `exhausts` (Weight of Years, p. 328).
- **After a turn and before the next.** `next_turn` with `phase: "end"` only ends the turn, and the next `next_turn` goes on from there (`turn_over`). Without `phase` nothing changes.
- **Step by step.** `legendary` with `begins` spends the use, and `legendary_owed` holds what it still may do. Its parts are the usual actions `attack`, `cast`, `save_action` and `deed` with `legendary: true`, in the order of the text and each only once, and its moves have `apart`. None of them takes an action, an attack or movement of its own turn. The old form in one step still works.
- **Coffin Nail** (P35) is asked when a Legendary Action begins, so nothing of it happens.
- **Cloud of Insects** gives its Disadvantage before its damage, so that the save this damage calls for has it already. The dice of `regains` are told to the log.
- **The decision `puts_back`** asks the dragon where a banished creature comes back, within 120 feet of itself.

The code is in `src/models` (`content.ts`, `encounter.ts`), `src/rules/combatant.ts`, `src/services` (`by-hand.ts`, `encounter.ts`, `monster-effects.ts`) and `src/messages/en.ts`. `schemas/` is regenerated. The tests are in `engine/tests/legendary.test.ts`, and in `test/rules/legendary.rules.js` and `test/ai/legendary.rules.js` outside the engine.

### Corrections to the spells of levels 6 to 9 (P27, 2026-12-25)

Found by a review of P27 and checked against the SRD 5.2.1. Tests: `test/rules/p27-corrections.rules.js`.

- `services/highest-spells.ts`: what a globe or an Antimagic Field keeps out is now also left out of the Power Words, Maze, Mass Heal, Heal's cure and Conjure Celestial. Disintegrate reaches 60 feet when aimed at a creation of force, and makes a hole in a caged Forcecage (`breached`) instead of ending it. Mass Heal cures only whom it heals (`restores.cures`). Whoever falls into a fissure of an Earthquake has to climb out (modifier `pit`). Tsunami lasts six rounds. Storm of Vengeance is a circle, and its wind disperses gas from the fifth turn on (`gusts`). Prismatic Wall blinds only who sees it, and sheds light. An Antimagic Field lets time go on for what it suppresses, and puts forms and lasting spells aside too (`suppressed.shape`, `suppressed.lasting`).
- `services/encounter.ts`: an effect that becomes permanent as its time runs out stays (Flesh to Stone). A simulacrum shares its caster's Initiative and can't cast Simulacrum. The target of Animal Shapes can end it with a Bonus Action. Reverse Gravity asks a save only of whoever has something fixed beside it. True Polymorph gives the creature type of the new form.
- `rules/shapes.ts`, `services/play.ts`: Animal Shapes keeps Intelligence, Wisdom and Charisma. A form knows which spell it came from (`shape_source`).
- `services/options.ts`: more spells among those that Wish is offered for.

### The Eldritch Knight, Arcane Trickster, Light, Glamour, Moon, Sea and Stars (P53, group 3, 2026-12-25)

The rules of seven more subclasses that aren't in the SRD, from the sheets Allen checked. The subclasses and the spell Fount of Moonlight are in `content/arbanis`, outside the engine. `src/services/subclasses-third.ts` is new and holds what they do. `subclasses.ts` calls it at the same moments as its own.

- **New `rules`** for what a fight has to know of, such as `eldritch_strike`, `spell_thief`, `beguiling_magic`, `circle_forms` and `cosmic_omen`. The constellations of a Starry Form belong to toggles: `archer_constellation`, `chalice_constellation`, `dragon_constellation`.
- **New `subclass` values** on an action: `arcane_charge`, `mage_hand_legerdemain`, `radiance_of_the_dawn`, `mantle_of_inspiration`, `moonlight_step`, `wrath_of_the_sea`, `crashing_waves`, `oceanic_gift`, `oceanic_gift_for_both`, `starry_form`.
- **Spells in place of two attacks** (`spell_in_attacks`), for the Eldritch Knight.
- **`formProblem` and `knownForms`** take a last argument, `moon`: a third of the Druid level as Challenge Rating.
- **`granted_only` on an attack line:** only a feature gives it (the Luminous Arrow).
- **`slot_or_higher`** beside `slot_restores`, **`bonus_action`** in `casts`, **`melee_damage`** in a modifier, and `class_level` as the bonus of a save's damage.
- **`damage_type: radiant` on an attack** also works for a Druid of the Moon in a Wild Shape form.
- **New marks:** `opened` (Eldritch Strike), `handed` (the Mage Hand), `stolen` (Spell Thief) and `omen` (Cosmic Omen). The last two last for the whole fight.
- **Simplified:** the Mage Hand only marks the creature it hovers beside. War Magic works once a turn, also with Action Surge. A stolen spell stays stolen for the whole fight. The Druid of an Oceanic Gift chooses whom the waves strike, with its own Bonus Action. A Cosmic Omen is rolled as the fight begins. War Bond does nothing by itself.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/build-validation.ts`, `src/rules/combatant.ts`, `src/rules/shapes.ts`, `src/rules/sheet.ts`, `src/services/encounter.ts`, `src/services/lifetimes.ts`, `src/services/options.ts`, `src/services/subclasses.ts`, `src/services/subclasses-second.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules` (one file for each subclass) and `test/ai/phb-third.rules.js`, outside the engine.

### Corrections to the eight (P53, 2026-12-26)

From Antigravity's review of group 2. The disputed points were checked against public summaries of the 2024 rules (Roll20, AideDD and dungeonsanddragonsfan.com), not against the book.

- **World Tree.** Only the Temporary Hit Points given to others vanish with the Rage. Branches of the Tree works on friends, who don't save, and on whoever is beside the Barbarian already. With no free space beside it, the nearest one will do. A Speed of 0 is a choice.
- **Ancients.** Elder Champion heals at 0 Hit Points too, and lets any spell with a casting time of an action be a Bonus Action. Undying Sentinel doesn't help against being killed outright (`rescues` and `undying` get `died`).
- **Glory.** Inspiring Smite works once for each Divine Smite. Glorious Defense needs sight. Unerring Strike is `certain` in `AttackOptions`, so that a natural 1 hits too. The reroll of Living Legend needs a Reaction that can be used.
- **Shadow.** Shadow Arts Darkness has no components, moves once a turn, and is the only Darkness its Monk sees through (`sees_through`).
- **Elements.** Empowered Strikes counts only on the Monk's own turn, with the type of the strike.
- **Dance.** Its AC doesn't work with a Shield.
- **Tactics.** Hand of Harm knows what the hit does without it, Tandem Footwork may keep the last die, and Branches of the Tree is turned down when it gains nothing.
- **Left as it was:** the computer doesn't cast the Shadow Monk's Darkness. In 24 test fights it won 10 with it and 14 without.

The code is in `src/rules/combatant.ts`, `src/services/encounter.ts`, `subclasses.ts` and `subclasses-second.ts`, and `src/messages/en.ts`. The tests are in `test/rules/second-corrections.rules.js`.

### Corrections to the seven (P53, 2026-12-26)

From Antigravity's review of group 3. The disputed points were checked against Roll20's pages of the 2024 rules, not against the book.

- **Eldritch Knight.** War Magic has its own rule, `war_magic`: only a Wizard cantrip, and once in each Attack action (`newAttackAction`), so again after an Action Surge. Improved War Magic takes no slot above level 2.
- **Arcane Trickster.** The Mage Hand is gone beyond 30 feet. Spell Thief asks for an Intelligence save, and is used up only when a spell is stolen.
- **Light.** Radiance of the Dawn ends Darkness that its area only touches, also with no enemy near. Corona of Light spoils saves against anyone's spell that deals Fire or Radiant damage, now or later (`dazzled`, `basking`).
- **Moon.** Fount of Moonlight adds to melee attacks with a spell. A friend taken along by Moonlight Step lands where the Druid can see.
- **Sea.** Wrath of the Sea needs sight. **Stars.** Cosmic Omen: Weal works on its own rolls.
- **Left as it was:** the simulator treats an unconscious friend as willing, and Oceanic Gift is steered with the Druid's own Bonus Action.

The code is in `src/services/encounter.ts`, `subclasses.ts` and `subclasses-third.ts`, and `src/models/content.ts`. The tests are in `test/rules/third-corrections.rules.js`.

### Celestial, Archfey, Aberrant, Clockwork, Wild Magic, Abjurer and Diviner (P53, group 4, 2026-12-26)

The rules of seven more subclasses that aren't in the SRD, from the sheets Allen checked. The subclasses, their spells and the three spirits they summon are in `content/arbanis`, outside the engine. New files hold what they do: `src/services/subclasses-fourth.ts`, `subclasses-sorcerers.ts` (Aberrant), `subclasses-wards.ts` (Abjurer, Clockwork) and `wild-magic.ts`. `subclasses.ts` calls them at the same moments as its own.

- **New `rules`** for what a fight has to know of, such as `portent`, `steps_of_the_fey`, `trance_of_order`, `arcane_ward`, `spell_breaker` and `wild_magic_surge`.
- **New `subclass` values** on an action: `healing_light`, `revelation_in_flesh`, `warping_implosion`, `bastion_of_law`, `clockwork_cavalcade`, `arcane_ward`, `surge_teleport`.
- **`sign: normal` in `modifies_roll`:** neither Advantage nor Disadvantage counts (Restore Balance). A feature that is free and used before a roll no longer spends a Reaction (Tides of Chaos).
- **`points` and `silent` in `casts`:** a spell paid with Sorcery Points, without Verbal or Somatic components.
- **`plus`** in the size of a resource, which can also combine a class level and an ability.
- **In stat blocks:** `lashes`, `scorches`, `shields`, and the trigger `own_turn_start`, for the three spirits.
- **New marks:** `bastion` and `surge`.
- **Damage passes the wards** in `applyTo`, before Hit Points are lost.
- **Simplified:**
  - The Surge rows that Allen approved a simple version for. The computer picks the place or target of a random spell.
  - Whoever comes back through Reincarnate has 1 Hit Point.
  - Taunting Step and Dreadful Step also catch friends.
  - Clockwork Cavalcade heals the worst off first, and ends only spells the other side cast.
  - Radiant Soul doesn't add to what a zone does later.
  - Telepathic Speech does nothing in a fight.
  - The numbers of the three spirits come from an unofficial summary of the 2024 rules.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/build-validation.ts`, `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/sheet.ts`, `src/services/encounter.ts`, `src/services/highest-spells.ts`, `src/services/lifetimes.ts`, `src/services/monster-effects.ts`, `src/services/options.ts`, `src/services/play.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules` (one file for each subclass) and `test/ai/phb-fourth.rules.js`, outside the engine.

### Great Old One, Illusionist, Fey Wanderer, Trickery and Beast Master (P53, group 5, 2026-12-26)

From the sheets Allen checked against the 2024 Player's Handbook. The subclasses, the beasts and the spirits of Summon Beast and Summon Fey are in `content/arbanis`, outside the engine. New files hold what they do: `src/services/subclasses-fifth.ts` and `subclasses-duplicity.ts` (Trickery). `subclasses.ts` calls them at the same moments as its own.

- **New `rules`** for what a fight has to know of, such as `psychic_spells`, `thought_shield`, `illusory_self`, `beguiling_twist`, `invoke_duplicity`, `bestial_fury` and `share_spells`.
- **New `subclass` values** on an action: `clairvoyant_combatant`, `blessing_of_the_trickster`, `invoke_duplicity`, `move_duplicity`, `end_duplicity`, `command_beast`, `beast_strikes`.
- **`checks.<ability>`** as the target of an effect (Otherworldly Glamour).
- **`from_double`** on a cast: the spell comes from the Cleric's illusion.
- **`bonus_action`** on Help, for a beast with Exceptional Training.
- **One more target** for a spell that a Beast Master of level 15 casts on itself.
- **New marks:** `linked`, `stepped`, `sly`, `doubled` and `heeding`.
- **Simplified:**
  - A beast's turn comes right after its Ranger's. A command on the Ranger's turn says what it may do then. Without one, `src/rules/fight.js` lets it only move and Dodge.
  - A dead beast can't come back during a fight, because that takes a minute.
  - Awakened Mind by itself and Illusory Reality do nothing in a fight.
  - The Aberration of Create Thrall gets its Temporary Hit Points only when it is cast without Concentration.
  - A Tricksy spirit's Darkness is placed for it.
  - Dreadful Strikes is always added, and the computer doesn't count it when it weighs an attack.
  - A spell from the illusion needs targets that the Cleric sees from its own place. Teleports and summons don't come from it.
  - With Improved Duplicity the target doesn't have to see the illusion.
  - The numbers of the beasts and the spirits that aren't on the sheets, such as their ability scores, come from unofficial summaries of the 2024 rules.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/build-resolution.ts`, `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/grid.ts`, `src/rules/sheet.ts`, `src/services/encounter.ts`, `src/services/lifetimes.ts`, `src/services/options.ts`, `src/services/witchcraft.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules` (one file for each subclass) and `test/ai/phb-fifth.rules.js`, outside the engine.

### Fighting underwater (D231, 2026-12-26)

SRD page 16, "Underwater Combat", for every creature whose whole space is in the water of the caller's `grid`, at altitude 0.

- **Weapons:** Disadvantage with a ranged or thrown weapon, whose range ends at its normal range. Disadvantage with a melee weapon that doesn't deal Piercing damage, without a Swim Speed. It is the attacker who has to be underwater.
- **Fire:** Resistance in the creature's `defenses`. `soaked` on its view says that only the water gives it. An ability with the words "Being underwater doesn't grant Resistance to this Fire damage" goes through it.
- **Which attacks are weapons':** a character's say so. A stat block's are when they are named after a weapon in the weapons table, or another kind of weapon such as a Sword, a Bow or a Harpoon (`namesWeapon`, which `src/rules/hands.js` now uses too).
- **New setting `swimming`:** `underwater` (the default) or `surface`.
- `src/index.ts` exports `hasSwimSpeed`, `isUnderwater`, `isWeaponAttack` and `namesWeapon`, and `tests/__snapshots__/api.test.ts.snap` has them too.
- `src/services/encounter.ts`, `src/models/encounter.ts`, `src/rules/combatant.ts` and `src/messages/en.ts` have the rules. `schemas/` is regenerated.

The tests are in `test/rules/underwater.rules.js` and `test/ai/underwater.rules.js`, outside the engine.

### Fast Hands and the Utilize action (doors, 2026-12-26)

- **`bonus_action`** on `utilize`: a Thief with Fast Hands takes it as a Bonus Action (SRD page 64), to open a second door in a turn.

- `src/models/encounter.ts`, `src/services/encounter.ts`: the new value.
- `schemas/`: regenerated with `npm run content`.

The test is in `test/rules/doors.rules.js`, outside the engine.

### Corrections to group 4 and group 5 (P53, 2026-12-26)

From Antigravity's review of group 4. The disputed points were checked against Roll20's pages of the 2024 rules, not against the book.

- **Celestial.** Celestial Resilience after Magical Cunning is only for creatures the Warlock sees.
- **Archfey.** Refreshing Step needs sight of the other creature. Misty Escape takes any spell slot of level 2 or higher, a Pact Magic slot first, and none in a turn that a slot was spent in.
- **Aberrant.** Revelation in Flesh takes no more points than there are changes left. `sees_invisible` can be a number of feet: 60 for See the Invisible.
- **Clockwork.** Clockwork Cavalcade goes by the Sorcerer's side, so it ends an enemy's spells on enemies too, and never its own side's.
- **Wild Magic.** Tamed Surge brings Tides of Chaos back. Row 97-00 can give back a Pact Magic slot. The save against its own Polymorph uses the Sorcerer's DC. Bend Luck is for another creature (`others_only` in `modifies_roll`). A `chance` note about a Somatic spell says so itself, so a surge's die doesn't.
- **Abjurer.** A whole ward takes no slot. Spell Breaker gives a Pact Magic slot back too.
- **Diviner.** Expert Divination goes by the level of the slot.
- **Spirits.** A Defender's Temporary Hit Points need sight, and Healing Touch is for another creature. Berserk Lashing answers any damage once the action is over (`lashOut`), and moves the spirit half its Speed nearer when it can't strike. Heated Body burns whoever starts a turn Grappled by the spirit (`scorches_held`).
- **The same mistakes in group 5.** Misty Wanderer needs sight of whoever comes along, and Illusory Self can take a Pact Magic slot.
- **Left as it was:** a potted plant keeps the Hit Points it had, as Allen approved. A Dispel Magic or Counterspell that fails still mends the Arcane Ward, because it was cast with a slot.

The code is in `src/services/encounter.ts`, `monster-effects.ts`, `subclasses-fourth.ts`, `subclasses-fifth.ts`, `subclasses-sorcerers.ts`, `subclasses-wards.ts` and `wild-magic.ts`, `src/rules/sheet.ts` and `src/models/content.ts`. The tests are in `test/rules/fourth-corrections.rules.js`.

From the review of group 5, checked the same way:

- **Great Old One.** Psychic Spells takes the patron's spells for Warlock spells too (`isWarlocks`), and changes the damage of Hex and of all of Hunger of Hadar. What Create Thrall adds from Hex is Psychic damage.
- **Illusionist.** Phantasmal Creatures calls both spirits as Illusions (rule `phantasmal_creatures`, `schoolOf`), so Improved Illusions counts for them. A Wizard who knows Minor Illusion already doesn't get to pick another cantrip instead.
- **Trickery.** Blessing of the Trickster needs a living creature. The illusion only distracts who can see its space, and whoever can't teleport can still make and move it (`checkPlace`).
- **Beast Master.** The beast vanishes when its Ranger dies. The beasts add the Proficiency Bonus to all skills, the Beast of the Sea has Darkvision 90 feet, and a beast of the land or the sea can strike with another kind of damage (more forms).
- **Spirits.** A Tricksy spirit's Darkness is right beside it. Summon Fey isn't on the Sorcerer's list.

The tests are in `test/rules/fifth-corrections.rules.js`, and those of the tactics in `test/ai/phb-fourth.rules.js` and `phb-fifth.rules.js`.

### Corrections after the stress test (2026-12-26)

From Antigravity's stress test of 196 fights, and the same mistakes in other places.

- **Fights that stopped.** Rays and darts after the one that killed a character are lost, as they are after the one that defeated a monster. Ice Knife's burst passes over whoever its own attack defeated. `sheds` takes off only a condition that a creature has itself, not one that comes with another: for Searing Vengeance, Power Word Heal, a suppressed spell and the conditions that a feature removes. Whoever Searing Vengeance can't heal, because something keeps it from regaining Hit Points, stays down and still makes its Death Saving Throw.
- **Sharing a space.** What hangs on to a creature, or is held in its space, keeps out of a third creature's space (`placeWith`): over another part of the space it shares, or else right beside it. It also stays in the air with whoever carries it, and comes down with it. Levitate stops under someone who is in the air above.
- **Falling on someone.** The SRD doesn't say where a creature lands. New setting `landing`: the `same` space (the default, D235), where whoever ends a turn is Prone (p. 14), or the `nearest` free one.
- **Dice.** The dice of Gibbering's random target, of `weakens` (Draining Swipe), of `again_drains` (the Death Dog's Bite) and of whom a Wand of Wonder leaves out have a note. Gibbering's d8 and the d6 of Reflective Carapace are of the kind `chance`, so they don't count as a bonus to the next roll.

- `src/services/encounter.ts`, `monster-effects.ts`, `highest-spells.ts` and `subclasses-fourth.ts`, `src/models/encounter.ts` and `src/messages/en.ts` have the changes. `schemas/` is regenerated.

The tests are in `test/rules/stress-corrections.rules.js`, outside the engine.

### The creatures of Arbanis, batch 1 (P38, 2026-12-26)

What the first ten creatures from the sheets Allen approved (D178) do that no SRD monster does. Their stat blocks are in `content/arbanis/monsters`, outside the engine.

- **Traits:** `save_against` (Advantage on saves against some conditions, with an ally near or in sight of the banner), `breaks` (a save once half the band is down, or it flees), `easily_stopped`, and `avenges` for `attack_advantage`.
- **Reactions:** `ally_miss` (Rally the Corps), `ally_hit` (Into the Wind) and `miss` (Take Them!).
- **`bind`** as a deed (Manacles), `or` for a second way out of what holds someone, and `or` for a second ability on a save (Seize).
- **`slips_away`** on a hit (Ricochet).
- **The setting `banner`**, for a company that sees its banner.
- **Advantage against conditions** now counts for the saves that monsters' abilities ask for as well, not only for those of spells.
- **`TABLE_SCHEMAS`** has its type written out, because the inferred one became too long to compile.
- **Simplified:**
  - The banner can't be taken or burned.
  - Half the band is counted by creatures of the same stat block on one side. Whoever fails the save flees for the rest of the fight.
  - Into the Wind and Rally the Corps answer attack rolls. Into the Wind doesn't answer those of spells.
  - Battle Surge is a Bonus Action that adds two attacks to the Multiattack.
  - A spinwheel doesn't bounce off walls. After a hit, the rest of its movement provokes nothing.
  - Doubled jumps (Stoop) and calling a weapon back (Bonded Weapon) do nothing. A Longsword is never swung two-handed, because the knight and the captain carry a Shield.
- **After the review of 26 December:**
  - Both dice are told when a hit is rerolled after a miss was (Rally the Corps, then a Hagstone). Rally the Corps is also offered when a Shield, a Parry or a Hagstone turns the hit into a miss.
  - Whoever takes a hit for someone else is asked after the target's own Shield or Parry, not before.
  - Advantage against conditions also counts against a Grapple, a Shove, the Topple mastery, the Open Hand Technique and Cunning Strike.
  - Battle Surge adds its attacks to a Multiattack that has begun. Take Them! isn't called at someone too big to seize. A Blinded trooper doesn't see the banner.

- `src/content/catalog.ts`, `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/rng.ts`, `src/services/encounter.ts`, `src/services/monster-effects.ts`, `src/services/options.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules/arbanis-creatures.rules.js` and `test/ai/arbanis-creatures.rules.js`, outside the engine.

### The creatures of Arbanis, batch 2 (P38, 2026-12-26)

What the monsters of the second batch (D178) do that nothing before them did. Their stat blocks are in `content/arbanis/monsters`, and the two templates in `src/rules/templates.js`, outside the engine.

- **Traits:** `doused_by`, `shatters`, `hive`, `under_snow`, `feels`, `wary`, `worded`, `immovable`, and for the marks of a Changed Beast `charged`, `flowers`, `startles`, `hushed`, `one_mind` and `blurred: "dim"`.
- **Deeds:** `summon` (who comes acts at once), `command`, `nestle`, `gnaw` and `prank`. A form can stay for the rest of the fight (`stays`), and a legendary action can be used a number of times a day.
- **On a hit or a failed save:** `lifts`. `reacts` to a hit can make it miss, a Critical Hit too (`misses`).
- **Items:** a creature can be inside a magic item (the condition `nestled`), and an item can be `gnawed`: it is only what it was made from.
- **`made_from`** names the SRD creature that a template changed, so that its old abilities are judged by the coverage list.
- **`unless_grappled`** is a reason for damage again: the SRD's Mimic dealt no Piercing damage to someone it wasn't holding.
- **Legendary actions with a Cube** start at the corner of a square. In the middle of one they caught nobody.
- **Simplified:**
  - Any ground but rock, ice and water counts as deep snow. A Snow Swimmer moves on the surface, and where it is stays known.
  - Not Twice counts the spells cast at it, not the later saves in the area of a spell.
  - What the Deep Mother brings appears in any free space within its range, and stays when she dies. Her Hum hurts only enemies.
  - Dispel Magic always gets a Wickmite out of an item. Prank is for weapons, because only attack rolls are made with an item. Nobody can break the item.
  - Fog, open flames, the ground that Brand leaves burning, and a chewer that never retreats are left out. So is Shies from Light, because nobody carries a light in the simulator. `src/run/unfinished.js` tells all of this for a fight.
  - From Below goes under creatures, but not through walls, rock, ice or water (`waysUnder`). It is part of the action, so it takes nothing from the movement of the turn.
  - Only deep water soaks a creature, as in D231: it sets off Doused, and Never Quite There stops in it (`washes_off`).
  - `senses_moving` (The Humming, 26 December): someone is completely still who has neither moved nor acted since the start of its own last turn. A spell it keeps up gives it away, and so does being Grappled. Then nobody knows where it is, as if it had hidden.
  - `preys` and the settings `dreaming` and `humming` hold the stages of the hum, set outside the engine with `hum.dreaming`, `hum.humming` and `hum.answering`.
  - Loose Gravity works on allies too. Spell-Flowers strike the nearest enemy that it sees. Stutter takes its Reaction. Quicksilver answers melee attacks, not a Grapple.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/traits.ts`, `src/services/encounter.ts`, `src/services/monster-effects.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log.
- `schemas/`: regenerated with `npm run content`. `scripts/compile-content.ts` now writes a shape that is used in many places once. The monsters' schema had grown to 11 MB, too much for a validator, and is 113 KB.

The tests are in `test/rules/arbanis-creatures.rules.js` and `test/rules/templates.rules.js`, outside the engine.

### The creatures of Arbanis, batch 3 (P38, 2026-12-26)

What the 19 people of the third batch (D178) and the six that Allen approved on 26 December 2026 do that nothing before them did. Their stat blocks are in `content/arbanis/monsters`.

- **Traits:** `saves_from`, `sleepless`, `more_reactions`, `foresees` (dice rolled before the fight), `attuned`, `last_stand`, `fog_sight`, `save_aura`, `weak_spot`, `lucky`, `focused` and `together` (Fight as One).
- **Deeds:** `mend` (with a pool for the day), `hallow`, `drink` and `refresh`. `command` can tell only some monsters, more than one of them, or let them move only part of their Speed. One that is only `called` needs no Reaction, so it still comes when that is spent.
- **Reactions:** `ally_hit`, `guards` (also as a Shield that lasts), `passes_hit`, `ally_drops`, `wound`, `wounds`, `enters`, `bloodied` and `ally_fails`.
- **On a hit or a failed save:** `feeds`, `once_a_turn`, `spends_reaction`, `lacks`, `next_hit`, `no_spells`, and the condition flag `no_harm`.
- **Casting:** `spoken` words are no magic, `when_bloodied`, `pool` for uses that several abilities share, and `at_home`.
- **Settings:** `weak_spot` and `home`, set outside the engine with `weakSpot.known` and `archmage.home`.
- **Simplified:**
  - Fight as One counts the hits of other guards since the end of the attacking guard's own last turn.
  - Prescience is rolled at the start of the fight. Weak Spot does nothing unless it is known, and Dispel Magic at will nothing away from home.
  - Take the Wound and the like: that someone "never dies" is only told. Modify Memory does nothing in a fight.
  - What touches or reaches one creature needs a way there (`inReach`): not past Total Cover, such as a wall. That goes for Lay On Hands, Drink, Someone Else's Blood, the arc of Force the Spark, The Heart Answers, and a wickmite's Nestle and Gnaw.
  - A spell with a casting time of a Bonus Action costs one in these stat blocks too, so it stands among the Bonus Actions.
  - `sees` on a Reaction to a hit: only against an attacker whom the creature sees (Read the Blow).
  - A creature may also let go of a spell that shuts in its last enemies, the box of a Forcecage or a Resilient Sphere, as it may for Banishment (D233).
  - Fog sight treats every heavily obscured square as fog, but not magical Darkness.
  - An attack that knocks out does so to characters. A monster at 0 Hit Points is out of the fight either way.
  - Drink is only from Raiders and Leaders, who are always willing.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/traits.ts`, `src/services/encounter.ts`, `src/services/monster-effects.ts`: the rules.
- `src/messages/en.ts`: the questions and the lines in the log.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules/arbanis-people.rules.js` and `test/rules/arbanis-creatures.rules.js`, outside the engine.

### The creatures of Arbanis, batch 4 (P38, 2026-12-26)

What the great foes of the fourth batch (D178) do that nothing before them did. Their stat blocks are in `content/arbanis/monsters`.

- **Traits:** `honors` (At Their Word), `stands_guard`, `undaunted`, `feigns` (False Face), `estranged` (Radiant damage that is Necrotic away from home) and `weakening`.
- **Actions:** `costs_hp`, `rests` (never two turns in a row) and `preys` (Disadvantage for those who were marked). `legendary_resistance.hp` is what each use costs.
- **When it dies:** `dims`, what the Desert Raider Leader's death takes from those who are attuned within 60 feet. Allen added it on 27 December 2026. It has no save and needs no line to the leader.
- **Deeds:** `stabilize`, and `raise` with `follows`, for whoever acts right after its turn.
- **Reactions:** `rerolls`, for a hit or for any success on a D20 Test. With Advantage or Disadvantage only the die that counted is rolled again (SRD p. 8).
- **On a failed save:** `feeds_share`, `ends_on: source_damage`, `count` for several targets, and the condition flag `spares_source`.
- **Settings:** `marked`, `sworn`, `undeceived`, `champion` and `whisperer`, set outside the engine with `vampire.marked`, `dragon.sworn`, `falseFace.immune`, `champion.home`, and `whisperer.fewer`, `whisperer.fed` and `whisperer.face`.
- **Simplified:**
  - The Old Vampire is out of the fight at 0 Hit Points, as the sheet says.
  - Everyone refuses The Offer, and everyone makes the save against "Why Did You Come?".
  - The Dying Elder Dragon doesn't spend its last 20 Hit Points on Legendary Resistance.
  - The Undead Champion always leaves whom he drops alive.
  - "Are You Sure?" and the brass dragon's Reaction come at the first success they fit.

- `src/models/content.ts`, `src/models/encounter.ts`: the new values.
- `src/rules/casting.ts`, `src/rules/combatant.ts`, `src/rules/traits.ts`, `src/services/encounter.ts`, `src/services/monster-effects.ts`, `src/services/options.ts`: the rules.
- `src/index.ts`: `standsGuard`, for Opportunity Attacks.
- `src/messages/en.ts`: the lines in the log.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules/arbanis-great-foes.rules.js` and `test/rules/arbanis-creatures.rules.js`, outside the engine.

## Canon changes to the Weird Sisterhood (26 December 2026)

Allen's canon changed, and Allen chose to bring it in.

- **Ki, not magic.** `casts.ki` marks spells that Counterspell can't stop (Weird Words). Slow still can.
- **Weird Mastery.** `limit` in `casts.costs` names another resource that each casting takes a use of: Geas twice and Mass Suggestion once per Long Rest.

The code is in `src/services/encounter.ts`, `src/services/options.ts` and `src/models/content.ts`. The tests are in `test/rules/weird-sisterhood.rules.js`.

## Sculpt Spells by its own name (26 December 2026)

Whoever Sculpt Spells keeps safe succeeded on the save because of "Careful Spell", which is what the log then said. `castBy` now gets `sculpted` beside `careful`, and names Sculpt Spells. What happens is the same.

- `src/services/encounter.ts`: the change. The test is in `test/rules/metamagic.rules.js`, outside the engine.

## Cleave reaches only whoever is beside the first target (P28, 26 December 2026)

The options already listed only creatures within 5 feet of the first one (page 90), but the action itself didn't check it. Now it refuses anyone else.

- `src/services/encounter.ts`: the check.
- `src/messages/en.ts`: the line that says why.

The test is in `test/rules/stress-corrections.rules.js`.

It also comes after a hit that dropped the first creature, because the rule only asks for a hit. Once the first creature has left the map, nobody counts as beside it, for Cleave and for Horde Breaker.

- `src/services/encounter.ts`: `isBeside`, and Cleave before the check for a defeated target.
- `src/services/options.ts`: the same in the list of targets.

## Cleave on any turn, and after a creature that disappears (P28, 27 December 2026)

"You can make this extra attack only once per turn" (page 90) doesn't ask for one's own turn. So a hit with an Opportunity Attack or a readied attack allows it too, and everyone can use it again as soon as the next turn starts, whoever's it is.

A summoned creature that disappears when it drops isn't in the fight any more, but the hit still counts. Cleave and Horde Breaker remember the space it was in.

- `src/models/encounter.ts`: `StruckAtSchema`, and `at` in `cleave` and `horde`.
- `src/services/encounter.ts`: `struckAt` and `besideStruck`, which takes the place of `isBeside`. `startTurn` clears Cleave for everyone.
- `src/services/options.ts`: `besideHit`.

The simulator asks about it on someone else's turn in `src/handlers/cleave.js`. The tests are in `test/rules/stress-corrections.rules.js`.

## After the review of the bestiary's fourth batch (P38, 27 December 2026)

- "Are You Sure?" has to be heard: not by someone Deafened, inside a Silence or Unconscious ("unaware of your surroundings"), nor out of a Silence. Whoever has to roll is its target, so Total Cover stops it (pages 190 and 179). What has to be heard uses the same check everywhere: `hears` and `canHear` in `src/services/encounter.ts`, and `canHear` in `src/services/monster-effects.ts`. So the dying don't hear it at their Death Saving Throws, and nobody Unconscious can be given a Suggestion.
- A spell attack that hits can be taken by someone else as well (Behind Me, In My Place, Into the Wind, Someone Else's Blood): `redirect` in `src/services/encounter.ts`.
- A form of a Shape-Shift can be `mute`, as the vampire's bat is. Then it has no Legendary Action that casts Command, and in no form does it have one whose attack that form lacks (`formedMonster` in `src/rules/shapes.ts`). This holds for the SRD's Vampire too.
- A corpse behind Total Cover can't be raised.
- What a creature pays with its own Hit Points isn't taken from its Temporary Hit Points.

The tests are at the end of `test/rules/arbanis-great-foes.rules.js`.

## Spells without a voice (P28, 27 December 2026)

A condition that takes a creature's voice, such as Stolen Voice, stopped its spells, but not one that a feature casts, such as the spell of Magic Initiate. Silence missed those too. Both stop them now. Subtle Spell needs no words, so it works without a voice.

- `src/services/encounter.ts`: `isVoiceless`, which the cast and the feature both ask.
- `src/index.ts`: exports it, so that the tactics don't plan with spells that can't be cast. The list of public names in `tests/__snapshots__/api.test.ts.snap` has it too.

The tests are in `test/ai/voiceless.rules.js`.

## What the witch ability test found (27 December 2026)

- A spell uses the ability of what gives it. Each spellcasting line now lists the spells it gives (`spells`, from `spellsGiven` in `src/rules/sheet.ts`), and `spellcastingFor` in `src/rules/combatant.ts` picks the line: one that gives the spell, else one whose list has it, else any. Before, the spells of a witch's tradition and of Withering used the ability of a Magic Initiate whose list had them. `src/index.ts` exports it, so the list of public names in `tests/__snapshots__/api.test.ts.snap` has it too.
- Whether a creature is Dazed, Slowed or without a Bonus Action is read before an action is resolved, not after it (`limits` in `src/services/encounter.ts`). An action that ends Slow is still one action too many (page 163).
- A note `because` can be for one part of an action only (`scoped`, ended by `because_over`), with `becauseOf` in `src/rules/rng.ts`. Charms use it, so that the rest of an enemy's spell keeps its own name in the log. The saves and the damage of an area use it as well, so that they name the area. `teleports` can say `why`.
- An effect can be `apart`: when one of the conditions that came together is cured, the others stay as long as they would have (`leaveRest` in `src/services/encounter.ts`, `src/services/monster-effects.ts`, `src/models/content.ts`, `src/models/encounter.ts`).
- Rekindling works "even if the damage would reduce either of them to 0 hit points" (Allen, 27 December 2026): `lastEmber` in `src/services/witchcraft.ts` asks before that damage.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules/witch-test-corrections.rules.js`.

## Legendary Resistance says what the save is for (P34, 27 December 2026)

The question whether to use Legendary Resistance now carries `about`: what the save is for (empty for a spell's own save, or one a blow brings with it), the uses left, `against`, the conditions a failed save would bring, and `deals`, the damage it would do to this creature on average, after its Immunity and Resistance, when that is known. The simulator's tactics weigh that. What happens is the same.

- `src/rules/combatant.ts`: `about` in the question, `against` and `deals` in `DecisionAbout`, and `deals` as an option of `rollSavingThrow`.
- `src/rules/casting.ts`: every save against a spell, a zone or a monster's ability gives `deals`.
- `src/services/encounter.ts` and `src/services/subclasses.ts`: a new save against a condition, and a feature's save that only keeps off a condition, give `deals` as 0.
- `src/models/encounter.ts`: `against` and `deals` in `PendingSchema`.

The tests are in `test/ai/monster-tactics.rules.js`.

## What the review of the witch corrections found (27 December 2026)

- `seesPlace` in `src/services/encounter.ts` says whether a creature sees a space, to teleport into it say. Blinded, it sees only what its Blindsight reaches (page 177). Every teleport asks it now, and Passwall. Straw Double let a Blinded witch teleport, and a Blinded creature with Blindsight couldn't teleport at all. A familiar that is called back still appears without being able to see. `src/index.ts` exports it, so the list of public names in `tests/__snapshots__/api.test.ts.snap` has it too.
- Rekindling at 0 Hit Points is asked about once it is known what gets through (`lastEmber`): after wards, Resistance and what ignores it. Before, it went by the damage before Arcane Ward, Bastion of Law and a Shield Guardian, and missed Overcome Defenses (page 88). `toTake`, which Corn Dolly and Straw Double go by, knows Overcome Defenses now (`overcoming`).
- `spellsGiven` in `src/rules/sheet.ts` also has the spells that a resource casts for different costs (Weird Words), and gives those of a lineage to the species.

The tests are in `test/rules/p100-corrections.rules.js`.

## A second charm on the same attack (27 December 2026)

A Hagstone, like every reaction to a roll, is paid for once the action is over. Until then a witch could be offered another charm with the charge or the use of Marked Fate that the Hagstone had already used up, and saying yes stopped the fight.

- `holders` in `src/services/witchcraft.ts` takes off what is still to be paid (`unpaid`, from `reacted` in `src/services/encounter.ts`, up to `paidFor`).
- `hasReaction` in `src/services/encounter.ts` no longer counts an answer that took no Reaction. So after a Hagstone with Marked Fate she can still use a charm with her Reaction.

The test is in `test/rules/witch-charms.rules.js`.

## Dispel Magic can't end Weird Words (28 December 2026)

Allen's ruling: Weird Words are ki, not magic, so Dispel Magic can't end what lasts of them. This holds for the monk's (`casts.ki`) and for those of the two Weird Sisters (`casts.spoken`).

- `ki` on an effect or a mark says that Weird Words made it. `castBy` in `src/services/encounter.ts` sets it, and `dispel` passes over it. The `level` stays, so everything else that asks for it is as before.
- `src/models/encounter.ts`: `ki` in both schemas. `schemas/` is regenerated.

The tests are in `test/rules/weird-sisterhood.rules.js` and `test/rules/arbanis-people.rules.js`, outside the engine.

## The half-lamp's Bite (28 December 2026)

The half-lamp, a dhampir, is a species of Allen's Chapter 5 (`content/arbanis/species/half-lamp.json`, outside the engine). Four rules of its own are in the engine:

- `half_lamp_bite`: `biteLine` in `src/rules/sheet.ts` adds the attack "Bite", an Unarmed Strike with 1d4 plus the better of Strength and Dexterity. It has `unarmed`, and `isUnarmed` is what everything about Unarmed Strikes asks now, instead of the name: Flurry of Blows, Stunning Strike, Empowered Strikes, Elemental Attunement, Hand of Harm, Radiant Strikes and Crusader's Mantle. A spell that changes the strike's own damage (Alter Self) doesn't change the Bite.
- `borrowed_life`: `borrowed` in `src/services/subclasses.ts` asks once a hit is known, and adds the Necrotic damage to the attack. `drains` on that part of the damage (`src/rules/damage.ts`) gives its dealer as many Hit Points as got through, once the damage is taken.
- `never_suffocates` (Half-Dead): `neverSuffocates` in `src/services/monster-effects.ts`. What would suffocate it (Engulf, Whelm, Smother) still holds and hurts it.
- `tracker_of_the_dead`: the Search action in `src/services/encounter.ts` has Advantage when an Undead is hiding. Others who hide at the same time are found by the first d20 alone, as they would be without it. Passive Perception is as before, because it only finds hidden objects.
- `src/index.ts` exports `isUnarmed`, `BORROWED` and `borrowedDice`, so the list of public names in `tests/__snapshots__/api.test.ts.snap` has them too.
- `schemas/`: regenerated with `npm run content`.

The tests are in `test/rules/half-lamp.rules.js` and `test/ai/half-lamp.rules.js`.

## Five creatures as Chapter 10 has them now (28 December 2026)

- **Easily Tempted (`tempted`).** `tempt` in `src/services/encounter.ts` comes at the start of the turn of a creature that is in a magic item (Nestle). With an item of a higher rarity (`RARITIES`) within 5 feet that works, on anyone, it saves or comes out. `shunned` keeps it out of every item while a Cat is that close: the stat block, a familiar's, or a character in that form.
- **Gray Wound (`wounds` on an effect).** It has a save of its own, beside any other of the same hit. A failure sets `open_wound` in the character's state (`set_open_wound`), and Short and Long Rests then give no Hit Points back. Only characters get it, because only they rest, and only one at a time.
- **`counts_as`** on a stat block is what it counts as when a fight is judged. It changes no rule.
- The Reaction `element` (Absorb Elements) is gone, because no creature has it any more.
- `src/rules/rng.ts`: the change `wound`, for the log. `schemas/` is regenerated.

The tests are in `test/rules/arbanis-creatures.rules.js` and `test/run/dm-character.rules.js`, outside the engine.

## Creatures on another plane, and three smaller mistakes (29 December 2026)

Antigravity found these in its review of pull requests 105 to 112.

- **`rangeApart` in `src/services/encounter.ts`** is the distance for everything that has a range. It is infinite when one of the two is on another plane (`isAway`: Banishment, Maze, Blink), where `feetApart(...) ?? 0` made it 0 feet. Without a map it is 0, as before. Reactions, auras, deeds, Dimension Door, Shield Guardians, Warding Bond and the familiar's touch use it. `highest-spells.ts`, `subclasses.ts` and `witchcraft.ts` have it as a tool, and `options.ts` no longer lists who is away as a target.
- **Dispel Magic** doesn't reach the item of somebody on another plane, for the wickmite in it.
- **Easily Tempted** comes after Gnaw has ended at the start of the turn. The item that the wickmite is in counts with its own rarity, also while it is gnawed.
- **Dispel Magic and `ki`:** `endSpell` leaves what Weird Words made (`sparesKi`) when it ends the same spell from a slot.

The tests are in `test/rules/other-plane.rules.js`, `test/rules/arbanis-creatures.rules.js` and `test/rules/weird-sisterhood.rules.js`, outside the engine.

## The Spellwise, a Fighter subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-spellwise.ts`** (new) has all of it. `subclasses.ts` calls it at the same moments as its own subclasses, and `src/models/content.ts` has its rule names and `study_opponent`.
- **`src/services/arcane.ts`** (new): `isArcane`, whether a spell is arcane by where it comes from.
- **New marks** in `src/models/encounter.ts`: `studied`, which lasts until it is replaced or its owner is Unconscious (`lifetimes.ts`), and `anticipated`, +2 AC against one creature. `allies` on `advantage_against` keeps Expose to the allies of who made it, and there are two of them, one for each attack roll.
- **When it rolls Initiative** (`roll_initiative`), it can study somebody for free: `studiesAtOnce`, once everyone has rolled.
- **`spellStopped`** in `src/services/encounter.ts` is told the level, the action and the targets of the spell, and asks the Spellwise first: `reactTo`. A cast spell looks at its targets again after that, because Forewarning can have moved somebody out of its area or its range. What the caster paid stays paid.
- **`about.aims`** (`src/rules/combatant.ts`) says whom a spell is about to affect, for whoever has to answer.
- **Unhindered Strikes.** `spellsAc` is the part of the AC that spells add. The Spellwise's weapon attacks against somebody it has studied leave it out, and a Shield in response is cast in vain. `ignores_resistance` is set for the weapon's own damage.
- **Guard** (`callsOut`) is asked before the roll of a weapon attack and, with `guardFor` in `src/rules/casting.ts`, of a spell attack. **Brace** (`braces`) is asked before the saves of a stat block's save action and of a feature.
- **`concentration_dc`** on a modifier adds to the DC of saves to maintain Concentration (Disrupt).
- **Counterspell** tells the spell and its level to somebody with Arcane Education.
- **`outrun`** on an attack (`src/rules/combatant.ts`): its target was struck down while it answered with a spell, so there is nothing left to hit.
- `src/messages/en.ts`: `refusal.studied`. `schemas/`: regenerated.

The tests are in `test/rules/spellwise.rules.js` and `test/ai/spellwise.rules.js`, outside the engine.

## The Inquisitor, a Wizard subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-inquisitor.ts`** (new) has all of it. `subclasses.ts` passes it on, and `src/models/content.ts` has its rule names. It uses `isArcane` of the Spellwise.
- **`caught`** is called wherever a creature has failed a save against a spell: as it is cast, in its area, at the end of a turn, and against Counterspell. It offers Arcane Restraint and Arcane Interference.
- **`dealing`** in `src/services/encounter.ts` is the spell whose damage is being dealt, and only for that damage itself (`dealtBy`). `applyTo` asks about Nonlethal Spellcasting when it brings somebody to 0 Hit Points.
- **`captured`** on a combatant: `defeated`, but alive. Such a monster has no Death Burst, can't be raised or revived, and its curses don't burst. An event gives its status as `captured`.
- **New marks** in `src/models/encounter.ts`: `unstable` and `weakened`. `spells` on the second is what its bearer has cast since, because only those spells are easier to save against (`eases`). Broken Focus is a `modifier` for one attack roll.
- **Inescapable Binding** (`bound`): `cantTeleport`, `leavesCage` and `sendAway` ask it, so Banishment does nothing to whoever is held.
- **Counterspell** can give its slot back once per Long Rest (`keepsSlot`).
- `src/messages/en.ts`: `monster.captured`, `subclass.bound` and `subclass.signature`. `schemas/`: regenerated.

The tests are in `test/rules/inquisitor.rules.js` and `test/ai/inquisitor.rules.js`, outside the engine.

## The Warrior of the Blood Hawk, a Monk subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-blood-hawk.ts`** (new) has most of it. `subclasses.ts` passes it on as `hawk`, and `src/models/content.ts` has its rule names.
- **Hold the Nest** (`nested` in `src/services/encounter.ts`) goes with `steadiedAgainst`, as the stat blocks' version does.
- **Into the Wind** (`hawkFlies`) is asked where the stat blocks' version is (`takesHitFor`), for weapon attacks and spell attacks. `as_it_is` in `src/rules/combatant.ts` and `src/rules/casting.ts` keeps the hit as it was rolled, with its Critical Hit or without one. `softens` takes the reduction off the damage that hurts the monk the most.
- **`placeBeside`** can be told which places are allowed, so that a Frightened monk doesn't go closer to what it fears (`fearedBy`).
- **Answer in Kind**: `wronged` is now kept for these monks too. The question comes before the roll of a weapon attack or a spell attack. The mark `answers` is the Advantage after Into the Wind.
- **Stoop**: `stoop` on a combatant remembers its run this turn, apart from `run`, which any other action ends. The strike is one of `granted_attacks`.
- **Master of the Nest**: `nest_spent`, `nest_holds` and `reacted_before` on a combatant keep the extra Reaction apart from the usual one. The extra one is spent first.
- `schemas/`: regenerated.

The tests are in `test/rules/blood-hawk.rules.js` and `test/ai/blood-hawk.rules.js`, outside the engine.

## The Path of the Inked Debt, a Barbarian subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-inked-debt.ts`** (new) has most of it. `subclasses.ts` passes it on as `ink`, and `src/models/content.ts` has its rule names.
- **The marks** are `inked` in a character's state (`src/models/state.ts`), set by the play action `set_inked`. `src/services/play.ts` keeps them to the Proficiency Bonus, and clears them when the Rage ends (not with Unpaid Debts) and on a Long Rest. The note `inked` in `src/rules/rng.ts` is for the log.
- **What gives a mark**: `hit` is told of every attack roll that hits. `bySave` in `src/services/encounter.ts` goes round every place where damage comes from an effect with a saving throw, and `src/services/monster-effects.ts` has it for the monsters' own.
- **`waysOf`** in `src/services/encounter.ts` lists the places that somebody can walk to, each with its cost and its path. `getsAway` can be told the path and the reason.
- **Iron** is the mark `ironed` on a combatant. `halves` takes half off a weapon's hit or a spell attack's.
- `schemas/`: regenerated.

The tests are in `test/rules/inked-debt.rules.js` and `test/ai/inked-debt.rules.js`, outside the engine.

## The College of the Cant, a Bard subclass of Allen's own (29 December 2026)

- **`src/services/verses.ts`** (new): a planted verse is a `verse` on its carrier, and is cast as a power of an item that isn't there (`planted-verse`), with the Bard's numbers. `items.ts` adds it to what a creature carries, and a power can have a `modifier`.
- **`src/services/subclasses-cant.ts`** (new) has the rest. `subclasses.ts` passes it on as `cant`, and `src/models/content.ts` has its rule names.
- **Actions**: `plant` and `lift_lines`, both only before a fight. `cast` has `spoken_by`, for whoever says the line of an Earworm.
- **`cast` in `src/services/encounter.ts`**: a verse is a spell cast with a slot for its carrier's turn, or for the Bard's when the Bard sets off an Earworm. Rage, silence and Counterspell stop it. `released` on a combatant keeps the Bard's numbers for as long as the spell lasts. Shield, Counterspell and Feather Fall can come from a verse (`verseSpell`), and Dispel Magic can end one.
- **Strong Delivery** is `delivery` in `src/rules/casting.ts`: it goes on the first damage or healing roll, for everyone who shares it.
- **Lifted Lines** is asked in `spellStopped`, after Counterspell's place. It uses `isArcane` of the Spellwise.
- New: the mark `listens`, and `verse`, `released` and `lifted` on a combatant. `schemas/`: regenerated.

The tests are in `test/rules/college-of-the-cant.rules.js` and `test/ai/college-of-the-cant.rules.js`, outside the engine.

## The Oath of the Fallen Spire, a Paladin subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-fallen-spire.ts`** (new) has most of it. `subclasses.ts` passes it on as `spire`, and `src/models/content.ts` has its rule names. `src/index.ts` exports `thresholdsAhead`, `feetToLine`, `gridLines` and `ringLines` for the simulator's movement.
- **A Threshold** is a zone with `threshold` (its lines, its DC, who has passed and who is held) and no squares. It ends with its paladin's Incapacitated condition (`settle`).
- **The action `face`** makes the save and asks for The Guard's Blow before a step that would cross. The engine's own moves (the move loop, Evade, Into the Wind, sweeps) ask the same way.
- **Moving the Line** is the feature action `move_the_line`: it changes the `lines` of the same zone, and `line_moved` on a combatant keeps it to once a turn. `src/services/events.ts` reports it as `zone_moved`.
- **Seal the Passage** goes with `leavesCage`, for teleports by the creature or its own side. It counts from inside the ring and less than 10 feet up, when any part of the creature would end up outside or above that.
- **`repeatSaves`** stops for a creature that is out of the fight, so that Envenom Weapons doesn't hurt one that Spirit Guardians has just finished.
- **Stand Between**: `Intercept` in `src/rules/casting.ts` is asked after a failed save, in spells with one target, save actions and class features. It is asked once all of the targets have saved, because a paladin who is one of them saves first.
- **Last of the Guard**: `guard_spent` on a combatant keeps the additional Reaction apart from the usual one. The additional one is spent first.
- `schemas/` and the list of exports in `tests/__snapshots__/api.test.ts.snap`: regenerated.

The tests are in `test/rules/fallen-spire.rules.js` and `test/ai/fallen-spire.rules.js`, outside the engine.

## The Stillhand, a Rogue subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-stillhand.ts`** (new) has most of it. `subclasses.ts` passes it on as `stillhand`, and `src/models/content.ts` has its rule names.
- **Signals.** Whoever is signalled is asked what it does: `go:x,y`, `attack:<name>`, `cast:<cantrip>` or `hide`. A move goes through `getsAway`, which Evade uses too and which is now told the reason, so nobody gets an Opportunity Attack.
- **Hiding.** The Hide action is now made of `seesHiding` (who keeps it from hiding), `stealthOf` (the check) and `hides`. A shared check has Disadvantage and no Reliable Talent (`unreliable` in `rollAbilityCheck`) if anyone in it would have Disadvantage (`stealthHindered`).
- **Point and Muffle** are Cunning Strikes. Point comes after the others. Its attack never has Sneak Attack (D273). With Muffle, a hidden attacker is revealed only once the damage is dealt, and not when the target drops.
- **The Closed Hand** comes after an attack that dealt Sneak Attack damage. `cantripsAt` lists the cantrips that harm that one creature, and `castsCantrip` casts one: a Counterspell, an Interrupting Strike and Sanctuary can still stop it. The attack of another Rogue has its Sneak Attack when it could use it anyway (`sneak` in `strikes`, `canSneak`).
- **First Sign** comes right after Initiative is rolled, as Study Opponent does.
- **Read the Ground**: the marks `grounded` (it is feeling the ground) and `felt` (who has walked there). `feelsThroughGround` is exported. With Felt Through the Floor, `sightModes` and `seenThrough` leave out what not seeing each other does to attack rolls.
- `src/messages/en.ts`: `refusal.no_silent_strikes`, `refusal.not_on_ground`, `refusal.reads_ground`, `reason.shares_check`, and Muffle in `cunning.save`. `schemas/`: regenerated.

The tests are in `test/rules/stillhand.rules.js` and `test/ai/stillhand.rules.js`, outside the engine.

## The Lampbearer, a Ranger subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-lampbearer.ts`** (new) has most of it. `subclasses.ts` passes it on as `lamp`, and `src/models/content.ts` has its rule names and the feature `kindle_lamp`.
- **The lamps** are `lamps` in an encounter (`src/models/encounter.ts`), with the second flame as one of its own. A Lampbearer without one there carries an open lamp: `lampsOf` in `src/services/encounter.ts` adds it. `lampSpace` and `lampSquares` say where a lamp is and what its light reaches.
- **The action `lamp`** sets a lamp down, picks it up, shutters, opens or smothers it. `along` kindles it with Hunter's Mark: after the spell, after Favored Enemy's free casting, and after `move_mark`.
- **The light that clings** is the marks `revealed` and `no_opportunity_attacks`, with the lamp's owner in `word`.
- **The Lamp Goes Dark** is the last of `rescues`. `outright` in `src/services/encounter.ts` keeps the Hit Points of someone who is killed by an effect and not by damage, and `src/services/monster-effects.ts` uses it too. `flares` blinds enemies once the creature has its Hit Points.
- **`spend_hit_die`** in `src/services/play.ts` has `rolled`, for a die that is rolled and heals elsewhere.
- The note `lamp` in `src/rules/rng.ts` is for the log.
- `schemas/`: regenerated.

The tests are in `test/rules/lampbearer.rules.js` and `test/ai/lampbearer.rules.js`, outside the engine.

## The Ledger-Keeper Patron, a Warlock subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-ledger.ts`** (new) has most of it. `subclasses.ts` passes it on as `ledger`, and `src/models/content.ts` has its rule names.
- **`debt`** in a character's state is what is owed between fights: a `loan` with its die, or the `balance` of an account. `ledger` on a combatant is what only matters in one fight: the turn of the last loan, whether the Keeper has collected, and the open account.
- **A Blow** (`lends`) is asked after an attack roll has missed, in `src/rules/combatant.ts` and `src/rules/casting.ts`. **A Word** (`lendsWord`) is asked after an ability check has failed.
- **A Reprieve** is one of the `rescues`, with the Wishbone. That hook now answers with the name of what turned the save, and is told what the save is against (`how`).
- **A Spell**: `loan` on the `cast` action, on a readied spell and on a Counterspell. The spell is cast as with a Pact Magic slot, and `lent` in `src/services/encounter.ts` keeps that slot from being spent. `src/services/options.ts` offers it when no slot is left.
- **Closing an account** loses Hit Points without damage, so there is no save for Concentration and no failed Death Saving Throw, and Temporary Hit Points take none of it. It can bring somebody to 0 Hit Points.
- **`end_combat`** is a new action: it closes accounts and calls in loans.
- `src/messages/en.ts`: `subclass.ledger`, and `refusal.no_loan`, `nothing_owed`, `cant_pay`, `borrowed_now`, `no_account` and `no_open_account`. `schemas/`: regenerated.

The tests are in `test/rules/ledger-keeper.rules.js` and `test/ai/ledger-keeper.rules.js`, outside the engine.

## The Wild Night Domain, a Cleric subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-wild-night.ts`** (new) has the subclass: the mask, what backfires, the first move, the new d20 and the snow. `subclasses.ts` passes it on as `night`, and `src/models/content.ts` has its rule names.
- **An attack that misses can say what it would have dealt** (`missed` in `src/rules/combatant.ts` and `src/rules/casting.ts`). The damage is only rolled when something asks for it, so no other fight rolls different dice. A hit on a duplicate isn't a miss.
- **A new roll of one d20** (`alone` in `rollDoubted`), whatever Advantage or Disadvantage the first roll had.
- **A failed save rolled again** (`retries` in `rollSavingThrow`, `reroll` in its result). It goes by what the save is against, so the saves against Counterspell, Compulsion and what keeps creatures out of a zone now say that they are against a spell. The witches' charms see that too.
- **Two marks**, `snowing` and `backfired`. `snowing` is in the list in `src/services/lifetimes.ts` of marks that don't end with Concentration.
- **`features_used` has `attack-rolled`** once a creature has made an attack roll on its own turn.

The tests are in `test/rules/wild-night.rules.js` and `test/ai/wild-night.rules.js`, outside the engine.

## Allen's six spells of 29 December 2026

Compound Interest, Pins and Needles, Witch's Vigil, Catchy Tune, Stillsong and Roots Reclaiming. Their numbers are in `content/arbanis/spells/` at the top of the project.

- **`src/services/arbanis-spells.ts`** (new) has what they do that no other spell does. `arbanisSpells` gets the encounter's own tools, like `highestSpells`. `src/models/content.ts` has their names in `UNIQUE_SPELLS`.
- **Three new marks**, `debt`, `vigil` and `tune`, say on whom such a spell is, and `stage` how far it has come. The doll of Pins and Needles is the `kept` mark that spells with `again` have already.
- **`feature_choice`** also asks the caster where a debt ("Next of Kin") or a tune ("Catchy Tune") goes next. The enemies come first in the list.
- **`stilled`** on a modifier is Stillsong: neither hearing nor Tremorsense notices its target, and `sure_saves` on a combatant makes its saves against what has to be heard succeed. `isHeard` lists the spells that count, and `isHeardAbility` reads the text of a stat block's ability.
- **Whoever hums** can't hide. The Hide action is refused.
- **Roots Reclaiming** has `passage` on its `cast` action, like Passwall, and `door` for the squares beside a door. A door's size and state are for the caller's map. In a wall, `ruinsOf` in `src/services/encounter.ts` finds the rows of the Cube. The pieces are lasting zones of Difficult Terrain.
- **`hushedAt`** (`MonsterTools`, in `src/services/monster-effects.ts` and `src/services/encounter.ts`) says whether a Silence, or something Hollow, covers a place. The last notes of a Catchy Tune don't leave one.
- **`tells`** is a new note for the log, with the line `spell.tells`. `src/messages/en.ts` also has `why.hums`, `refusal.hums` and `refusal.needs_level`. `schemas/`: regenerated.

The tests are in `test/rules/allens-spells.rules.js` and `test/ai/allens-spells.rules.js`, outside the engine.

## Allen's four magic weapons (29 December 2026)

The Gate-Biter, the Ploughwife's Share, the Warden's Knotted Spear and the Answering Star are in `content/arbanis/magic-items`. What the engine needed for them can be used by other items too.

- **An item** (`MagicItemSchema`) can have `breaks_objects` (double damage to a wall that can be broken), `breaks_focus` (Disadvantage on the save for Concentration from that attack's damage), `rings` (no hiding after a hit, except in magical silence), `steadies` (Advantage on some saves for its holder and allies near it, lent like the other auras) and `knots`. A changed weapon can have `returns`: it is back in hand after a throw.
- **A hit** (`ItemHitSchema`) can have `sunders` (`sunder` in `src/services/encounter.ts`), `flying`, `once_per_turn` and `knotted`.
- **A power** can have the economy `attack`: it takes the place of one attack of the Attack action.
- **Modifiers**: `sundered` comes off the AC after everything else, `no_fly` takes away flight and hovering, and `rings` is for hiding.
- **A zone** can have `halts`: only whoever moves into it by itself saves, and a failure stops it there. A Line with `stays` keeps its squares.
- **Knots** are kept on the item in a character's state (`knots`, the play action `set_knots`). `knotted` on a combatant says that it has given one.
- **`against: ["confused"]`** goes with the saves of the Confusion spell, which gives no condition.
- `src/messages/en.ts`: `item.sunders`, `item.knot`, `refusal.rings` and `refusal.no_knots`. `schemas/`: regenerated.

The tests are in `test/rules/arbanis-weapons.rules.js` and `test/ai/arbanis-weapons.rules.js`, outside the engine.

## The Circle of the First Song, a Druid subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-first-song.ts`** (new) has most of it. `subclasses.ts` passes it on as `song`, and `src/models/content.ts` has its rule names and the features `first_song` and `sing_on`.
- **The Grove** is a zone with `grove` (`src/models/encounter.ts`): how many verses it has grown by, those of this turn and the last, the last one that the land could repeat, and whether the thicket stands. `hinders_foes` makes it Difficult Terrain for enemies. `src/services/events.ts` says `zone_moved` when it grows too.
- **The action `feature`** has `verse`. `area.point` is where the Grove starts or moves to, `target` whom the verse is for (for The Wild Comes In, whom it heals), `targets` whom The Wild Comes In harms, and `to` where a bough goes.
- **The thicket**: `thicketOf` in `src/services/encounter.ts` stops sight, `sightModes` leaves out the Advantage it would give, and `hedges` in a `Terrain` with `hedgeCost` in `src/rules/grid.ts` has the 10 extra feet, for walking, flying, jumping and levitating.
- **`trees`** in a `CallerGrid`: where living trees stand.
- `carry` moves somebody without teleporting. The notes `song` and `joins` in `src/rules/rng.ts` are for the log.
- `src/messages/en.ts`: `refusal.no_grove`, `refusal.no_song`, `refusal.no_verse` and `why.last_verse`. `schemas/`: regenerated.

The tests are in `test/rules/first-song.rules.js` and `test/ai/first-song.rules.js`, outside the engine.

## The Mirage Walker, a Ranger subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-mirage.ts`** (new) has most of it. `subclasses.ts` passes it on as `mirage`, and `src/models/content.ts` has its rule names and the features `leave_image` and `image_step`.
- **An image** is a zone with `after` (`src/models/encounter.ts`): one space, in nobody's way, with the `image` that a Study action works against. `strikesImage` in `src/services/encounter.ts` is the attack roll against AC 10, with the action `batter`, whose `section` is now optional. A combatant's `mirage` has who has seen the trick, and which lasting effects have reached the ranger.
- **`knowsImage`** (new, exported) says whether a creature can tell an image from the ranger.
- **`from_image`** on the action `attack` is A Blow from Elsewhere: `attackOn` takes reach, range, cover and the way to the target from the image's space, and sight from the ranger's own.
- **No Harm Done** is `escapes` in `src/services/encounter.ts` and `spared` in `src/services/monster-effects.ts`. Each place where a failed save does something asks it once.
- `teleport` takes the name of what did it, for the log. The note `image` in `src/rules/rng.ts` is for a trick that fails.
- `schemas/`: regenerated.

The tests are in `test/rules/mirage-walker.rules.js` and `test/ai/mirage-walker.rules.js`, outside the engine.

## The Wyrmguard, a Fighter subclass of Allen's own (29 December 2026)

- **`src/services/subclasses-wyrmguard.ts`** (new) has all of it. `subclasses.ts` calls it at the same moments as its own subclasses, and `src/models/content.ts` has its rule names and `throw_hook`, `haul`, `haul_down` and `let_go`.
- **The hook** asks `spared` when its save fails (No Harm Done), after the read. It is an effect with the condition `hooked` (in the Arbanis content) and a `range`, the length of the chain. `moverOf` refuses a step that takes the creature, its rider or its steed farther away than that, and the sweep after each action ends the effect when the two are farther apart. It repeats its save at the end of its turns and with the action `recover`. `or` on `repeat_save` is a second ability, of which the creature uses the better one.
- **New marks** in `src/models/encounter.ts`: `read`, which every throw of the hook sets, hit or miss, and which lasts until another creature is read (`lifetimes.ts`) and keeps the form that was read, and `gap`, more damage for the next hit. `shared` on it says who has had that already (level 18).
- **Haul.** `displace` can pull something down as well as closer (`slopes`), and `dragDown` pulls it straight down without damage. Whoever flies below stops it, and whoever stands below doesn't (`openBelow`). `ceiling` on a modifier is how high a creature can fly, and with 0 its Fly Speed is 0.
- **Hold the Line.** A `Blow` is one attack or effect while its damage is dealt. `during` sets it, `blowOn` works out what everyone is about to take, and `applyFrom` asks `subclasses.holds` before Resistance counts. Attacks, spells, zones, bursts, stat blocks' save actions and features with a save set one. Falling doesn't.
  Damage auras and a spell's follow-up burst (Ice Knife) set one as well. `together` (a tool of `monster-effects.ts`) does so for loops whose damage isn't all known at first: Storm of Vengeance, Prismatic Spray, Teleport's mishap, a broken staff, Searing Vengeance, Dreadful Step, Warping Implosion, wild magic and Curse Burst.
- **`about.hurts`** (`src/rules/combatant.ts`) says whom it is about to hurt and how much, for whoever has to answer.
- `src/messages/en.ts`: `refusal.nobody_hooked`, `refusal.not_in_the_air`, `refusal.chain_too_short`, `refusal.ceiling` and `move.dragged_down`. `schemas/`: regenerated.

The tests are in `test/rules/wyrmguard.rules.js` and `test/ai/wyrmguard.rules.js`, outside the engine.

## Corrections after the review of the Spellwise, the Inquisitor, the Blood Hawk, the Inked Debt and the College of the Cant (29 December 2026)

- **`src/rules/languages.ts`** (new): which languages somebody can speak, and whether two creatures share one. Planting a verse needs it. `sharesLanguage` is exported for the tactics.
- **Verses**: a planted verse can't be cast as a Bonus Action with Fast Hands. An Earworm's area is centred on its carrier by its size. A slot that is committed to a verse can't be regained before the verse is gone.
- **Speaking**: nobody releases a verse in a shape that can't speak (`isMute`) or, in Wild Shape before Beast Spells, can't cast spells (`isWild`).
- **Strong Delivery**: `delivery` in `src/rules/casting.ts` is now a function. With an attack roll, the die is rolled and spent only once a hit deals damage.
- **Answer in Kind** counts what was done before only on the monk's own turn.
- **Into the Wind**: the question has `expects`, the average damage of the hit.
- **The Reckoning** stands the barbarian up first, if its Speed isn't 0. **Service** moves the enemy with the Speed it has: flying in the air, and otherwise walking. One that hardly walks flies, or swims where there is water (`withinHalf`).
- **Forewarning**: a warning can also come from hearing an enemy that isn't hidden.
- **Exploit** asks for its damage type.
- **Arcane Interference**: its question has `aims` (who doesn't attack with Disadvantage already) and `spell`.
- **`unless_known`** in `src/models/content.ts` and `src/rules/build-resolution.ts`: a choice is fixed to one spell unless the character already has it. Arcane Forensics uses it for Detect Magic.
- `schemas/` and `src/content/data/srd-5.2.1.json`: regenerated.

The tests are in `test/rules/sixth-corrections.rules.js` and `test/ai/sixth-corrections.rules.js`, outside the engine.

## Fixes from the second review of Allen's subclasses (29 December 2026)

- **The range of a magic weapon** that has one of its own, such as the Warden's Knotted Spear, comes before the range in a stat block (`src/services/items.ts`).
- **`in_hand`** in the encounter's context (`src/services/encounter.ts`) says whether a creature has an item in hand, or can still draw it. `steadies` only works while it does. Without `in_hand` the item counts as held.
- **A power whose zone `halts`** needs its user on the ground: `refusal.not_on_ground` in `src/messages/en.ts`. `src/services/options.ts` doesn't offer it in the air.
- **The Ledger-Keeper's credit limit** is half the Hit Point maximum (`src/services/subclasses-ledger.ts`).

The tests are in `test/rules/second-review-weapons.rules.js` and `test/rules/ledger-keeper.rules.js`, outside the engine.

## Corrections after the review of the screens (29 December 2026)

- **Iron before what the target takes off**: `src/services/encounter.ts` halves a hit for the Inked Debt before Into the Wind and Parry, with weapons and with spell attacks.
- **`forced`** in `getsAway` and `walksTo`: a creature that Service moves makes no saving throw against a Threshold.
- **Heroic Inspiration and a Bardic Inspiration die** (`src/rules/casting.ts`) are used on one attack roll of a spell that makes several, and are then gone for the others.
- **`bound_once`**, a new kind of mark (`src/models/encounter.ts`, `src/services/lifetimes.ts`): the Inquisitor uses Arcane Restraint only once on a creature for each casting of a spell. `begins` in `src/services/subclasses-inquisitor.ts` gets the targets, because a new casting starts afresh.
- **`SPARE_SKILLS`** (`src/rules/build-resolution.ts`): a skill choice with a list of its own offers any other skill once the character has too many of the listed ones. `option.first` in `src/messages/en.ts`.
- **`unless_known`** works for a language too: Thieves' Cant and stillhand.
- **Expertise in the only skill that a feature names** isn't asked for any more. It is `fixed`.
- **`src/content/catalog.ts`** reports a skill or a language in a choice that doesn't exist.
- `schemas/`: regenerated.

The tests are in `test/rules/screens-corrections.rules.js`, `test/rules/screens-choices.rules.js` and `test/rules/inquisitor.rules.js`, outside the engine.

## What the log and the replay need to say more clearly (30 December 2026)

Nothing here changes a rule or a die roll. The review of the screens found log lines that didn't say what they were about.

- **`uses`** (`src/rules/rng.ts`) is a new note: a feature that somebody uses, and on whom. `says` in `src/services/subclasses.ts` gives one each time.
- **`from`** on a `DamagePart` (`src/rules/damage.ts`) is the feature, spell or effect that a part of the damage comes from. Riders, automatic damage such as Rage Damage, marks such as Hunter's Mark, and the subclasses' extra dice have it.
- **`parts`** on a `bonus_die` note says what its total is made of (Into the Wind).
- **`ignored_ac`** on an attack's result (`src/rules/combatant.ts`) is the AC from spells that Unhindered Strikes goes past.
- **`inked`** is also given when marks are spent, with an `amount` below 0. Iron says what it halves, and Master of the Nest says when its extra Reaction is used.
- **`lamp`** has `from` when the lamp was thrown.
- **`encounterEvents`** (`src/services/events.ts`) tells a creature's second turn in a round also when those between are out of the fight (Thief's Reflexes). It gave no `turn` event before.
- The Spellwise's question for its Reaction names both of its uses.

The tests are in `test/log/screens-review.rules.js`, outside the engine, and `tests/effects.test.ts`.

## Witchfire (30 December 2026)

- **`first`** in a spell's `upcast` (`src/models/content.ts`) is what the first slot level above the spell's own adds besides the usual, and only once: more damage dice, and feet to the area. Witchfire goes from 3d6 in 10 feet to 6d6 in 20 feet with it.
- **`upcastFeet` and `withUpcastDamage`** in `src/rules/casting.ts` are used wherever a higher slot's area or its type of damage is worked out.
- `schemas/`: regenerated.

The tests are in `test/rules/witchfire.rules.js` and `test/ai/witchfire.rules.js`, outside the engine.

## Choosing the verses of the College of the Cant on the fight screen (30 December 2026)

- **`src/index.ts`** also exports `ARCANE` and `verseTime`, so that the screen offers only spells that can be lifted and planted. No rule has changed.

## Three mistakes found by the party comparisons (30 December 2026)

All in `src/services/encounter.ts`. Each stopped a fight with an error.

- **Relentless Rage** has no limit in the SRD. Its count goes to 10, only for the DC, and a full one no longer refuses the eleventh use.
- **Whoever falls to a Reaction while a spell is cast at them**, such as an Interrupting Strike at their Counterspell, is no target any more. The spell goes on for the others, and its slot is spent.
- **A trial** (`checkAction`) keeps to its target in spite of Sanctuary. A failed save in the trial ended it before Total Cover was looked at.

The tests are in `test/rules/party-tests-corrections.rules.js`, outside the engine.

## A witch's familiar below level 5 (31 December 2026)

- **`below_level`** on a feature's action (`src/models/content.ts`): the character sheet has the action only below that level of its class. A witch's Command the Familiar ends at level 5 with it, and uses the same `command_beast` as a Beast Master's companion.
- `schemas/`: regenerated.

The tests are in `test/rules/witch-familiars.rules.js`, outside the engine.

## Witch 2.0 (1 January 2027)

Allen's draft of 31 December 2026, beside the witch of Version 4, who plays as before. Everything is under the rule `witch_2` of her class.

- **Rules `witch_2` and `good_measure`**, **`slot_from`** in a feature's `restores` (the lowest spell slot that pays for it) and **`commands`** in a feature action (the familiar or mephit that goes along) are new in `src/models`.
- **`src/services/witchcraft.ts`**: a new curse takes the place of an old one (two with Layered Hex, three from level 10), a resisted one can be tried again, Festering Hex has one die by level and hurts the first time without a save, Malign Bite adds her Proficiency Bonus, Curse Burst is one save, and a brand hurts once a round. A command is a `heeding` mark, with a `target` when it came with a curse.
- **Charms**: Puppet Thread takes 10 off the roll (`thwarts` can return a number, `src/rules/combatant.ts`), Corn Dolly answers only damage that would take someone to 0 Hit Points, Witch's Ladder is a reroll, and Rekindling heals four times her level.
- **Brews**: a save DC of 11 + her Proficiency Bonus, clouds and webs of 1 minute (the spells `*-minute`), and Good Measure.
- **Your Touch**: her familiar delivers a touch within 100 feet.
- **Invisibility**: damage from a thrown brew ends its thrower's Invisibility (SRD p. 143), for both witches and anyone else who throws one (`thrower` in `src/services/encounter.ts`).
- `schemas/`: regenerated.

Allen's four fixes after the exploit test (1 January 2027), in the draft and here:

- **Curse Points** come from the Witch table by witch level (data in the class's file), so the whole Proficiency Bonus no longer counts.
- **What counts as casting a spell** for Invisibility and Sanctuary: laying a curse (Passed Down too), a command to the familiar or mephit, and throwing an offensive brew (`casts` in `WitchTools`).
- **Brews**: none for a creature with a `summon`, and an offensive one takes the Magic action, so no Fast Hands, Haste or Action Surge (`second` in what `brewDose` returns). Version 4's brews are as they were.
- **Poppet** needs an attacker she can see within 60 feet, who is Paralyzed until the end of the current turn.

The tests are in `test/rules/witch-two.rules.js` and `test/ai/witch-two.rules.js`, outside the engine.

A test rule (1 January 2027), which no class has:

- **`curses_concentrate`**: a witch's ongoing curses need Concentration. It starts when a curse takes hold, and one covers every curse on the same creature (`keepsUp` in `src/services/witchcraft.ts`). `held_by` of an effect in `src/models/encounter.ts` names that Concentration, because the curses have labels of their own. `--without free-curses` of `src/run/balance-fair.js` gives it to both witches, and `test/rules/witch-concentration.rules.js` tests it.
