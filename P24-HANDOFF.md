# P24, Wizard and Sorcerer part two: unfinished, handed over 2026-12-24

Delete this file before the pull request. Branch `claude/project-thread-a1uuru`. No pull request yet.
The branch is `main` at 33eb6a9 (0.24.0) + P22's branch at 298c533 (not merged into `main` at the time)
+ P24's own work. If P22 is merged first, merge `main` in. P25 (`claude/project-thread-fi65fa`)
isn't in here, and will conflict in `engine/src/services/encounter.ts` and `engine/src/models`.

## Written in the engine, without tests of its own yet
- Metamagic: Empowered and Seeking Spell as choices after a roll (`empowered_spell`, `seeking_spell`),
  a second option with `metamagic_more` (Sorcery Incarnate), a free one each turn (Arcane Apotheosis),
  Extended Spell doubles the duration.
- Overchannel (`overchannel` on a cast): highest dice, then the Necrotic damage that nothing lessens.
- Features as data: Innate Sorcery and Sorcery Incarnate, Dragon Wings (also for 3 points), Dragon
  Companion (`free`, and `unbound` for no Concentration), Spell Mastery and Signature Spells (`free`,
  with `casts.chosen`), Sorcerous Restoration (`recover_points` on a Short Rest).

## Still to do
1. `src/log/events.js`: write the note kind `empowered`. `src/ai/react.js` (`afterRoll`): answers for
   `empowered_spell` (`about.amount` is the gain) and `seeking_spell`.
2. `src/rules/fight.js`, `ALLOWED.cast`: add `metamagic_more`, `overchannel`, `unbound`. Offer them,
   `metamagic` and `sculpt`: Quickened copies as Bonus Action entries in `listedFor()`, the others in
   `choose`. `src/rules/rest.js`: use `recover_points`. `playedSheet` in `play.ts`: check its key.
3. Heightened Spell should also give Disadvantage on the target's repeated saves (SRD p. 67), such as
   with a flag on `repeat_save` that `repeatSaves` and `repeatMarkSaves` read.
4. The 33 spells below: none is started. Then the tactics, tests, fights at levels 5, 11, 17 and 20
   (Evoker, Draconic Sorcerer), `content/srd/coverage.json`, README, a P24 section in
   `engine/OUR-COPY.md`, the versions (package.json, `content/srd/pack.json`), Rulings.

## The spells, with SRD pages and the plan for each
Put mechanics in `content/srd/patches.json`. Names in `code` are fields that exist already (P22, P23).
- Fly 133: `speeds: {fly: 60}`, one more target a level. Stoneskin 165: `resists`, `consumes` diamond dust.
- Greater Invisibility 137: `grants` without `ends_on_acting`. Charm Monster 114: as Charm Person, any type.
- Blight 113: Plants fail automatically. Vitriolic Sphere 172: `later_damage` 5d4 after a failed save.
- Ice Storm 141: Difficult Terrain until the end of the caster's next turn.
- Hypnotic Pattern 141: Charmed, Incapacitated, Speed 0 (`tied`), ends on damage, `wakes`; it must be seen.
- Sleet Storm 163, Stinking Cloud 165, Cloudkill 116: zones with `obscures: heavy`; Cloudkill drifts 10 ft
  away from its caster at the start of the caster's turns.
- Vampiric Touch 171: P25's `again`, heals half. Fire Shield 132: warm or chill `forms`, 2d8 back in melee.
- Fear 130: drops what is held, then Dashes away each turn (see `src/handlers/command.js`), saves at the
  end of its turn only without line of sight. Confusion 117: d10 table at the start of each turn, no
  Reactions or Bonus Actions. Phantasmal Killer 152: damage and a save at the end of each turn.
- Conjure Minor Elementals 118: Emanation, +2d8 on hits in it. Conjure Elemental 118: point zone, 8d8 and
  Restrained. Faithful Hound 129: bites within 5 ft at the start of the caster's turns.
- Dimension Door 123: 500 ft without sight, one willing creature along, 4d6 Force if occupied.
- Dominate Beast 125, Dominate Person 126: `side` changes while Charmed, a new save on damage.
- Resilient Sphere 158: nothing passes in or out. Gaseous Form 134. Blink 113 (P22's `away`).
- Phantom Steed 152 (P22's `rides`), before a fight. Major Image 147: as Silent Image, `longer` from slot 4.
- Animate Objects 108, Summon Dragon 166: the engine has the forms; use P25's summoning in a fight.
- Arcane Hand 110, Mislead 150, Modify Memory 150, Passwall 151 (opens a wall on the map).

Compulsion is P26's, Polymorph and the Druid's shared spells already built are P25's, and everything on
the Cleric and Paladin lists is P22's. P25 has confirmed that all 33 above are P24's.

A question to write in Rulings when Dominate is built: whether a side whose only creatures left are
dominated has lost.
