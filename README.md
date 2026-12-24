# Arbanis Combat Simulator

Runs Dungeons & Dragons fights on a grid under the 2024 rules (SRD 5.2.1). It is being built in pieces and can't run your fights yet. So far it has the project layout, the seeded dice, the rules engine it is built on, the creatures and maps for the first fights with a command that checks them, the grid (walls, doors, height, light and smoke), turns, attacks and damage with a log that explains every roll, movement with Opportunity Attacks, saves, conditions, Concentration and Reactions, and tactics that choose what every creature does.

## Install

1. Install [Node.js](https://nodejs.org) 22 or later.
2. Download or clone this repository.
3. In the repository's folder, get the rules engine ready:

```
npm run engine:install
npm run engine:build
```

## Run

In the repository's folder:

```
node bin/sim.js --help
node bin/sim.js check
node bin/sim.js coverage
npm test
npm run test:content
npm run test:rules
```

`node bin/sim.js check` checks every content file and says what is wrong in plain words. `npm test` runs the tests that don't need the rules engine, `npm run test:content` runs the ones for the content and `npm run test:rules` the ones for the rules, the log and the tactics, which do. All of them run on Windows and Linux for each pull request.

`node bin/sim.js coverage` lists every spell and class feature of the SRD with one mark: works, simplified, no combat use or missing. Add `--json` for the same as data.

## Content

- `content/srd` holds corrections to the engine's SRD data, as a list of changes in `patches.json`. The SRD creatures and spells themselves are in the engine.
- `content/srd/coverage.json` is the coverage list, one line per spell or feature. Each "works" and "simplified" names the tests that prove it, by file and exact name, so `sim coverage` fails when such a test is renamed or skipped. After building a spell or feature, write its test and change its mark. `src/run/coverage.js` explains every field.
- `content/arbanis` is Allen's material, in the engine's formats ([engine/docs/CONTENT.md](engine/docs/CONTENT.md)), written as JSON with one file per entry: `monsters/goblin.json`, `spells/...`, `characters/...`. The file has the same name as the `id` inside it.
- `content/arbanis/characters` has Karzith, Thalion, Halvard and Ailsa (`ailsa-kit`) as builds: the choices made at each level. The engine works out every number from those, and `test/rules/party.rules.js` and `test/rules/witch.rules.js` compare them with the character sheets. `comparison-cleric`, `comparison-druid` and `comparison-wizard` are the three who take the witch's seat for comparison, and `test/rules/comparison.rules.js` checks their numbers, features and spells.
- The witch is in `classes/witch.json` and `subclasses/seer.json`, from the build kit rules V4, up to level 3. Her familiar Crann is in `summons/crann.json`, and her brews are in `magic-items`. In a setup, `carry` gives a member its bottles, and `"familiar": { "at": "D8", "profile": "crann" }` says where Crann starts and how he fights. Both parts can be left out.
- `content/maps`, `setups` and `profiles` hold maps, saved fights and tactics profiles, in the Build Plan's formats. `src/run/formats.js` has the exact rules.
- The version in each `pack.json` is the rules version of everything in that folder. Raise it whenever a number or a wording changes.

## The rules layer

`src/rules/fight.js` is the only part that calls the rules engine. Everything else uses its five functions:

| Function | What it gives |
| --- | --- |
| `createFight(setup, content, seed)` | The starting state, with the first events of the log in `opening` |
| `legalOptions(state)` | What the creature whose decision it is can do now. Each option can be taken as it stands |
| `applyOption(state, option)` | `{ state, events }`: the new state, and what happened |
| `isOver(state)` | Whether the fight has ended, and who won |
| `observe(state, side)` | Only what that side could know |

`legalOptions(state, { tried: false })` is quicker, because it doesn't try each option on the engine first. A few of its options can then be refused.

A state is plain JSON and never changes. After reading one from a file, give it to `restoreFight(saved, content)`. `whyNot(state, option)` says why something can't be done. 

When someone may react, the fight stops and `legalOptions` gives that creature's choices, one of them to do nothing. `src/rules/moments.js` holds the moments between actions, such as a turn ending or a creature falling to 0 Hit Points. The ones inside a roll come from the engine. `src/rules/senses.js` says who can see whom and who can still react.

The settings, with the rulings they come from, are in `src/rules/settings.js`.

`src/rules/movement.js` has everything about moving. A move stops whenever another creature may react, such as with an Opportunity Attack. `legalOptions` then gives that creature's choices, each with `kind: 'reaction'`, and always one to do nothing. The move goes on after the answer. A move option goes the safest way. When it isn't safe, `provokes` names the enemies whose reach it leaves, and a cheaper but more dangerous way is an option of its own, with an `id` that ends in `:short`. `src/rules/moments.js` explains how other rules can add Reactions.

`src/rules/more-options.js` adds what the engine doesn't list as an option by itself: potions, a Healer's Kit, Goodberries, waking or freeing someone, a feature's extra attack, moving Hunter's Mark and Spiritual Weapon's later attacks. Each of these says what it does in numbers, in `does`. A spell that does nothing in a fight has `noEffect: true`.

`src/rules/familiars.js` puts a witch's familiar on the map before the fight starts.

`src/handlers` holds the few rules that data can't describe. `knotted-cord.js` is the witch's charm. `command.js` carries out the word of a Command at the start of the target's turn, and `critical-move.js` offers the Champion's move after a Critical Hit. A creature that dropped its weapons picks them up again as `src/rules/hands.js` says.

`src/log/events.js` turns what the engine says into events, and `readableLog(events)` in `src/log/readable.js` turns a fight's events into the log people read. If a die were ever rolled without a reason, the log would show it as `unexplained-dice`.

## The tactics

`decide(state, content.profiles)` in `src/ai/decide.js` chooses an option for whoever has to decide, on their turn or for a Reaction. It uses only what `observe` gives, so it never knows an enemy's true AC or Hit Points: it judges by looks and by what has happened so far. The option has `thinking`: its score, why it was chosen, and the next best two. The log keeps that as a `decision` event.

Everything is scored in one unit, the harm a creature would still do in the fight (`src/ai/score.js`). Hitting, healing, holding someone still and staying out of danger can then be compared. Nothing is tried out with dice, and only the few best places to stand are looked at closely.

A profile's rules can also cast a spell that lasts for hours, such as Mage Armor, with `"if": "before-fight"`. `createFight` casts it before Initiative and takes the slot.

A profile says how a creature likes to fight. Name one in a setup for a side or for one member. These are ready in `profiles`:

| Profile | How it fights |
| --- | --- |
| `mindless-undead` | Goes straight for the nearest, whatever the danger |
| `wolf-pack` | All go for the same one, the weakest if they can |
| `disciplined-soldiers` | Stay together, share a target and avoid danger |
| `cowardly-raiders` | Keep away, and run off the map when badly hurt or when their leader falls |
| `cunning-mastermind` | Goes for spellcasters and the most dangerous, and uses its best spells |
| `eager-raiders` | Charge the nearest and gang up |
| `careful-party`, `careful-halvard`, `careful-thalion`, `careful-karzith`, `careful-ailsa` | The party, as the tactics notes say |
| `crann` | Goes for whoever is under a witch's curse. Crann has it unless a setup says otherwise |
| `careful-comparison-cleric`, `careful-comparison-druid`, `careful-comparison-wizard` | The three comparison characters, with careful play like the witch's |

A profile can leave settings out. The words that `target` and `rules` may use are in `src/ai/profile.js`, and `sim check` names any it doesn't know. `ruthless: true` lets a creature attack someone who is already down.

`npm run tactics:speed` times 1,000 fights with the tactics on both sides.

## The engine trial

The `engine` folder is our own copy of a public rules engine. [engine/OUR-COPY.md](engine/OUR-COPY.md) says where it came from and what we changed. To run the trial:

```
npm run engine:install
npm run engine:test
npm run engine:build
npm run trial
npm run trial:speed
npm run trial:options
```

`npm run trial` checks Hagstone, the known hit and save chances, that a seed always gives the same fight, and that the engine plays on our own grid. `npm run trial:speed` plays Fight 1 1,000 times and saves the logs in `results/engine-trial`. `npm run trial:options` times lists of legal options.

## Working on it

Read [AGENTS.md](AGENTS.md) first. The plan, the progress log and the rulings are in the Google Drive folder it links to.

The engine folders (`src/core`, `src/rules`, `src/handlers`, `src/ai`, `src/log`) never read files, print, or use the clock, so the same code also runs in a browser. A test checks this.

## Credits

- Uses [srd-rules-engine](https://github.com/luigibrb/srd-rules-engine) by Luigi Barba and contributors, MIT License.
- This work includes material from the [System Reference Document 5.2.1](https://www.dndbeyond.com/srd) by Wizards of the Coast LLC, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode).
