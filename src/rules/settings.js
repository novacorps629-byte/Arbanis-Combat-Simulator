// The settings of a fight: rules the SRD leaves open, and Allen's rulings. Each one names the
// ruling or the question it comes from, and the first value is the one used unless changed.

import { gridSettings } from '../core/grid.js';

const yesNo = (value) => typeof value === 'boolean';
/** The ids of creatures in the fight, as a list or with commas between them. */
const someone = (value) => typeof value === 'string' || (Array.isArray(value) && value.every((id) => typeof id === 'string'));
export const listed = (value) => (typeof value === 'string' ? value.split(',').map((id) => id.trim()).filter(Boolean) : value);
const SETTINGS = {
  // D16: identical creatures share one Initiative roll in the SRD (page 13), but not here.
  'initiative.groups': { value: false, isRight: yesNo },
  // D17: after this many rounds the fight is a draw.
  'limits.maxRounds': { value: 30, isRight: (value) => Number.isInteger(value) && value > 0 },
  // D15: whether anyone may attack a creature at 0 Hit Points.
  attackDowned: { value: false, isRight: yesNo },
  // D32: "two Greatsword or Heavy Crossbow attacks" means the same weapon twice, or a mix.
  'multiattack.either': { value: 'same', isRight: (value) => ['same', 'mixed'].includes(value) },
  // D36: whether the Goblin Boss chooses to redirect an attack before its roll, or once it hits.
  'redirect.timing': { value: 'before_roll', isRight: (value) => ['before_roll', 'after_hit'].includes(value) },
  // D41: a creature told to "Drop" by Command has empty hands until its next turn, when it picks
  // weapons up as hands.js says. 'at_once' leaves only the end of its turn.
  'command.drop': { value: 'next_turn', isRight: (value) => ['next_turn', 'at_once'].includes(value) },
  // D65: how near someone must be to stabilize a dying creature with the Help action.
  'firstAid.feet': { value: 5, isRight: (value) => Number.isInteger(value) && value >= 5 },
  // D59: a stat block's creature that readies an attack makes all of its Multiattack, or 'one' attack.
  'ready.attacks': { value: 'multiattack', isRight: (value) => ['multiattack', 'one'].includes(value) },
  // D58: the first weapon a character uses in a fight was in its hands already, or its hands are
  // 'empty' and it has to draw one.
  'hands.start': { value: 'first_weapon', isRight: (value) => ['first_weapon', 'empty'].includes(value) },
  // D93: Frightened counts while nothing on the map blocks the 'line' to the source of fear, also when
  // it is Invisible, or only while the source is 'seen'.
  'frightened.sight': { value: 'line', isRight: (value) => ['seen', 'line'].includes(value) },
  // D92: whether Blinded still changes the attack rolls of and against someone with Blindsight.
  'blindsight.blinded': { value: 'counts', isRight: (value) => ['counts', 'ignores_blinded'].includes(value) },
  // D68: whether the extra movement of a Dash with a Fly, Climb or Swim Speed is for 'any' movement,
  // or for its 'own' speed only.
  'dash.special': { value: 'any', isRight: (value) => ['any', 'own'].includes(value) },
  // D231: whether whoever swims in deep water fights 'underwater' (page 16), or at the 'surface', where
  // nothing changes.
  'water.swimmers': { value: 'underwater', isRight: (value) => ['underwater', 'surface'].includes(value) },
  // D235: whether whoever falls on someone lands in the 'same' space, where whoever ends a turn is Prone
  // unless it is Tiny or the larger one (page 14), or in the 'nearest' free one.
  'falling.lands': { value: 'same', isRight: (value) => ['same', 'nearest'].includes(value) },
  // D94: whether someone with a weapon that reaches 10 feet can make an Opportunity Attack only when
  // a creature leaves its 'longest' reach, or also when it leaves the 5 feet of 'each' shorter one.
  'opportunity.reach': { value: 'longest', isRight: (value) => ['longest', 'each'].includes(value) },
  // D22: a witch's familiar acts right after her, or on its own Initiative.
  'familiar.initiative': { value: 'after_witch', isRight: (value) => ['after_witch', 'own'].includes(value) },
  // Q46: whether someone who could cast Counterspell knows which spell it would stop.
  'counterspell.knows': { value: 'unknown', isRight: (value) => ['unknown', 'known'].includes(value) },
  // Q47: whether Dispel Magic ends a spell on its target alone, or on everyone it is on.
  'dispel.ends': { value: 'target', isRight: (value) => ['target', 'everywhere'].includes(value) },
  // Stand Between of the Fallen Spire, when its paladin is a target of the same effect: 'never', or
  // 'unaffected' for as long as the paladin's own save hasn't failed.
  'standBetween.alsoTarget': { value: 'never', isRight: (value) => ['never', 'unaffected'].includes(value) },
  // D134: whom a Shield Guardian is bound to: the first ally on its side wears the amulet, or nobody.
  'guardian.amulet': { value: 'first_ally', isRight: (value) => ['first_ally', 'nobody'].includes(value) },
  // D135: whether a Mimic starts as the 'object' it looks like, so that whoever touches it sticks.
  'mimic.form': { value: 'object', isRight: (value) => ['object', 'own_form'].includes(value) },
  // D190: whether a lycanthrope starts a fight in its 'own' humanoid form, or in the hybrid form for 'fighting'.
  'shapes.start': { value: 'own', isRight: (value) => ['own', 'fighting'].includes(value) },
  // D191: what spell a Shield Guardian starts a fight with: the 'best' one its amulet's wearer could have
  // stored on an earlier day, or 'nothing'.
  'guardian.stores': { value: 'best', isRight: (value) => ['best', 'nothing'].includes(value) },
  // D136: whether a 'melee_hit' with a Piercing weapon goes through an Incapacitated vampire's heart.
  'vampire.stake': { value: 'melee_hit', isRight: (value) => ['melee_hit', 'never'].includes(value) },
  // D149: whether the halves of a Black Pudding or Ochre Jelly that splits have 'half' of its Hit Points as
  // their maximum, or its 'whole' maximum.
  'split.maximum': { value: 'half', isRight: (value) => ['half', 'whole'].includes(value) },
  // D150: whether whoever "is suffocating", inside a Gelatinous Cube for example, gains 1 Exhaustion level at
  // the end of each of its turns 'at_once', or first 'holds_breath' for some minutes (page 189).
  'suffocating.starts': { value: 'at_once', isRight: (value) => ['at_once', 'holds_breath'].includes(value) },
  // Q58: the Challenge Rating that Polymorph goes by for a creature that has none, nor a level, such as
  // a Giant Insect: 'zero', or the level of the spell that called it.
  'polymorph.unrated': { value: 'zero', isRight: (value) => ['zero', 'spell_level'].includes(value) },
  // D100: a Swarm of Insects climbs or flies, "GM's choice" (page 361).
  'insects.speed': { value: 'climb', isRight: (value) => ['climb', 'fly'].includes(value) },
  // The Half-Dragon's Draconic Origin, "GM's choice" (page 297): what its data says, or another type.
  'halfDragon.origin': { value: 'as_written', isRight: (value) => ['as_written', 'acid', 'cold', 'fire', 'lightning', 'poison'].includes(value) },
  // D90: whether whoever casts an image, such as Silent Image, sees through it from the start.
  'images.caster': { value: 'knows', isRight: (value) => ['knows', 'fooled'].includes(value) },
  // D91: a Gust of Wind that is turned makes those it now blows on save at the end of their turn, or
  // 'at_once' as well.
  'wind.turned': { value: 'end_of_turn', isRight: (value) => ['end_of_turn', 'at_once'].includes(value) },
  // D132: whether a side has 'lost' once everyone of it who still stands is dominated by the other, or
  // the fight goes on until the spell ends.
  'dominated.alone': { value: 'lost', isRight: (value) => ['lost', 'fights_on'].includes(value) },
  // D143: whether Empowered Words raises 'all' the spells of a Warrior of the Weird Sisterhood, who has
  // to be heard for them, or only the 'first' three, from Weird Words itself.
  'weirdWords.covers': { value: 'all', isRight: (value) => ['all', 'first'].includes(value) },
  // D196: whether a charm that answers damage to someone "at or below half" or "below one-quarter" of its Hit
  // Points (Corn Dolly, Rekindling) goes by what it had 'before_damage', or has 'after_damage'.
  'charms.hurt': { value: 'before_damage', isRight: (value) => ['before_damage', 'after_damage'].includes(value) },
  // D195: whether a Corn Dolly keeps someone up 'until_her_turn' starts again, or only for 'that_damage'.
  'cornDolly.lasts': { value: 'until_her_turn', isRight: (value) => ['until_her_turn', 'that_damage'].includes(value) },
  // D228: who can open a closed door: those 'able' to, by their body and their wits (doors.js), or 'anyone'.
  'doors.who': { value: 'able', isRight: (value) => ['able', 'anyone'].includes(value) },
  // P38: whether a Stara Kru company fights in sight of its banner, 'flying' within 60 feet of all of them,
  // or has 'none' there. Nobody can take or burn it.
  'company.banner': { value: 'none', isRight: (value) => ['none', 'flying'].includes(value) },
  // P38: whether an archmage who can do more at home is there ('home'), or 'away' from it.
  'archmage.home': { value: 'away', isRight: (value) => ['away', 'home'].includes(value) },
  // P38: whether the enemies of a creature with a Weak Spot know its secret ('known'), or not ('secret').
  'weakSpot.known': { value: 'secret', isRight: (value) => ['secret', 'known'].includes(value) },
  // P38: whom an old vampire has marked before the fight, who has sworn to a dying dragon to leave, and
  // whom a false face doesn't fool: the ids of creatures, with commas between them.
  'vampire.marked': { value: [], isRight: someone },
  'dragon.sworn': { value: [], isRight: someone },
  'falseFace.immune': { value: [], isRight: someone },
  // P38: whether the Undead Champion fights at 'home', or 'away', where his Radiant damage is Necrotic.
  'champion.home': { value: 'home', isRight: (value) => ['home', 'away'].includes(value) },
  // P38: what was done against the Whisperer before the fight: up to 6 fewer uses of Legendary Resistance,
  // whether it is still fed, and whether it still has its false face.
  'whisperer.fewer': { value: 0, isRight: (value) => Number.isInteger(value) && value >= 0 && value <= 6 },
  'whisperer.fed': { value: true, isRight: yesNo },
  'whisperer.face': { value: true, isRight: yesNo },
  // P38: who has slept within hearing of the Deep Mother's hum, by how far it has gone: the ids of
  // creatures, with commas between them. All of them have Disadvantage against her Hum, and her brood
  // notices the last two also when they stay still.
  'hum.dreaming': { value: [], isRight: someone },
  'hum.humming': { value: [], isRight: someone },
  'hum.answering': { value: [], isRight: someone },
  // Q66: whose spells are arcane magic, the only ones that a Spellwise's Interrupting Strike stops. A
  // monster's are when it casts them with Intelligence or Charisma and isn't a Celestial. These name
  // creatures that go the other way: their ids, with commas between them.
  'spellwise.arcane': { value: [], isRight: someone },
  'spellwise.notArcane': { value: [], isRight: someone },
  // D38: whether the tactics can tell roughly how dangerous an enemy is by looking at it.
  'tactics.looks': { value: 'rough', isRight: (value) => ['rough', 'nothing'].includes(value) },
  // D9: a run of at most this many fights looks ahead, and a larger one uses the fast tactics.
  'tactics.fullUpTo': { value: 100, isRight: (value) => Number.isInteger(value) && value >= 0 },
};

/** The settings in full, with any changes given. The grid's own settings go in `grid`. */
export function fightSettings(changes = {}) {
  const settings = Object.fromEntries(Object.entries(SETTINGS).map(([name, { value }]) => [name, value]));
  const grid = {};
  for (const [name, value] of Object.entries(changes)) {
    if (!Object.hasOwn(SETTINGS, name)) {
      grid[name] = value;
      continue;
    }
    if (!SETTINGS[name].isRight(value)) throw new Error(`The setting "${name}" can't be ${JSON.stringify(value)}.`);
    settings[name] = value;
  }
  return { ...settings, grid: gridSettings(grid) };
}
