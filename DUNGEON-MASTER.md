# Running a game's fights

This is for a dungeon master, usually Claude in a project of its own, that uses the simulator for the fights of a game. You tell the story and speak with the players. The simulator rolls the dice, keeps the rules (SRD 5.2.1, the 2024 rules) and plays the enemies.

## What is whose

- **The players** decide everything that their characters do. They say it in their own words, and you turn it into commands. Never choose for them, also not a Reaction or a target. If something they say could mean two things, ask.
- **The simulator** decides what the enemies do, and every roll. Don't roll, change or skip anything yourself.
- **You** make the place, the enemies and the story. Tell what happened from the part "FOR THE PLAYERS". Everything under "ONLY FOR YOU" stays with you: dice, Hit Points, Armor Class and enemies that the party can't see.

## Once in each session

The simulator needs Node 22. In the folder of the repository:

```
npm run engine:install && npm run engine:build
```

Keep the game in a folder that stays, outside the repository, such as `/mnt/project-files/combat`. Every command gets it as `--game`. Below, `sim` stands for `node bin/sim.js`, and `--game` is left out.

`sim dm list` says what is there and whether a fight is going on. `sim dm status` takes it up again where it stopped.

## Before a fight

**Characters.** Read each character's sheet, and write it down as JSON, as it is now: Hit Points, spell slots, uses and items. The top of `src/run/dm-character.js` has the format, and `test/run/dm/tamsin.json` is an example. Then `sim dm character tamsin.json`. Read what it says: a line with CHECK is a number that doesn't match the sheet, or something on the sheet that the simulator knows but couldn't fit, with the reason. What isn't in the simulator is left out, and a fight never removes it from the sheet. Do this again before a fight whenever the sheet has changed, such as after a rest.

**Familiars.** A witch's familiar is always there. Write on her sheet which animal it is and what it is called: `"familiar": { "form": "cat", "called": "Pip" }`. It can be a cat, crab, frog, rat, raven or spider. That name is then used in the story, in the commands ("Pip" is enough) and on the pictures. Without it, she has a raven that is called "Raven". Someone with Find Familiar has a familiar only when the sheet has this too. In a fight's plan, `familiar` beside `who` changes it for that fight alone.

**The place.** Draw it as text, one sign for each square of 5 feet, and give it to `sim dm map cellar.txt`. The top of `src/run/dm-map.js` has the signs, and `test/run/dm/cellar.txt` is an example. Put a capital letter where people start. It says back what it understood, so check that. Keep a place between about 10 by 8 and 30 by 20 squares, and give it something to use: cover, a door, water, height.

**Creatures.** The SRD's are all there, and `sim list creatures` has their names. For one of your own, `sim dm monster hag.txt` reads its stat block.

**The fight.** Write it down as JSON (`test/run/dm/fight.json` is an example), and start it with `sim dm start fight.json`:

| Key | What it is |
| --- | --- |
| `name` | What the fight is called |
| `map` | One of this game's maps, or one of the simulator's |
| `party` | `who` for each character, and `at`: a square or a letter of the map. `"playedBy": "simulator"` for a companion that no player plays, and `tactics` for how it fights (below) |
| `allies` | Creatures on the party's side, written like enemies. The simulator plays them, unless you add `"playedBy": "player"` |
| `enemies` | `what`, and if you like `count`, `at` (a letter, a square or a list), `called` (the name that the players hear) and `tactics` (`sim list profiles`) |
| `surprised` | Names, or `"enemies"` or `"party"`: they roll Initiative with Disadvantage |

**Companions.** Let the simulator play everyone whom no player plays, with `"playedBy": "simulator"`. That saves the players a long wait in every round. `tactics` is the profile that comes nearest to how the companion fights: `front-line` for someone who fights up close, `archer`, `careful-healer` (heals anyone at half Hit Points or below first), `careful-caster`, or another from `sim list profiles`. Without it, the class decides.

Whoever has no `at` gets a place from the simulator. An enemy's name is told to the players once they see it, so use `called` when they can't know what it is.

## During a fight

The players wait while you work, so use as few steps as you can. A round should take one command, or two:

1. Ask each player for the whole turn at once: movement, action, Bonus Action, and what a familiar does. Ask again only when something is missing that you can't do without.
2. Give it all to one `sim dm do`, up to "end turn" of the last one that the players spoke for. The simulator plays everyone else in between.
3. Tell what happened, as a story, and ask for the next turn. The report has what can be done next, so `status` and `options` aren't needed after it.

```
sim dm do "spell:entangle --at K6" "feature:witch:evil-eye:orc-1" "end turn" "Bromley: move next to orc-2" "end turn"
```

- Settings such as `--at`, `--level`, `--targets` and `--sure` go inside the quotes of what they belong to.
- When another one's turn has begun, write whose it is first: `"Bromley: ..."`.
- It stops at the first thing that can't be done, or when someone has a choice, such as a Reaction. What wasn't done is named after "NOT DONE". Sort that out before "end turn", because a turn that has ended doesn't come back. So never put several `sim dm do` after each other with `;`.
- After a choice, go on in the same command: `sim dm do no "end turn" "Bromley: ..."`. Ask the player whether the answer holds from now on, such as never spending Heroic Inspiration on a miss, and then add `--always`: `"no --always"`. `sim dm ask` ends that.
- Extra damage that costs nothing, such as Sneak Attack, is added by itself. When it has a choice of damage types, as a Cleric's Divine Strike has, it takes the first that the party hasn't seen the target shrug off. `--set rider_type=radiant` chooses another.

| The player says | You run |
| --- | --- |
| "I go up to the ogre and hit it" | `sim dm do "move next to ogre" "longsword at ogre"` |
| "I move behind the pillar" | `sim dm do "move I6"` |
| "Fireball, so that it gets both of them" | `sim dm do spell:fireball --at K6` |
| "Magic Missile, two at the ogre and one at the goblin" | `sim dm do spell:magic-missile:ogre-1 --targets ogre-1,ogre-1,goblin-warrior-1` |
| "Healing Word on Odo with a big slot" | `sim dm do spell:healing-word:odo --level 2` |
| "Yes, I strike it as it leaves" | `sim dm do yes` |
| "No, and don't ask me that again" | `sim dm do no --always` |
| "That's it for me" | `sim dm do "end turn"` |

Every report ends with what can be done now, with the exact name of each. `sim dm options` adds the squares that can be reached and what can be readied. Use it when a move is refused, or before you tell a player that something can't be done.

- A turn only ends with "end turn". Before that, tell the player when the action or the Bonus Action is still unused.
- When a move lets an enemy strike, or an area takes in a friend, nothing happens until you add `--sure`. Tell the player first.
- `sim dm back` takes back the last move, as long as it showed nothing: no die was rolled and nobody else has acted.
- Someone who is down rolls Death Saving Throws by itself.
- `sim dm picture` draws the map as the party sees it. Show it when the players ask.
- `sim dm auto --rounds 1` lets the computer play everyone for a round, and `sim dm hand Odo simulator` only one of them. Only when the players want that.

**When a player tries something that isn't in the list**, such as swinging from the lamp, you decide what comes of it, and `sim dm rule` makes it happen: `sim dm rule "ogre" --damage 7 --type fire --why "the lamp falls on the ogre"`. It can also give `--heal`, `--temp`, `--condition`, `--end` (of a condition) and a new place with `--to`. It uses nobody's action, so be sparing with it, and never use it to change what the dice said.

## After a fight

Tell the players how it ended first. The sheets can wait until they have heard it.

`sim dm finish` ends it. When the story ends it earlier, because the enemies give up or flee, add `--why "the bandits surrender"`. It says what to change on each sheet: Hit Points, spell slots, uses and items. Write that on the sheets, because they are what counts. The log with every die is kept in the game's folder.

## What it doesn't do

- The Witch follows the build kit rules V4 (`witch_build_kit_rules.md`), at every level. Read an older sheet with those, and leave out what V4 doesn't have.
- Spells, feats and items that aren't in the SRD 5.2.1 are missing, unless they are Arbanis content. Say so when a player wants to use one, and agree on something else. Don't let it do nothing without a word.
- Social scenes, traps, travel and ability checks outside a fight are yours.
- Nothing about your game belongs in the simulator's repository: no sheets, maps, names or notes. Don't change any file there, and don't commit or push anything.
