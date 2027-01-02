# Arbanis Combat Simulator

Runs Dungeons & Dragons fights on a grid under the 2024 rules (SRD 5.2.1). It plays saved fights and whole days hundreds of times, keeps every roll, and answers questions about what happened. It is being built in pieces.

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
node bin/sim.js run the-crowd
node bin/sim.js fight "four level 5 characters against two trolls"
node bin/sim.js check
node bin/sim.js coverage
npm test
npm run test:content
npm run test:rules
```

`node bin/sim.js check` checks every content file and says what is wrong in plain words. `npm test` runs the quick tests (the few that start `sim` need the engine built, as above), `npm run test:content` runs the ones for the content and `npm run test:rules` the ones for the rules, the log, the tactics and whole batches, which do. For each pull request all of them run on GitHub's Linux computers while the repository is public, split over eight jobs, and on Allen's Windows PC while it is private, because GitHub's minutes cost money then.

## The Windows folder

One folder that runs on a Windows PC without the internet and with nothing installed, not even Node.js. Double-clicking `Start Arbanis.cmd` in it opens a page in the browser, where a saved fight can be chosen, played and watched. To make it, after the steps under Install:

```
npm run windows:pack
```

This downloads Node.js for Windows, checks that it is the right file, and writes a zip file in `windows`, which isn't part of the repository. Extract all of it before starting it. `Read me.txt` in the folder says the rest.

`npm start` opens the same page from the repository, on any computer. `src/run/serve.js` is the small server behind it, which only this computer can reach, and `web/start.html` is the page. `web/fight.html` is the fight screen, below. Results of the folder are in its own `results`. The page always uses the same address, because the browser keeps the marks of a replay by address.

Every run from this page and the fight screen gets a new random seed of six digits. The seed is shown beside the fight, and results and replays name it. "Keep this seed", or typing a seed, plays the same fights again, and a change can be tried on the same seed. A kept seed goes along between the two screens until the tick is taken off or the tab is closed. Within a run every fight has its own dice, made from the seed and the fight's number. The command line still uses seed 1 unless told otherwise, so tests and comparisons can be repeated.

## The fight screen

"Make a new fight" and "Change this fight" on the start page open a screen for the party, the enemies, the map, where everyone starts and how they fight. `src/run/builder.js` does the work, with the same parts as `sim fight` below.

- Anyone on either side can be a character with a sheet, a ready-made character by class, level and subclass (a witch of any tradition too), or any creature. Drag them on the map, or use the arrow keys. A place that is taken, a wall or off the map is refused.
- A strategy is a tactics profile. Choose one for a side, for all creatures of a kind or for one of them. "Adjust" changes its dials, priorities, targets, healing, distance and flight, and saves it in `profiles` under a name of its own.
- What doesn't work yet is named before the fight is run.
- A Bard of the College of the Cant has choices of their own under their name: the Planted Verses and who carries them, two Lifted Spells from level 6, and an Earworm from level 14. The computer picks the verses until you do. Only spells that do something in a fight are offered, and the engine refuses what the rules don't allow. When somebody leaves or a level changes, what no longer fits is taken out, and the page says so.
- Fights are saved in `setups` with `"source": "the fight screen"`. One that was made there or with `sim fight` can be changed, and another name saves a copy. The playtest fights and the ready strategies are never written over.
- It also works on fights from the command line, and `sim run`, `sim change` and the rest work on what it saves. Gear and spells are still chosen with `sim change`.

The map is drawn by `web/ground.js`, for this screen and the replay page. Both pages have it and `web/frames.js` copied in where they say `/* SHARED */`.

## The character screen

"Make or change a character" on the start page opens `web/character.html`, with `src/run/character-screen.js` behind it. The engine's character builder decides what may be chosen.

- Characters are saved in `content/arbanis/characters` with `"source": "the character screen"`. Those that came with the simulator are never written over, but can be copied.
- `carry` on a saved character is the extra gear it brings to a new fight. A saved fight keeps the gear it was saved with, and uses the character's newest class, level, abilities and spells.

## The paste screen

"Paste a stat block" on the start page, and "Paste its stat block" where monsters are added to a fight, open a screen for the text of a creature. `src/run/creature-screen.js` does the work, with the same reader as `sim import-monster` below. The same screen can change a Beast: into a Changed Beast with one of ten marks, or into a Flower-Marked Beast (`src/rules/templates.js`).

- It shows every number that was read, what looks doubtful, and for each ability what the simulator does with it, what it leaves out and the text itself. It reads again whenever the text or the name changes, so a mistake is mended in the text.
- When a number that a creature needs isn't found, the screen names it and has a box for it. What is typed there goes into the text.
- An ability that takes a minute or longer to do is marked "Not for a fight" and left out on purpose.
- Nothing is saved before "Save". Then the creature is in the list of monsters for every fight, in `content/arbanis/monsters` with `"source": "pasted"`.
- Only a creature that was pasted before can be replaced, and only when that is ticked. It is refused when a saved fight wouldn't work with the new one.

## Playing fights and asking about them

Each command first says one sentence that can be read aloud, then the details. Add `--json` for the same as data. `sim` here stands for `node bin/sim.js`.

| Command | What it does |
| --- | --- |
| `sim list setups` | The saved fights and days. Also `creatures`, `spells`, `profiles`, `maps` and `results` |
| `sim run the-crowd --fights 1000 --seed 7` | Plays a fight many times: 100 times with seed 1 unless told otherwise |
| `sim day the-long-day --fights 1000` | Plays a day, with its Short Rests |
| `sim replay latest --fight 12` | The readable log of one fight or day |
| `sim page latest --out replay.html` | One file that shows fights on the map, step by step, in any browser |
| `sim marks marks.txt` | Saves the turns marked on that page as tests |
| `sim ask latest` | The result again, and what can be asked about it with `--about` |
| `sim ask latest --about damage --who halvard` | One question, here for one creature |
| `sim ask latest --count second-wind --where changed-result` | Counts the uses of an ability, or events of a kind such as `attack` |
| `sim compare <result> <result>` | Which was won more often, and whether that could be chance |

A fight, day or result can be called by its name, its id or the words in its `sayAs`: `sim run "fight one"`. `latest` is the newest result.

`run` and `day` can change things for one time. The saved files stay as they are, and the first sentence says what was changed. Each can be used more than once:

- `--set halvard.profile=eager-raiders` gives someone other tactics. The first part can be a creature (`tough-1`), every creature of a kind (`tough`) or a side (`enemies`)
- `--set halvard.aggression=0.9` changes one part of the tactics: a dial, a priority such as `kill`, `target`, `preferredRange` (written `5-30`), `retreat.whenHpBelow`, or `heal-first=off`
- `--set halvard.at=C5`, `--set tough.use=bandit` and `--set halvard.carry.potion-of-healing=2` change where someone starts, who they are and what they carry. A newcomer has its own tactics and gear: `--set ailsa-kit.use=comparison-wizard`
- `--tactics fast` or `--tactics full` chooses the kind of tactics. Without it, a run of up to 100 fights looks ahead and a larger one doesn't (`--set tactics.fullUpTo=50` moves that line). The result names the one used
- `--set adult-red-dragon.lair=yes` puts a creature in its lair, and `no` takes it out
- `--set limits.maxRounds=10` changes a setting of `src/rules/settings.js`, and `--set map=old-barn` the map
- `--add enemies:tough@Q6` adds someone, and `--without P3` leaves out whoever starts there

`--where` takes `changed-result`, or a name and a value: `round=1`, `who=halvard`, `target=enemies`, `won=no`, `fight=12`, or anything in the event such as `hit=true`. `--part 3` asks about one part of a day.

Results are saved in `results`, which isn't part of the repository. Each has `summary.json` with the totals, the seed, the tactics and the rules versions, and `events.jsonl.gz` with every event of every fight. The same seed gives the same files, byte for byte, on any number of cores (`--cores`).

`src/run/tally.js` says exactly how a lost turn, an empty turn, a miss that someone caused and a changed result are counted. `src/rules/rest.js` says what happens in a rest. In a day the party stops at the first fight it doesn't win, and the dead stay behind. Between fights a familiar is called back unhurt, but what it has cast stays spent.

The five playtest fights are easy by the SRD's budgets (page 202): the party wins nearly all of them. Each has a harder version with more enemies, within the High budget of 1,600 XP, which the party can lose: `the-crowd-harder`, `two-blades-harder`, `empty-armor-harder`, `they-want-the-witch-harder` and `the-forest-road-harder`. The official comparison and the long day use the first five only.

Each of Allen's monsters has a fair fight too, such as `fair-deep-stalker` ("Fair fight: Deep Stalker"): a Fighter, a Rogue, a Cleric and a Wizard with the SRD's subclasses, at the level or against the number at which they win about half of the fights with the tactics that look ahead. They were chosen on 2 January 2027 and go with the rules of 0.142.0. Two of them need a setting, which a saved fight can't hold:

- `sim run fair-whispering-shadow --set falseFace.immune=fighter,rogue,cleric,wizard`: without it nobody knows the shadow's trick, and the party can't win
- `sim run fair-the-whisperer --set whisperer.fewer=6 --set whisperer.fed=no --set whisperer.face=no`: without them it is the Whisperer at full strength

The saved fights have Ailsa with 2 Healing Draughts and 1 Smoke Pot. The long day without Draughts is `sim day the-long-day --set ailsa-kit.carry.healing-draught=0 --set ailsa-kit.carry.sleep-dust=1 --set ailsa-kit.carry.vigor-broth=1`.

## The balance report

`npm run balance` compares Allen's classes with the SRD's, and Allen's creatures with SRD monsters of the same Challenge Rating, by the limits of D247. All of it is about 42,000 fights and takes about a day on 4 cores. It can be stopped at any time and goes on where it was.

- `--srd` plays only the SRD's side, `--only class-5` only the runs whose name starts that way, and `--minutes 9` starts nothing new after 9 minutes. `--report` judges what is finished
- `src/run/balance.js` has the runs, `balance-fights.js` the fights and `balance-limits.js` the limits. `CASTER_FIGHTS` there is a fight against spellcasters at each level, which isn't one of the three that D247 judges
- Everyone is a ready-made character with the tactics of its class (`TACTICS` in `quick.js`), and all runs use the fast tactics
- `src/run/balance-days.js` plays adventuring days instead: four fights with a Short Rest between them, for the witches, the Sorcerer, the Cleric and the Warlock. `--level 5` plays one level, `--days 100` says how many days, and `--rested` plays only each day's last fight, by a rested party. It writes to `results/balance-days`, starts over each time, and names any day that stopped with an error
- `node src/run/balance-parties.js` compares whole parties instead: four classes with the SRD's subclasses, and the same four with Allen's own, against the same enemies. `--pair wild` plays one of the four pairs, `--swaps` changes one character at a time to see where a difference comes from, `--singles` puts each of Allen's subclasses alone into a classic party and leaves out trolls, with undead, fiends and fliers as more enemies (`--sizes 0.7,1,1.4` lets the classic parties try how many of them is fair), `--srd` plays only the classic parties, and `--report` only says what the finished runs came to. It writes to `results/balance-parties` and goes on where it was
- `node src/run/balance-party-days.js` sends the same whole parties through adventuring days: four fights with a Short Rest between them, the same for both parties of a pair. A day ends at the first lost fight. `--days 250` says how many days at each level, `--from 251` starts at a later day for new dice, `--singles` and `--swaps` work as above, `--mixed` plays a day with undead, fiends, fliers and spellcasters instead of giants, `--part 3/18` plays one share of them, and `--report` puts the shares together. `HARDER` there sets how hard each pair's days are, chosen from the classic parties alone with `--harder`. `.github/party-fights.json` says what GitHub plays when that file changes
- `node src/run/balance-fair.js` is the fairer version of the subclass tests: forty groups of enemies for each level, drawn by chance and saved in `fair-groups.json`, two different standard parties around each character, one spell list for everyone of a class (`fair-spells.js`), each class also without a subclass, and the tactics that look ahead. `--set singles` puts one character under test in a standard party, `--set mixed` plays parties with two of Allen's subclasses and two standard ones, and `--set days` plays full days of up to eight fights. `--without` leaves out one thing to see what it is worth, `--again` plays against other enemies, and the top of the file lists the rest. It prints its results as lines of JSON
- Each run is a file in `results/balance`, with its totals, its seed, its rules versions and the whole fight. Runs of different versions are never compared: empty that folder after a change to the rules or the tactics

## Watching fights and marking turns

`sim page <result>` puts four fights of a result on one page: a typical one, a close one, a loss and one where Ailsa mattered most (`--who` names someone else). It says when the result has no such fight. Name fights yourself with `--fight 12`, or after the result: `sim page the-crowd-100-seed-1:typical two-blades-100-seed-1:4,17`. The page needs no internet and no other file. The buttons or the arrow keys go through it, and with Shift a whole turn at a time.

- The map is worked out from the log alone (`web/frames.js`), and `test/run/page.rules.js` compares it with the real fight after every choice. A map's picture is drawn under the grid.
- "Why" gives the tactics' own reasons from the log's `decision` events, with the next two best.
- "Mark this turn" keeps a mark in that browser. "Copy my marks" gives them as text. Save that text in a file and run `sim marks <file>` with the same version of the code: it plays the fight again, checks that it goes the same way, and saves each marked moment in `test/ai/marks`.
- Then write in each new file's `expect` how a test can tell that the turn goes right. `test/ai/marks.rules.js` lists the words it may use, plays every marked turn again, and fails while an `expect` is missing.

`node bin/sim.js coverage` lists every spell, class feature, magic item and ability of a monster in the SRD with one mark: works, simplified, no combat use or missing. What is missing from a monster names the piece of the Build Plan it waits for. Add `--json` for the same as data.

## Any party against any enemies

```
node bin/sim.js fight "four level 5 characters against two trolls"
```

This makes the whole fight, says what it chose, saves it in `setups` and plays it 100 times. `--map stone-yard` picks a map, `--name "Troll bridge"` a name, `--fights 0` only saves it, and `--fights`, `--seed` and `--tactics` work as for `run`.

- **Who**: classes with a level (`a level 5 dwarf life cleric`), characters with a sheet (`Halvard`, `the party`) and any creature (`six goblins and a goblin boss`), on either side. `four characters` are a Fighter, a Cleric, a Wizard and a Rogue. A level goes on to those named after it
- **With what**: `a wizard with fireball and web`, `a fighter with a plus one longsword and two potions of healing`. Magic items can be given to anyone: `an ogre with a flame tongue`, `halvard with a potion of fire resistance`. In a saved fight `carry` holds them, with the kind or the weapon after a colon: `potion-of-resistance:fire`, `flame-tongue:greatsword`. `wardens-knotted-spear:2-knots` has knots in its cord already. A creature attunes to 3 at most, as characters do
- **In its lair**: `an adult red dragon in its lair`. 27 monsters have one more Legendary Action and one more Legendary Resistance there. In a saved fight that is `"lair": true`
- **Where**: `... on the forest road`. Without a map it is the Open Field

Something it can't place is an error that names the word. It never guesses in silence.

`sim change` changes a fight that was made this way and plays it again. It takes the same `--set`, `--add` and `--without` as `run`, and keeps the change:

- `--set wizard.level=7`, and also `class`, `subclass`, `species`, `background`, `with` and `without`: the character is made again with that. `--set party.level=7` is for everyone
- `--set fighter.profile=eager-raiders`, `--set fighter.aggression=0.9`, `--set troll-2.at=P4`, as above
- `--add "enemies:three wolves"` finds them a place. `run` can do this too
- `--map stone-yard` gives everyone new places
- `--as "Yard fight"` saves the changed fight beside the old one. The playtest fights can only be changed this way

What the computer fills in, in `src/run`:

| File | What it decides |
| --- | --- |
| `heroes.js` | Ability scores, background and feats as the SRD advises (pages 19 to 21), and spells that work before ones that don't. From level 5, armor and Potions of Healing for the money on SRD page 24. No magic items unless asked for |
| `places.js` | The sides face each other, front line first, those who fight from a distance behind |
| `quick.js` | Tactics: `front-line`, `archer`, `careful-caster` or `careful-healer` by class, and one of the ready profiles for each kind of creature |
| `unfinished.js` | What doesn't work yet, from the coverage lists. For a creature that isn't in the SRD, every ability that is only text in its stat block, and every part of one that its data leaves out |

## Bringing in a creature

```
node bin/sim.js import-monster creature.txt
```

This reads the text of a stat block, in the 2024 layout or the 2014 one, and says what it read, what looks doubtful and what won't work in a fight. Nothing is saved without `--save`, which writes `content/arbanis/monsters/<id>.json`. `--name "New Name"` renames it, `--id` picks the file's name, and `--replace` writes over a creature that was saved this way before. An SRD creature is never written over.

`src/rules/stat-block.js` reads the text and `src/rules/stat-block-effects.js` what a hit or a failed save does. Whatever they don't understand stays in the creature's text and is named, there and in the result of every fight: "part of Hooked Staff" is an attack that works but for some of its words. A condition is only used when its end is understood, so that none lasts a whole fight by mistake.

Every result of such a fight says that it is provisional until the replays are approved. When someone in it has an ability that doesn't work yet, it says that it isn't accurate yet and names the ability. Results also name the creatures that aren't in the SRD, because their numbers can't be compared with it.

The saved file holds each character's full build under `characters`, so the fight stays the same when the way characters are made changes. In a cloud session, commit new files in `setups` and `profiles`, or they are lost with the session.

## Running a game's fights

`sim dm` is for a dungeon master, usually Claude in another project, that runs a fight with a player at the table. The player says what the characters do, and the simulator rolls, keeps the rules and plays the enemies. [DUNGEON-MASTER.md](DUNGEON-MASTER.md) says how to use it.

- `src/run/dm-fight.js` is the fight: starting one, finding the move that is meant, playing on to the next choice of a player, taking a move back. It works on data alone
- `src/run/dm.js` has the commands and the files, and `src/run/dm-commands.js` how they are written
- `src/log/players.js` tells what happened without numbers, and without enemies that nobody can see
- `src/run/dm-map.js` makes maps from a drawing, and `src/run/dm-character.js` characters from a sheet. Their formats are at the top of each file, with examples in `test/run/dm`
- All of a game is kept in a folder outside this repository (`--game`). A fight there holds everything it needs, and is saved after every move. When the simulator was updated in the meantime, it goes on with the new rules

## Marking a map

"Mark a map" on the start page opens `web/mark.html` inside the simulator, where "Save map" puts the map and its picture straight into `content/maps`, ready for any fight. `src/run/map-screen.js` does the work. A map that was made on the page can be changed and saved again, unless a saved fight wouldn't work on it any more. The other maps can be opened too, and saved under another name.

The same page also works on its own: open `web/mark.html` in a browser, by double-clicking it. It is one file and needs no internet.

1. Choose the map's picture. The page looks for the grid that is drawn in it. If the lines don't sit on the picture's own squares, draw a box over one of them, or type the numbers. Marks stay where they are on the picture when the grid changes.
2. Mark walls, doors, windows, furniture, trees, water, Difficult Terrain, cover and height. Water is shallow, deep, or deep with a current. Windows, other tall things and trees get the `tall` mark, so nobody flies over them (D35).
3. On its own, "Save map" downloads one file with the picture inside it. Then:

```
node bin/sim.js import-map old-barn.json
node bin/sim.js fight "four level 5 characters against three ogres" --map old-barn
node bin/sim.js page latest --out replay.html
```

`fight` finds everyone a starting square. `import-map` puts the map and its picture in `content/maps`. To change a map later, open the saved file on the page, save it again and add `--replace`. A map that came from a virtual tabletop can be opened there too, from `content/maps`: choose its picture as well.

A door is open, closed or locked. During a fight a closed one can be opened, and a locked one stays shut.

## Content

- `content/srd` holds corrections to the engine's SRD data, as a list of changes in `patches.json`, and what the magic items do in `magic-items.json`, each with its page. A wand's or staff's power names the spell it casts, what it costs in charges and its own DC. Any spell can be on a Spell Scroll ("a wizard with a scroll of fireball"). The SRD creatures and spells themselves are in the engine.
- `content/srd/coverage.json` is the coverage list, one line per spell, feature or magic item. Each "works" and "simplified" names the tests that prove it, by file and exact name, so `sim coverage` fails when such a test is renamed or skipped. After building a spell or feature, write its test and change its mark. `src/run/coverage.js` explains every field.
- `content/srd/coverage-monsters.json` is the same for every trait, action, Bonus Action, Reaction and Legendary Action of the 330 SRD monsters, such as `troll:traits:regeneration`. Its proofs in `test/rules/monsters.rules.js` fight with every monster that names them, so a changed mark is tested at once.
- All 330 SRD stat blocks are compared with the PDF, word for word and number for number, by `test/content/monsters.content.js`. The PDF's text is in `test/content/srd-monsters.txt`. `sim check` compares the numbers a fight uses with that text, for our own creatures too: attack bonus, reach, range, damage, saves, areas and the number of attacks in a Multiattack.
- `content/arbanis` is Allen's material, in the engine's formats ([engine/docs/CONTENT.md](engine/docs/CONTENT.md)), written as JSON with one file per entry: `monsters/goblin.json`, `spells/...`, `characters/...`. The file has the same name as the `id` inside it.
- `content/arbanis/characters` has Karzith, Thalion, Halvard and Ailsa (`ailsa-kit`) as builds: the choices made at each level. The engine works out every number from those, and `test/rules/party.rules.js` and `test/rules/witch.rules.js` compare them with the character sheets. `comparison-cleric`, `comparison-druid` and `comparison-wizard` are the three who take the witch's seat for comparison, and `test/rules/comparison.rules.js` checks their numbers, features and spells.
- The witch is in `classes/witch.json` and `subclasses/seer.json`, from the build kit rules V4, for all 20 levels. Her familiar Crann is in `summons/crann.json`, the other forms are in `summons/familiar-cat.json`, `-crab`, `-frog`, `-rat`, `-raven` and `-spider`, and her brews are in `magic-items`. In a setup, `carry` gives a member its bottles, and `"familiar": { "at": "D8", "profile": "crann" }` says where Crann starts and how he fights. `"form": "cat"` makes it another animal, and `"called": "Pip"` gives it its own name. Every part can be left out.
- Witch 2.0, Allen's untested draft of 31 December 2026, stands beside her as a class of its own: `classes/witch-2.json`, the subclasses `seer-2`, `cauldron-witch-2` and `malefic-witch-2`, and the summons `witch-2-*`. Ask for a `witch-2` to play one. The witch of Version 4 is still the current one, and nothing about her has changed. `src/rules/witch-two.js` says what her familiar and her mephit may do without a command and with one. The tests are `test/rules/witch-two.rules.js` and `test/ai/witch-two.rules.js`.
- Her charms, greater curses and Withering are carried out by `engine/src/services/witchcraft.ts`. A brew's `brew` list says what it does by the level of the witch who made it: the highest witch on the side of whoever uses it, or a level 1 witch's when there is none. The tests are `test/rules/witch-levels.rules.js` and `test/rules/witch-charms.rules.js`.
- `content/arbanis/monsters` also has the creatures from the sheets Allen approved, as numbers only and under the names on those sheets. `test/rules/arbanis-creatures.rules.js` lets each of them finish a fight. The setting `company.banner` says whether the Stara Kru fight in sight of their banner. `hum.dreaming`, `hum.humming` and `hum.answering` take the ids of creatures, with commas between them, who are in that stage of the Deep Mother's hum. With `weakSpot.known=known` the Desert Sorcerer's enemies know his weak spot, and with `archmage.home=home` the Archmage of the Archive fights at home. The great foes have settings too. `vampire.marked`, `dragon.sworn` and `falseFace.immune` take the ids of creatures, with commas between them: whom the Old Vampire has marked, who has sworn to the Dying Elder Dragon to leave, and whom a False Face doesn't fool. `champion.home=away` makes the Undead Champion's Radiant damage Necrotic. `whisperer.fewer` (0 to 6 uses of Legendary Resistance), `whisperer.fed=no` and `whisperer.face=no` weaken the Whisperer. `test/rules/arbanis-great-foes.rules.js` tests them.
- `subclasses/war-domain.json` goes up to level 17. Six spells that the witch or the War Domain has and the SRD doesn't are in `content/arbanis/spells`, in our own words and by the 2024 rules: Crusader's Mantle, Steel Wind Strike, Crown of Madness, Feign Death, Hunger of Hadar and Grasping Vine. `test/rules/war-domain.rules.js` tests both.
- `content/arbanis/magic-items` also has four magic weapons of Allen's: the Gate-Biter, the Ploughwife's Share, the Warden's Knotted Spear and the Answering Star, with their rules only. The spear's knots stay in it from one fight of a day to the next. `test/rules/arbanis-weapons.rules.js` tests them.
- `subclasses/warrior-of-the-weird-sisterhood.json` is the Monk subclass from Chapter 5, with everything in it but the Friends cantrip. `sim fight "a level 11 monk of the weird sisterhood against a troll"` plays one. The setting `weirdWords.covers=first` keeps Empowered Words to the first three spells.
- `species/half-lamp.json` is the half-lamp of Chapter 5, a dhampir, with all of its traits. The Bite is an Unarmed Strike under a name of its own, so whatever goes with an Unarmed Strike goes with it. Nothing in a fight drowns anyone or detects Undead by magic, so those parts of Half-Dead have nothing to do beyond suffocation. `sim fight "a level 5 dhampir monk against 2 bandit captains"` plays one.
- `subclasses/assassin.json` is the Rogue's Assassin, from the sheet Allen checked against the 2024 Player's Handbook. It isn't in the SRD, so it stays out of any online version (P43). `sim fight "a level 11 assassin rogue against 2 ogres"` plays one.
- `subclasses/battle-master.json`, `gloom-stalker.json`, `oath-of-vengeance.json`, `path-of-the-zealot.json` and `college-of-valor.json` come from the same kind of sheets, and stay out of an online version too. The Battle Master's 20 maneuvers are in `features`. `sim fight "a level 5 battle master fighter against 2 ogres"` plays one. The tests of such subclasses share `test/rules/duel.js`.
- `subclasses/path-of-the-wild-heart.json`, `path-of-the-world-tree.json`, `college-of-dance.json`, `warrior-of-the-elements.json`, `warrior-of-mercy.json`, `warrior-of-shadow.json`, `oath-of-glory.json` and `oath-of-the-ancients.json` are the second group, and stay out of an online version too. `sim fight "a level 11 warrior of shadow monk against 2 ogres"` plays one.
- `subclasses/eldritch-knight.json`, `arcane-trickster.json`, `light-domain.json`, `college-of-glamour.json`, `circle-of-the-moon.json`, `circle-of-the-sea.json` and `circle-of-the-stars.json` are the third group, and `spells/fount-of-moonlight.json` goes with the Circle of the Moon. They stay out of an online version too. `sim fight "a level 11 circle of the stars druid against 2 ogres"` plays one.
- `subclasses/celestial-patron.json`, `archfey-patron.json`, `aberrant-sorcery.json`, `clockwork-sorcery.json`, `wild-magic-sorcery.json`, `abjurer.json` and `diviner.json` are the fourth group. `spells/summon-aberration.json`, `summon-celestial.json`, `summon-construct.json`, `arms-of-hadar.json` and `mind-sliver.json` go with them, with the spirits in `summons`. They stay out of an online version too. `sim fight "a level 11 wild magic sorcerer against 2 ogres"` plays one.
- `subclasses/great-old-one-patron.json`, `illusionist.json`, `fey-wanderer.json`, `trickery-domain.json` and `beast-master.json` are the fifth and last group. The three beasts of a Beast Master are in `summons`. A setup says which one it has with `"familiar": { "form": "land" }`, or `sea` or `sky`; without that it is the Beast of the Land. They stay out of an online version too.
- `subclasses/spellwise.json` is Allen's own Fighter subclass, from the rules Allen approved and revised on 29 December 2026. It is ready made with Strength 17 and Intelligence 14. `sim fight "a level 11 spellwise fighter against 2 mages"` plays one. Interrupting Strike can be tried on any spell but stops only arcane ones, and the log shows no save when a spell isn't arcane, so a game master shouldn't read that part out. A character's go by class. A monster's are arcane when it casts with Intelligence or Charisma and isn't a Celestial: the settings `spellwise.arcane` and `spellwise.notArcane` name creatures for which that is wrong. `test/rules/spellwise.rules.js` and `test/ai/spellwise.rules.js` test it.
- `subclasses/wyrmguard.json` is Allen's own Fighter subclass, from the untested draft as revised on 29 December 2026. Its wyrmhook is the condition `conditions/hooked.json`. `sim fight "a level 11 wyrmguard fighter against a young silver dragon"` plays one. Read the Beast tells the tactics of the whole side what the creature resists and which of its saves is the worst. That it can also tell of an area attack changes nothing in a fight here.
- `subclasses/inquisitor.json` is Allen's own Wizard subclass, from the rules Allen approved on 29 December 2026. `sim fight "a level 11 inquisitor wizard against 2 mages"` plays one. A Wizard spell is any spell on the Wizard list, wherever this caster has it from, and that includes saves on later turns and against its Counterspell. An enemy that it knocks out is out of the fight and alive, and the log says "is knocked out, and lives"; healing doesn't bring it back into the fight. Which spells are arcane goes by the same rules and settings as for the Spellwise. What takes minutes or hours (reading a trace, Ley Pursuit) is only text. `test/rules/inquisitor.rules.js` and `test/ai/inquisitor.rules.js` test it.
- `subclasses/warrior-of-the-blood-hawk.json` is Allen's own Monk subclass, from the rules in Allen's outline as revised on 29 December 2026. `sim fight "a level 11 blood hawk monk against 2 ogres"` plays one. The stat blocks Blood Hawk Monk and Blood Hawk Abbess are separate and stay as they are. Into the Wind is offered only when the monk can get beside the ally, so a Reaction is never spent on a move that falls short. The way it takes counts only where it ends, not for what it passes. The computer uses Stoop to get to somebody it couldn't walk to, and a Flurry of Blows otherwise. `test/rules/blood-hawk.rules.js` and `test/ai/blood-hawk.rules.js` test it.
- `subclasses/path-of-the-inked-debt.json` is Allen's own Barbarian subclass, from the rules in Allen's outline as revised on 29 December 2026. `sim fight "a level 11 inked debt barbarian against 2 ogres"` plays one. As the outline says for simulated fights, every enemy refuses the price, so there are no truces. A Name on the Arm and the talking part of Fair Dealing are for the table and do nothing in a fight. The computer spends its marks on Blood as they come, keeps one for Goats or Iron from level 10, uses No Debt Outrun only when its next move wouldn't get it to anybody, and calls The Reckoning when it is worth a Bonus Action. An AI Dungeon Master's sheet keeps marks between fights in `now.inkedMarks` (from level 14). `test/rules/inked-debt.rules.js` and `test/ai/inked-debt.rules.js` test it.
- `subclasses/college-of-the-cant.json` is Allen's own Bard subclass, from the draft in Allen's outline as revised on 29 December 2026. `sim fight "a level 11 cant bard and a level 11 fighter against 2 trolls"` plays one. Verses are planted before a fight. Without a word in the setup the computer picks them, and a Bard played by hand plants none. A setup says it for the Bard with `"verses": [{ "to": "fighter", "spell": "hypnotic-pattern", "level": 3 }]`, what it has lifted with `"lifted": ["fireball"]`, and an Earworm with `"earworm": { "to": "ogre-1", "spell": "shatter", "level": 3 }`. An Earworm with a Concentration spell isn't built, and neither is a planted Hellish Rebuke as a Reaction. The computer never uses Lifted Lines or An Ear in Every Room in a fight. `test/rules/college-of-the-cant.rules.js` and `test/ai/college-of-the-cant.rules.js` test it.
- `subclasses/oath-of-the-fallen-spire.json` is Allen's own Paladin subclass, from the rules in Allen's outline as revised on 29 December 2026. `sim fight "a level 11 fallen spire paladin against 2 ogres"` plays one. A Threshold is drawn along the edges of squares, and the replay shows it as a line. An enemy makes one save for each Threshold, before the step that would cross it, so one that is stopped hasn't left anybody's reach. Allies never save. The line can be up to 40 feet long and can be moved once on each of the paladin's turns; a ring stays where it is. The paladin is offered up to four places for a line or a ring, not every one there could be, and the computer moves its line rather than pay for a new one. Stand Between works on spells with one target, on stat blocks' save actions and on class features, when they aren't areas; it doesn't yet work on saves that come with a weapon's hit. When the effect also targets the paladin, they save for themselves first, and can only help after a success. Deaf to Whispers is only text. `test/rules/fallen-spire.rules.js` and `test/ai/fallen-spire.rules.js` test it.
- `subclasses/stillhand.json` is Allen's own Rogue subclass, from the rules approved on 29 December 2026. `sim fight "a level 11 stillhand rogue and a level 11 fighter against 2 ogres"` plays one. Its file is everyone on its side, except creatures that somebody has called or summoned. Allies still see a Stillhand who is only hidden from its enemies. The Quiet File check before Initiative, the whisper after Muffle and the longer reach through stone are only text, because they change nothing once a fight has begun. The computer signals the ally who gains the most, uses Point when an ally's strike is worth more than 2d6, and closes the hand when at least two allies can strike. `test/rules/stillhand.rules.js` and `test/ai/stillhand.rules.js` test it.
- `subclasses/lampbearer.json` is Allen's own Ranger subclass, from the rules in Allen's outline of 29 December 2026. `sim fight "a level 11 lampbearer ranger against 2 ogres"` plays one. The lamp starts open and carried. The computer kindles it with Hunter's Mark when it can, sets it where hurt friends can use Safe Ground or enemies come into the light, and picks it up again when it is of more use carried. A hurt friend prefers to end its turn in that light. Enemies put the lamp out when that is worth more than a blow. Only characters have Hit Point Dice to spend, so Safe Ground does nothing for a stat block. Waylights are for the table and do nothing in a fight. `test/rules/lampbearer.rules.js` and `test/ai/lampbearer.rules.js` test it.
- `subclasses/ledger-keeper-patron.json` is Allen's own Warlock subclass, from the rules in Allen's outline as revised on 29 December 2026. `sim fight "a level 11 ledger-keeper warlock against 2 ogres"` plays one. What it owes is told in the log each time it changes. A loan that is open when a fight ends goes along to the next fight of the day, called in at 6. Before a Short Rest it is paid when it can be, with a Pact slot if there is one, because that comes back with the rest. In a dungeon master's sheet it is `"now": { "debt": { "loan": "blow" } }`, or `{ "balance": 12 }` for what is left of an account. Without a slot left, a spell is offered as borrowed; with one, a setting of the option (`loan`) chooses. The Fine Print, working off a loan by an errand and loans outside a fight are only text. `test/rules/ledger-keeper.rules.js` and `test/ai/ledger-keeper.rules.js` test it.
- `subclasses/wild-night-domain.json` is Allen's own Cleric subclass, from the draft in Allen's outline as revised on 29 December 2026. `sim fight "a level 11 wild night cleric against 2 ogres"` plays one. The checks of Make a Fool of Them, and the Channel Divinity they give back, are for the table and do nothing in a fight. The computer pulls down the mask when enemies are near enough, lets a small blow go by when a much harder one is still to come, sends the damage to whoever it costs the most, and keeps Nearly Had Me for hits and failed saves that matter. It uses First Snow while that is free, and keeps its slots of level 7 and higher for spells.
- `spells/compound-interest.json`, `pins-and-needles.json`, `witchs-vigil.json`, `catchy-tune.json`, `stillsong.json` and `roots-reclaiming.json` are Allen's own spells, from the drafts in Allen's outline as revised on 29 December 2026. The Ledger-Keeper always has Compound Interest prepared, and the Cauldron Witch always has Witch's Vigil. A ready-made character takes one of the others when the setup asks for it, such as `with catchy-tune`. The computer casts all but two by itself: Stillsong and Roots Reclaiming are for whoever plays. Roots Reclaiming takes apart the doors of a map, and pieces of its walls from a level 5 slot on.
- `spells/witchfire.json` is Allen's own witch spell of 30 December 2026: level 2, 3d6 Fire damage in a 10-foot radius, and a d4 off the attacks and saves of whoever fails until the end of the witch's next turn. With a level 3 slot it is 6d6 in 20 feet. It isn't the Witchfire Flask, which is a brew. A ready-made witch prepares it, in the place of Spike Growth from level 5 and of Faerie Fire at level 3. `test/rules/witchfire.rules.js` and `test/ai/witchfire.rules.js` test it.
- `subclasses/circle-of-the-first-song.json` is Allen's own Druid subclass, an untested draft, from the rules in Allen's outline as saved on 29 December 2026. `sim fight "a level 11 first song druid against 2 ogres"` plays one. The point of a Grove is a corner between squares, so its first verse covers four of them. The Grove always hinders the druid's enemies and nobody else. A tree counts when the map marks it in `trees`. The computer's own side is offered each verse on up to five creatures, each in the best place found, not every place there could be. When a verse carries somebody, the druid is asked where to. The replay shows the Grove as an area, and the log says each verse and how far the Grove reaches. The Thicket Closes stops sight at any height, like the simulator's other walls, but only who passes below 20 feet pays for it. Ask the Land is only text. `test/rules/first-song.rules.js` and `test/ai/first-song.rules.js` test it.
- `subclasses/mirage-walker.json` is Allen's own Ranger subclass, from the draft in Allen's outline of 29 December 2026. `sim fight "a level 11 mirage walker ranger against 2 ogres"` plays one. An enemy that suspects nothing takes an image for the ranger and strikes at whichever of the two is nearer. One that has touched or studied an image, or has seen the ranger change places with one, knows better, and a clever one with attacks to spare strikes the image first. Spells are never aimed at an image. Strike from the Haze goes with the first hit that qualifies, without a question. The computer leaves an image with Hunter's Mark when it can, uses Step to get out of trouble or into a better place, and saves The Wrong One for a blow that matters. The replay of Bring Back the News is only text, and so is the Druid cantrip for a ranger who has Minor Illusion already. `test/rules/mirage-walker.rules.js` and `test/ai/mirage-walker.rules.js` test it.
- A map's `squares` can have `water`, a list of squares deep enough to swim in. Moving through them costs 1 extra foot for each foot, except with a Swim Speed. Whoever is all in it fights underwater (page 16, D231): Resistance to Fire, Disadvantage with ranged weapons and no hits beyond their normal range, and Disadvantage with melee weapons that don't deal Piercing damage, except with a Swim Speed. A stat block's attack counts as a weapon's when it is named after one, so claws and teeth don't. The setting `water.swimmers: surface` leaves all of this out. An octopus's Ink Cloud and the other abilities that work only "while underwater" need it too. `shallow` lists the squares of water up to the waist, which are Difficult Terrain. In a quick fight, nobody without a Swim Speed starts in deep water if there is room elsewhere.
- A map can also mark `sunlight: true` (or `squares.sunlight` for sunlit squares), `floor: "rock"` (default `"earth"`), `squares.running` (running water, which must also be in `water`), `squares.ice` (Difficult Terrain except with Ice Walk), and `squares.rock` (solid rock, which may overlap `wall` squares for natural rock). All are optional.
- A map's `squares` can also have `trees`, a list of the squares with living trees, and `plants`, a list of the squares where plants grow, or `"all"`. They change nothing by themselves. Tree Stride (the spell and the dryad's), Plant Growth and Speak with Plants go by them. The Forest Road, the Light Woodland and the Open Field have them.
- A door on a map has a `state`: `open`, `closed` or `locked`. During a fight, whoever stands beside a closed door can open it, with the one free interaction of a turn (SRD page 13) or else the Utilize action. A locked door stays shut for the whole fight, and nobody closes doors yet. The rules are in `src/rules/doors.js`, and `src/ai/doors.js` says when the tactics open one. The setting `doors.who` is `able` (not most beasts, oozes, swarms and creatures with Intelligence below 5) or `anyone`.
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

The settings, with the rulings they come from, are in `src/rules/settings.js` (including `split.maximum` and `suffocating.starts` for monsters' special abilities, and `guardian.amulet`, `mimic.form`, `vampire.stake`, `insects.speed` and `halfDragon.origin` for monster traits, `shapes.start` for the form a lycanthrope starts in, `guardian.stores` for the spell in a Shield Guardian, `polymorph.unrated` for what a spell called, and `falling.lands` for where a creature that falls onto another one lands) and `src/core/grid.js` (including `burrow.under`, whether a burrower passes under thin walls and doors).

`src/rules/movement.js` has everything about moving. A move stops whenever another creature may react, such as with an Opportunity Attack. `legalOptions` then gives that creature's choices, each with `kind: 'reaction'`, and always one to do nothing. The move goes on after the answer. A move option goes the safest way. When it isn't safe, `provokes` names the enemies whose reach it leaves, and a cheaper but more dangerous way is an option of its own, with an `id` that ends in `:short`. `src/rules/moments.js` explains how other rules can add Reactions.

The same file offers jumps and dragging. An option with `jumps: true` is a leap, listed only where it saves movement, crosses ground that can't be walked, or brings a flyer within reach. An option with `drags` takes along the creatures it has Grappled. The tactics leave dragging alone.

`src/rules/ready.js` has the Ready action. A readied attack, spell or move names its trigger, and when that comes the creature is asked, as for any Reaction. The triggers are: a creature coming within reach, attacking, casting a spell, falling to 0 Hit Points or ending its turn. A creature with Multiattack readies all of it: after each attack it is asked for the next one.

`src/rules/hands.js` keeps track of what each character holds. Changing weapons takes the one free swap that comes with each attack of the Attack action, or the turn's one free interaction, and a weapon with the Loading property fires once in an action, Bonus Action or Reaction.

`src/rules/more-options.js` adds what the engine doesn't list as an option by itself: potions, a Healer's Kit, Goodberries, waking or freeing someone, a feature's extra attack, moving Hunter's Mark and Spiritual Weapon's later attacks. Each of these says what it does in numbers, in `does`. A spell that does nothing in a fight has `noEffect: true`.

`src/rules/spell-options.js` offers the spells that need more than a target: a place for Misty Step, someone to lift or carry, a spell for Dispel Magic to end, and where a wall goes. It also offers moving what is already lifted, and breaking a wall. Counterspell is asked as a Reaction, like Shield. The tactics don't cast Wall of Force, Wall of Stone or Goodberry by themselves.

`src/rules/arcane-options.js` does the same for spells of the Wizard and Sorcerer: a weapon for True Strike, a place for an image or a Flaming Sphere, the breath of Dragon's Breath, the blade of Flame Blade, a Study action to see through an image, and touch spells that a familiar delivers. The tactics don't cast Darkness, Darkvision, Spider Climb or Jump by themselves.

`src/rules/higher-options.js` offers the Wizard's and Sorcerer's spells of levels 3 to 5 that need more than a target: where a spirit, a hound or an Arcane Hand appears, what the hand does, whom a Resilient Sphere closes around, and where Passwall opens. `src/rules/metamagic.js` says which Metamagic a spell can have, and `src/handlers/lost-control.js` plays the turns of whoever Fear or Confusion has hold of. Someone dominated is on its master's side until the spell ends. Phantom Steed is cast before the fight, by a profile rule with `before-fight`. The tactics don't cast Passwall or Gaseous Form by themselves.

`src/rules/highest-options.js` offers the spells of levels 6 to 9 that need more than a target: where walls, cages and several areas go, who leaves the fight along with a Teleport, which spell a Wish stands in for, and what goes on in later turns, such as a new target for Eyebite. Contingency, Create Undead, Forbiddance, Foresight, Heroes' Feast, Magic Jar, Regenerate, Simulacrum and Symbol are cast before the fight, by a profile rule with `before-fight`. Mind Blank can be cast either way. Symbol is only placed where it leaves its caster's own side more than 60 feet away. `content/srd/coverage.json` says for each spell what was left out. The tactics seldom cast Earthquake or Storm of Vengeance by themselves, because on most maps these would hit their own side too.

`src/rules/familiars.js` puts a familiar on the map before the fight starts: a witch's, or that of a character who knows Find Familiar. For the second, a setup says `"familiar": { "form": "owl", "type": "fey", "at": "D8" }`.

`src/handlers` holds the few rules that data can't describe. `knotted-cord.js` is the witch's Knotted Cord and Iron Nail, the two charms that answer a step. `command.js` carries out the word of a Command at the start of the target's turn, and `critical-move.js` offers the Champion's move after a Critical Hit. `legendary.js` asks for Legendary Actions after each turn, and does their parts one by one. The Barbarian, Fighter, Monk and Rogue have `free-moves.js` (moves that come with something else, such as Tactical Shift), `retaliation.js`, `monk.js` (Deflect Attacks' redirect and Self-Restoration) and `initiative.js` (what comes back when Initiative is rolled). A creature that dropped its weapons picks them up again as `src/rules/hands.js` says.

`src/log/events.js` turns what the engine says into events, and `readableLog(events)` in `src/log/readable.js` turns a fight's events into the log people read. If a die were ever rolled without a reason, the log would show it as `unexplained-dice`.

## The tactics

`decide(state, content.profiles, 'fast')` in `src/ai/decide.js` chooses an option for whoever has to decide, on their turn or for a Reaction. It uses only what `observe` gives, so it never knows an enemy's true AC or Hit Points: it judges by looks and by what has happened so far. The option has `thinking`: its score, why it was chosen, and the next best two. The log keeps that as a `decision` event.

Everything is scored in one unit, the harm a creature would still do in the fight (`src/ai/score.js`). Hitting, healing, holding someone still and staying out of danger can then be compared. Only the few best places to stand are looked at closely, and more of them when walls spoil those.

There are two kinds. The **fast** tactics take the whole turn with the best score. The **full** ones take up to eight of the best whole turns and play each of them forward for two rounds, 40 times, on a small board of their own (`src/ai/ahead.js`). That board holds only what the side has seen, and has its own dice, so the fight's dice never change. It is simpler than the real rules: walls, cover and Opportunity Attacks count when the turns are first scored, and not on the board. Reactions such as Hagstone are weighed the same way (`src/ai/react.js`).

`src/ai/arcane.js` has what the Sorcerer and the Wizard do to their spells: which Metamagic goes with one, whom Sculpt Spells spares, when to overchannel, and when Innate Sorcery and Dragon Wings are worth a Bonus Action. `test/ai/higher-spells.rules.js` has their test positions.

`src/ai/holy.js` has what the Cleric and the Paladin do besides their attacks and spells: Holy Nimbus, a steed's own action, where an Aura of Protection does the most good, and whom to attack instead of someone in Sanctuary. `test/ai/holy.rules.js` has their test positions.

`src/ai/highest.js` has the tactics for the spells of levels 6 to 9 that aren't weighed like others: leaving a lost fight with a Teleport, what to do in stopped time, how to get out of a Maze or a dance, and whose body to take with Magic Jar. `test/ai/highest-spells.rules.js` has their test positions.

An area of effect is placed where it catches the most enemies and spares friends, also those at 0 Hit Points. Giving up Concentration costs what it still keeps up, such as the turns of whoever Hold Person holds. Parry and Uncanny Dodge are kept when someone worse is about to attack.

`src/ai/legendary.js` picks a Legendary Action after someone else's turn, as often as it is worth a use, and says where a gold dragon puts back whom it banished. `test/ai/legendary.rules.js` has its test positions.

`src/ai/items.js` has the tactics of magic items that aren't weighed like a spell or an attack: when to call back the snake of a Staff of the Python, and where the Ploughwife's Share cuts its furrow. What a charge or a scroll costs is in `price` in `score.js`. `test/ai/items.rules.js` has their test positions.

`src/ai/arbanis.js` has when the witch uses a charm, and what the spells outside the SRD are worth. `test/ai/arbanis.rules.js` has its test positions and whole fights.

`src/ai/brews.js` has when a witch throws a Smoke Pot and who gets a Fleetfoot Tonic. Smoke is worth what it takes from the enemies (their Advantage, spells that need a target in sight, Opportunity Attacks) less what it takes from her own side. The tonic is for someone who could then strike a turn sooner, keep out of reach, or get away. `test/ai/brews.rules.js` has their test positions.

`src/ai/martial.js` has what the Barbarian, Fighter, Monk and Rogue do: when to rage, attack recklessly or aim, and which Cunning Strike, Brutal Strike or mastery property goes with an attack. `test/ai/martial.rules.js` has their test positions.

`test/ai/positions.js` has positions with one best move, and `test/ai/planning.rules.js` lists the ones that are missed.

A profile's rules can also cast a spell that lasts for hours, such as Mage Armor, with `"if": "before-fight"`. `createFight` casts it before Initiative and takes the slot. The same goes for Find Steed, Animate Dead, Glyph of Warding and Magic Circle, which are only cast before a fight. A Paladin of level 5 or higher has Find Steed once a day without a slot. Prayer of Healing is cast between the fights of a day (`src/rules/rest.js`).

A profile says how a creature likes to fight. Name one in a setup for a side or for one member. These are ready in `profiles`:

| Profile | How it fights |
| --- | --- |
| `mindless-undead` | Goes straight for the nearest, whatever the danger |
| `wolf-pack` | All go for the same one, the weakest if they can |
| `disciplined-soldiers` | Stay together, share a target and avoid danger |
| `cowardly-raiders` | Keep away, and run off the map when badly hurt or when their leader falls |
| `cunning-mastermind` | Goes for spellcasters and the most dangerous, uses its best spells, and leaves when it is losing |
| `steadfast-guardian` | The same, but stays to the end: a boss in its lair, or one that guards something |
| `proud-dragon` | Breathes on as many as it can, goes for the most dangerous, and flies off when it is nearly beaten |
| `cruel-fiend` | Finishes off the wounded, and never runs, because most fiends get a new body at home |
| `rampaging-titan` | Goes straight for the nearest and spends everything (the Tarrasque) |
| `eager-raiders` | Charge the nearest and gang up |
| `veteran-duelist`, `raging-berserker`, `walking-armor`, `hit-and-run-goblins`, `road-ambushers`, `road-toughs` | The enemies of the playtest fights |
| `careful-party`, `careful-halvard`, `careful-thalion`, `careful-karzith`, `careful-ailsa` | The party, as the tactics notes say |
| `front-line`, `archer`, `careful-caster`, `careful-healer` | Ready-made characters, by class |
| `killer-ailsa`, `controller-ailsa`, `healer-ailsa` | Other ways to play Ailsa: for the kill, to hold everyone still, or to look after the party |
| `crann` | Goes for whoever is under a witch's curse. Crann and every other witch's familiar have it unless a setup says otherwise |
| `careful-comparison-cleric`, `careful-comparison-druid`, `careful-comparison-wizard` | The three comparison characters, with careful play like the witch's |

A quick fight gives each creature one of these by its kind (`tacticsOf` in `src/run/quick.js`), and a boss put in its lair becomes a `steadfast-guardian` (P34). Enemies don't spend the first round on someone tiny who looks harmless, such as Crann, until that one has done real damage. Nobody but the mindless walks away from a free hit without a good reason. A boss spends Legendary Resistance on what would take its turns, end a spell it needs or drop it, and lets small damage and a fall pass (`src/ai/boss.js`). A clever one doesn't run from enemies who are about to fall.

A profile can leave settings out. The words that `target` and `rules` may use are in `src/ai/profile.js`, and `sim check` names any it doesn't know. `ruthless: true` lets a creature attack someone who is already down.

`test/ai/class-positions.js` has positions with one clearly best move for each class, at levels 5 to 17, in the same form as `positions.js` (P28). What a side learns from a fight goes further since then: it counts which saves an enemy makes and fails with each ability, knows a creature that gets up again at 0 Hit Points unless fire or acid stops it, and applies what one creature has shown to others that are plainly of the same kind. It also guesses that a creature that isn't Humanoid minds the acid, cold, fire or lightning it deals itself less than others do, until that damage has once got through in full. Whoever has sent away the last enemies with Concentration, as with Banishment, ends it once there is nothing left to get ready (SRD page 179), unless they would stay away for good. When two casters each hold one, only the first lets go. `test/ai/stalemates.rules.js` has the fights that once stood still: when everyone left is asleep, charmed or laughing, the side goes for one of them and lets the others be, and a flyer comes down when nobody else fights.

`npm run tactics:speed` times 100 fights with each kind of tactics on both sides. `node test/ai/speed.js 20 4 full 11` times a whole party of level 11 instead, or of level 5 or 17.

## The official comparison

`npm run official` plays every run of the stage 1 comparison: the five playtest fights and the long day, 1,000 times each, with every way to play Ailsa and the three comparison characters in her seat, and with the healing rule on and off. It takes most of a day on 4 cores. It skips what is finished, so it can be stopped and started again. `npm run official -- --only core` plays only the runs whose names start with "core", and `npm run official -- --report` judges the finished ones by the limits in D49. The runs are in `results/official`, so `sim ask core-careful-on-the-crowd --results results/official` works on them.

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
