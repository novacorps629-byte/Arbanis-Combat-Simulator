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

Not covered yet: the reactor being able to see the creature that was hit, and a second reactor rerolling the same hit after the first.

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

## Problems found in the engine, not fixed

- The number of attacks in a Multiattack is wrong for a few creatures, none of them in stage 1. It adds up alternatives (Barbed Devil, Clay Golem, Medusa), which our own reading of the text puts right, and it is missing for the Dryad, Mummy Lord, Oni and Vampire. For the Dryad and Mummy Lord that makes no difference. The Oni and Vampire make one attack instead of two until their number is corrected.
- Damage that Temporary Hit Points take completely causes no Concentration save.
- A dead character still makes the save at the end of its last turn against an effect such as Hold Person. It changes nothing.

- A thin wall gives no cover to someone right behind it: two creatures on either side of one have no cover from each other, and further back it can count as Half. Our own grid gets this right, so it only matters without a `grid`.
- A line can slip past a wall where it meets another wall or the edge of the map, so someone completely walled off can have less than Total Cover. Our own grid gets this right too.

- Leaving the reach of someone at 0 HP still produces the note that they can make an Opportunity Attack. The attack itself must be left out by whoever runs the fight.
- It also names enemies that can't see the mover, and it names them after the whole move. `src/rules/movement.js` sends a move in pieces and works out Opportunity Attacks itself, so none of this matters to our fights.
- Dragging a creature that is Grappled isn't covered: a Grapple ends when the two are more than the reach apart. Characters have no Climb or Fly Speed, though a few features give one.
- An area that lasts can't be aimed at a point in the air. It does tell whether a creature in the air is inside it.
