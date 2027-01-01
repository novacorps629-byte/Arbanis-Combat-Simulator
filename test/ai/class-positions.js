// Positions with one move that is clearly the best, for every class, at levels 3 to 17 (P28). They
// have the same shape as those in positions.js, with the class that chooses as `class`. Both kinds
// of tactics are asked for each of them (class-positions.rules.js), and what they get wrong is listed there.

import { content } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';

const did = (id) => ({ ids }) => ids.some((x) => x.startsWith(id));
const never = (id) => ({ ids }) => !ids.some((x) => x.includes(id));
const both = (...tests) => (turn) => tests.every((test) => test(turn));
const hit = (target) => ({ done }) => done.some((x) => x.kind === 'attack' && x.target === target);
/** The first of its attacks and spells with a target. */
const attacksFirst = (id) => ({ done }) => done.find(({ kind, target }) => target && ['attack', 'spell'].includes(kind))?.target === id;
/** Whoever is down gets Hit Points, and there is still an action left for something else. */
const wakes = (id) => ({ events }) => events.some(({ type, who, change, from }) => type === 'hp' && who === id && change === 'healing' && from === 0);
/** How many of the other side a spell with an area made roll a save. */
const caught = (least) => ({ done, events }) => done.some(({ action }) => action.area && action.slot_level) && new Set(events.filter(({ type }) => type === 'save').map(({ who }) => who)).size >= least;

/** Nobody of the other side stands beside it at the end of its turn. */
const keepsAway = ({ state }) => {
  const { combatants } = state.encounter;
  const [me] = combatants;
  return combatants.filter(({ side, position }) => side === 'right' && position)
    .every(({ position: { x, y } }) => Math.max(x - me.position.x, me.position.x - x - 1, y - me.position.y, me.position.y - y - 1) > 1);
};
/** No spell with a slot above this level. */
const slotsUpTo = (most) => ({ done }) => done.every(({ action }) => !(action.slot_level > most));

const sheet = (copy, id) => copy.characters[id].state;
const down = (copy, id) => {
  sheet(copy, id).hp.current = 0;
  sheet(copy, id).conditions = ['unconscious', 'prone'];
};
const hurt = (copy, id, now) => { sheet(copy, id).hp.current = now; };
/** What the left side has seen of an enemy so far. */
const seen = (copy, id, what) => {
  copy.learnt.left[id] = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [], saves: {}, ...what };
};
const wounded = (copy, get, id, now, max) => {
  get(id).hp = now;
  seen(copy, id, { damage: max - now, bloodiedAt: Math.ceil(max / 2) });
};
/** An enemy that a spell of one of the left side holds: asleep, or laughing. */
const held = (copy, get, id, by, label, conditions, more) => {
  get(id).conditions = [...conditions];
  for (const condition of conditions) copy.encounter.effects.push({ id: `effect-held-${condition}`, target: id, source: by, label, condition, level: 1, concentration: false, ends: null, escape_dc: null, escape_skill: null, ends_on: [], repeat_save: null, ...more });
};
const noSlots = (copy, id) => {
  const state = sheet(copy, id);
  state.spell_slots_spent = [4, 3, 3, 3, 3, 2, 2, 1, 1];
  state.pact_slots_spent = 4;
};
/** A hero with these spells prepared for certain, in the place of the first ones that fill up the list. */
const prepares = (id, classId, ...spells) => {
  const build = structuredClone(content.characters.get(id));
  const key = `class:${classId}#prepared`;
  const list = build.choices[key];
  build.choices[key] = [...spells, ...list.filter((spell) => !spells.includes(spell))].slice(0, list.length);
  content.characters.set(id, build);
  return id;
};
const regrows = { amount: 15, stoppedBy: ['acid', 'fire'], max: 94 };

const barbarian = (level) => hero('barbarian', level, { wanted: ['path-of-the-berserker'], name: `p-barbarian-${level}` });
const bard = (level) => hero('bard', level, { wanted: ['college-of-lore', 'healing-word', 'hypnotic-pattern', 'hold-monster', 'vicious-mockery', 'hideous-laughter'], name: `p-bard-${level}` });
const cleric = (level) => hero('cleric', level, { wanted: ['life-domain', 'healing-word', 'mass-healing-word', 'spirit-guardians', 'banishment', 'sacred-flame', 'guiding-bolt'], name: `p-cleric-${level}` });
const druid = (level) => hero('druid', level, { wanted: ['circle-of-the-land', 'entangle', 'healing-word', 'produce-flame', 'moonbeam', 'call-lightning'], name: `p-druid-${level}` });
const fighter = (level) => hero('fighter', level, { wanted: ['champion', 'greatsword', 'longbow'], name: `p-fighter-${level}` });
const monk = (level) => hero('monk', level, { wanted: ['warrior-of-the-open-hand'], name: `p-monk-${level}` });
const paladin = (level) => hero('paladin', level, { wanted: ['oath-of-devotion', 'divine-smite', 'magic-weapon', 'command', 'bless'], name: `p-paladin-${level}` });
const ranger = (level) => hero('ranger', level, { wanted: ['hunter', 'longbow', 'hunters-mark', 'entangle', 'magic-weapon', 'archery'], name: `p-ranger-${level}` });
const rogue = (level) => hero('rogue', level, { wanted: ['thief', 'shortbow'], name: `p-rogue-${level}` });
const lightCleric = hero('cleric', 17, { wanted: ['light-domain', 'healing-word', 'sacred-flame', 'banishment', 'guiding-bolt'], name: 'p-light-cleric-17' });
const sorcerer = (level) => hero('sorcerer', level, { wanted: ['draconic-sorcery', 'fireball', 'fire-bolt', 'shield', 'hold-person', 'banishment'], name: `p-sorcerer-${level}` });
const aberrant = hero('sorcerer', 6, { wanted: ['aberrant-sorcery', 'fire-bolt'], name: 'p-aberrant-6' });
const abjurer = hero('wizard', 6, { wanted: ['abjurer', 'mage-armor', 'shield', 'burning-hands', 'fire-bolt'], name: 'p-abjurer-6' });
const warlock = (level, ...wanted) => hero('warlock', level, { wanted: ['fiend-patron', 'eldritch-blast', 'agonizing-blast', 'hex', 'poison-spray', 'fireball', 'ascendant-step', ...wanted], name: `p-warlock-${level}` });
const wizard = (level) => prepares(hero('wizard', level, { wanted: ['evoker', 'fire-bolt', 'ray-of-frost', 'mage-armor', 'shield', 'misty-step', 'fireball', 'hold-person', 'banishment', 'cone-of-cold', 'counterspell'], name: `p-wizard-${level}` }),
  'wizard', 'fireball', 'hold-person', 'chromatic-orb', ...(level >= 7 ? ['banishment'] : []), ...(level >= 11 ? ['cone-of-cold'] : []));
const witch = (level) => hero('witch', level, { wanted: ['cauldron-witch', 'evil-eye', 'hideous-laughter', 'hold-person', 'healing-draught'], name: `p-witch-${level}` });
const witchTwo = (level) => hero('witch-2', level, { wanted: ['cauldron-witch-2', 'evil-eye', 'hideous-laughter', 'hold-person', 'healing-draught'], name: `p-witch-2-${level}` });

export const classPositions = [
  {
    class: 'barbarian', says: 'the farther Ogre has hit a little harder: a level 5 Barbarian doesn\'t run past the one beside it',
    left: [`${barbarian(5)} C5`], right: ['ogre D5', 'ogre H5'], as: 'front-line',
    change: (copy) => { copy.encounter.round = 2; seen(copy, 'ogre-1', { dealt: 12, deals: { bludgeoning: 12 } }); seen(copy, 'ogre-2', { dealt: 15, deals: { bludgeoning: 15 } }); },
    best: attacksFirst('ogre-1'),
  },
  {
    class: 'barbarian', says: 'a level 5 Barbarian beside an Ogre rages and swings',
    left: [`${barbarian(5)} C5`, 'guard B5'], right: ['ogre D5', 'ogre H5'], as: {},
    best: both(did('feature:barbarian:rage'), hit('ogre-1')),
  },
  {
    class: 'barbarian', says: 'a level 11 Barbarian finishes the giant with hardly anything left',
    left: [`${barbarian(11)} C5`], right: ['stone-giant D4', 'stone-giant C7'], as: {}, change: (copy, get) => wounded(copy, get, 'stone-giant-2', 6, 126),
    best: attacksFirst('stone-giant-2'),
  },
  {
    class: 'barbarian', says: 'a level 17 Barbarian lets the sleeping giant lie, and strikes the one that is awake',
    left: [`${barbarian(17)} C5`, `${wizard(17)} A5`], right: ['stone-giant D4', 'stone-giant C7'], as: {},
    change: (copy, get) => held(copy, get, 'stone-giant-1', wizard(17), 'Sleep', ['unconscious', 'prone'], { ends_on: ['damage'] }),
    best: attacksFirst('stone-giant-2'),
  },
  {
    class: 'bard', says: 'a level 5 Bard wakes a friend with Healing Word, and still has an action',
    left: [`${bard(5)} C5`, `${fighter(5)} F5`], right: ['ogre G5', 'ogre G7'], as: {}, change: (copy) => down(copy, fighter(5)),
    best: both(wakes(fighter(5)), ({ done }) => done.some(({ cost }) => ['action', 'attack'].includes(cost))),
  },
  {
    class: 'bard', says: 'four Ogres stand together before a level 5 Bard: an area spell for them all',
    left: [`${bard(5)} B5`, `${fighter(5)} D8`], right: ['ogre I4', 'ogre I6', 'ogre K4', 'ogre K6'], as: {},
    best: caught(3),
  },
  {
    class: 'bard', says: 'a level 11 Bard gives Bardic Inspiration to a friend who fights, beside its spell',
    left: [`${bard(11)} B5`, `${fighter(11)} E5`], right: ['fire-giant F5'], as: {},
    best: both(did('feature:bard:bardic-inspiration'), did('spell:')),
  },
  {
    class: 'cleric', says: 'two friends are down: a level 5 Cleric wakes them both at once',
    left: [`${cleric(5)} C5`, `${fighter(5)} F5`, `${rogue(5)} F7`], right: ['ogre H5', 'ogre H7'], as: {}, change: (copy) => { down(copy, fighter(5)); down(copy, rogue(5)); },
    best: both(wakes(fighter(5)), wakes(rogue(5)), slotsUpTo(2)),
  },
  {
    class: 'cleric', says: 'six Skeletons close in on a level 5 Cleric: it turns them, or catches them in an area',
    left: [`${cleric(5)} E5`], right: ['skeleton G4', 'skeleton G5', 'skeleton G6', 'skeleton D3', 'skeleton E3', 'skeleton F3'], as: {},
    best: ({ ids, done }) => ids.some((id) => id.includes('turn-undead')) || done.some(({ action }) => action.area),
  },
  {
    class: 'cleric', says: 'a Fighter is badly hurt: a level 17 Cleric heals with a slot of level 5 at most, and keeps the big ones',
    left: [`${lightCleric} B5`, `${fighter(17)} F6`], right: ['fire-giant H5'], as: 'careful-healer', change: (copy) => { sheet(copy, fighter(17)).hp.current = 35; },
    best: ({ done }) => done.every(({ action }) => !(['healing-word', 'cure-wounds'].includes(action.spell) && action.slot_level > 5)),
  },
  {
    class: 'cleric', says: 'a Balor has shaken off three saves of Charisma: a level 17 Cleric tries something other than Banishment',
    left: [`${cleric(17)} B5`, `${fighter(17)} H5`], right: ['balor I5', 'glabrezu M5'], as: {}, change: (copy) => seen(copy, 'balor', { saves: { cha: 4 } }),
    best: ({ done }) => !done.some(({ id, target }) => id.includes('banishment') && target === 'balor'),
  },
  {
    class: 'druid', says: 'a level 5 Druid lets vines or another area take hold of four Ogres who stand together',
    left: [`${druid(5)} B5`, `${fighter(5)} C8`], right: ['ogre I4', 'ogre I6', 'ogre K4', 'ogre K6'], as: {},
    best: ({ done }) => done.some(({ action }) => action.area),
  },
  {
    class: 'druid', says: 'the Manticore flies: vines on the ground would hold nobody',
    left: [`${druid(5)} B5`], right: ['manticore F5'], as: {}, change: (copy, get) => { get('manticore').altitude = 20; },
    best: both(never('entangle'), ({ done }) => done.some(({ cost }) => cost === 'action')),
  },
  {
    class: 'druid', says: 'a level 11 Druid wakes a friend before it does anything else',
    left: [`${druid(11)} C5`, `${fighter(11)} F5`], right: ['stone-giant H5'], as: {}, change: (copy) => down(copy, fighter(11)),
    best: both(wakes(fighter(11)), slotsUpTo(3)),
  },
  {
    class: 'fighter', says: 'a level 5 Fighter with few Hit Points takes a Second Wind, and attacks twice',
    left: [`${fighter(5)} C5`], right: ['ogre D5'], as: {}, change: (copy) => hurt(copy, fighter(5), 10),
    best: both(did('feature:fighter:second-wind'), ({ done }) => done.filter(({ kind }) => kind === 'attack').length >= 2),
  },
  {
    class: 'fighter', says: 'a level 11 Fighter beside a Fire Giant uses its Action Surge for three more attacks',
    left: [`${fighter(11)} C5`, `${cleric(11)} A5`], right: ['fire-giant D5'], as: {},
    best: both(did('feature:fighter:action-surge'), ({ done }) => done.filter(({ kind }) => kind === 'attack').length >= 5),
  },
  {
    class: 'fighter', says: 'the only enemy left is asleep: a level 5 Fighter strikes it, because waiting wins nothing',
    left: [`${fighter(5)} C5`, `${wizard(5)} A5`], right: ['ogre D5'], as: {}, change: (copy, get) => held(copy, get, 'ogre', wizard(5), 'Sleep', ['unconscious', 'prone'], { ends_on: ['damage'] }),
    best: hit('ogre'),
  },
  {
    class: 'monk', says: 'a level 5 Monk beside a Mage strikes with everything it has',
    left: [`${monk(5)} C5`], right: ['mage D5', 'ogre J8'], as: {},
    best: ({ done }) => done.filter(({ kind, target }) => kind === 'attack' && target === 'mage').length >= 3,
  },
  {
    class: 'monk', says: 'a level 11 Monk goes past the guard to the Mage behind it',
    left: [`${monk(11)} C5`], right: ['guard G5', 'mage I8'], as: 'cunning-mastermind',
    best: ({ done }) => done.some(({ kind, target }) => kind === 'attack' && target === 'mage'),
  },
  {
    class: 'paladin', says: 'a friend beside a level 5 Paladin is down: it wakes them, and still strikes',
    left: [`${paladin(5)} C5`, `${wizard(5)} B5`], right: ['ogre D5'], as: {}, change: (copy) => down(copy, wizard(5)),
    best: both(wakes(wizard(5)), hit('ogre')),
  },
  {
    class: 'paladin', says: 'a level 11 Paladin strikes the giant that a friend\'s spell has paralyzed, and gives it no orders',
    left: [`${paladin(11)} C5`, `${bard(11)} A5`], right: ['fire-giant D5'], as: {},
    change: (copy, get) => held(copy, get, 'fire-giant', bard(11), 'Hold Monster', ['paralyzed']),
    best: both(hit('fire-giant'), never('spell:command')),
  },
  {
    class: 'paladin', says: 'nobody is near a level 11 Paladin whose sword is magic already: it doesn\'t cast Magic Weapon again',
    left: [`${paladin(11)} A1`], right: ['stone-giant R10'], as: {},
    change: (copy) => {
      const id = paladin(11);
      const plain = { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0 };
      copy.encounter.marks.push({ kind: 'modifier', label: 'Magic Weapon', by: id, on: id, ends: null, damage: null, modifier: { ...plain, weapon: { attack: 'Longsword', bonus: 1 } }, level: 2 });
    },
    best: never('spell:magic-weapon'),
  },
  {
    class: 'ranger', says: 'a level 5 Ranger marks the Ogre and shoots it twice from where it is safe',
    left: [`${ranger(5)} B5`, `${fighter(5)} G5`], right: ['ogre H5'], as: {},
    best: both(({ ids }) => ids.some((id) => id.includes('hunters-mark')), ({ done }) => done.filter(({ kind }) => kind === 'attack').length >= 2),
  },
  {
    class: 'ranger', says: 'a level 9 Ranger doesn\'t lay a Hunter\'s Mark and give it up for another spell in the same turn',
    left: [`${ranger(9)} B5`, `${fighter(9)} G5`], right: ['fire-giant H5', 'ogre K4', 'ogre K6', 'ogre M5'], as: 'archer',
    best: ({ ids }) => !(ids.some((id) => id.includes('hunters-mark')) && ids.some((id) => id.startsWith('spell:entangle'))),
  },
  {
    class: 'rogue', says: 'a level 5 Rogue shoots the Ogre that a friend fights, for the Sneak Attack',
    left: [`${rogue(5)} B5`, `${fighter(5)} F5`], right: ['ogre G5', 'ogre G9'], as: {},
    best: ({ events }) => events.some(({ type, who, parts }) => type === 'damage' && who === rogue(5) && parts.length > 1) || events.some(({ type, hit: lands }) => type === 'attack' && !lands),
  },
  {
    class: 'rogue', says: 'a level 5 Rogue on its own aims first, for Advantage and the Sneak Attack',
    left: [`${rogue(5)} B5`], right: ['ogre I5'], as: {},
    best: both(({ ids }) => ids.some((id) => /steady-aim|hide/.test(id)), ({ done }) => done.some(({ kind }) => kind === 'attack')),
  },
  {
    class: 'sorcerer', says: 'a level 5 Sorcerer throws a Fireball at four Ogres who stand together',
    left: [`${sorcerer(5)} B5`], right: ['ogre I4', 'ogre I6', 'ogre K4', 'ogre K6'], as: 'careful-caster',
    best: both(did('spell:fireball'), caught(3), keepsAway),
  },
  {
    class: 'sorcerer', says: 'a level 5 Sorcerer leaves the friends beside them out of its Fireball',
    left: [`${sorcerer(5)} B5`, `${fighter(5)} H5`], right: ['ogre I4', 'ogre I6', 'ogre K4', 'ogre K6'], as: {},
    best: ({ events }) => !events.some(({ type, who }) => type === 'save' && who === fighter(5)),
  },
  {
    class: 'sorcerer', says: 'a level 11 Sorcerer keeps a friend out of the Fireball, however much it wants the Hill Giant beside them dead',
    left: [`${sorcerer(11)} B5`, `${fighter(11)} G5`], right: ['hill-giant H5', 'ogre H8'], as: { target: ['most-dangerous'], focusFire: 1 },
    change: (copy) => { seen(copy, 'hill-giant', { damage: 60, dealt: 40, deals: { bludgeoning: 40 } }); },
    best: ({ events }) => !events.some(({ type, who }) => type === 'save' && who === fighter(11)),
  },
  {
    class: 'sorcerer', says: 'a Troll that has got up before lies there again: a level 11 Sorcerer burns it, so that it stays down',
    left: [`${sorcerer(11)} B5`], right: ['troll F5', 'troll P9'], as: {},
    change: (copy, get) => {
      noSlots(copy, sorcerer(11));
      Object.assign(get('troll-1'), { hp: 0, conditions: ['unconscious', 'prone'] });
      seen(copy, 'troll-1', { damage: 94, bloodiedAt: 47, regrows });
    },
    best: ({ done }) => done.some(({ id, target }) => id.includes('fire-bolt') && target === 'troll-1'),
  },
  {
    class: 'sorcerer', says: 'a level 6 Aberrant Sorcerer without slots pays for a spell with Sorcery Points, and doesn\'t fall back on Fire Bolt',
    left: [`${aberrant} C5`], right: ['ogre H5'], as: 'careful-caster', change: (copy) => noSlots(copy, aberrant),
    best: ({ done }) => done.some(({ action }) => action.free?.includes('psionic-sorcery')),
  },
  {
    class: 'warlock', says: 'four Ogres stand together before a level 5 Warlock: it uses a slot of Pact Magic on them all',
    left: [`${warlock(5)} B5`, `${fighter(5)} C8`], right: ['ogre I4', 'ogre I6', 'ogre K4', 'ogre K6'], as: {},
    best: both(({ state }) => sheet(state, warlock(5)).pact_slots_spent > 0, ({ done }) => done.some(({ action }) => action.area)),
  },
  {
    class: 'warlock', says: 'a level 5 Warlock without slots aims a cantrip at the Ogre, and doesn\'t float up in the air instead',
    left: [`${warlock(5)} B5`, `${fighter(5)} F5`], right: ['ogre G5'], as: 'careful-caster', change: (copy) => noSlots(copy, warlock(5)),
    best: both(({ done }) => done.some(({ kind, target }) => kind === 'spell' && target === 'ogre'), never('levitate'), keepsAway),
  },
  {
    class: 'warlock', says: 'poison did nothing to the first Glabrezu: a level 10 Warlock doesn\'t try it on the second',
    left: [`${warlock(10)} B5`], right: ['glabrezu F5', 'glabrezu F9'], as: {},
    change: (copy, get) => {
      noSlots(copy, warlock(10));
      Object.assign(get('glabrezu-1'), { hp: 0, defeated: true });
      seen(copy, 'glabrezu-1', { damage: 180, shrugs: ['poison'] });
    },
    best: both(did('spell:eldritch-blast'), never('poison-spray')),
  },
  {
    class: 'wizard', says: 'a level 5 Wizard throws a Fireball at four Ogres who stand together',
    left: [`${wizard(5)} B5`], right: ['ogre I4', 'ogre I6', 'ogre K4', 'ogre K6'], as: 'careful-caster',
    best: both(did('spell:fireball'), caught(3), keepsAway),
  },
  {
    class: 'wizard', says: 'a Fire Giant has burnt a friend: a level 11 Wizard spends a slot on something other than fire',
    left: [`${wizard(11)} B5`, `${fighter(11)} H5`], right: ['fire-giant I5'], as: 'careful-caster', change: (copy) => seen(copy, 'fire-giant', { dealt: 30, deals: { fire: 8, slashing: 22 } }),
    best: both(({ done }) => done.some(({ action }) => action.slot_level) && done.every(({ action }) => !/^(fire|burning|scorching)/.test(action.spell ?? '')), keepsAway),
  },
  {
    class: 'wizard', says: 'three giants are left: a level 13 Wizard doesn\'t banish them all, which would only put the fight off',
    left: [`${wizard(13)} B5`, `${fighter(13)} H5`], right: ['stone-giant I5', 'stone-giant L3', 'stone-giant L8'], as: {},
    best: ({ state }) => state.encounter.combatants.some(({ side, position }) => side === 'right' && position),
  },
  {
    class: 'wizard', says: 'a level 5 Wizard holds or blasts the Veteran in slots, and doesn\'t begin with a cantrip',
    left: [`${wizard(5)} B5`, `${fighter(5)} F5`], right: ['warrior-veteran H5', 'warrior-veteran H8'], as: {},
    best: ({ done }) => done.some(({ kind, action }) => kind === 'spell' && action.slot_level),
  },
  {
    class: 'wizard', says: 'a level 6 Abjurer has Mage Armor and an Arcane Ward from before the fight, and keeps away from the Ogres',
    left: [`${abjurer} C5`, `${fighter(6)} D5`], right: ['ogre H5', 'ogre H8'], as: 'careful-party',
    best: both(({ state }) => sheet(state, abjurer).lasting.some(({ spell }) => spell === 'mage-armor') && sheet(state, abjurer).uses_spent['wizard:arcane-ward-made'] === 1,
      ({ done }) => done.some(({ action }) => action.slot_level), keepsAway),
  },
  {
    class: 'witch', says: 'a level 5 Witch lays a hex with its Bonus Action beside a spell',
    left: [`${witch(5)} B5`, `${fighter(5)} F5`], right: ['ogre G5', 'ogre G7'], as: {},
    best: both(({ done }) => done.some(({ cost }) => cost === 'bonus_action'), ({ done }) => done.some(({ cost }) => cost === 'action')),
  },
  {
    // Healing Word is on no witch's list. Withering is the only healing she has.
    class: 'witch', says: 'a friend is down: a level 11 Witch wakes them, and stays out of reach herself',
    left: [`${witch(11)} C5`, `${fighter(11)} E5`], right: ['stone-giant H5'], as: 'careful-caster', change: (copy) => down(copy, fighter(11)),
    best: both(wakes(fighter(11)), keepsAway),
  },
  {
    class: 'witch', says: 'the Ogre laughs already: a level 5 Witch leaves it, and turns to the other',
    left: [`${witch(5)} B5`, `${fighter(5)} F5`], right: ['ogre G5', 'ogre G8'], as: {},
    change: (copy, get) => held(copy, get, 'ogre-1', fighter(5), 'Hideous Laughter', ['prone', 'incapacitated'], { repeat_on_damage: true }),
    best: ({ done }) => done.filter(({ kind, cost, target }) => kind === 'spell' && cost === 'action' && target).every(({ target }) => target !== 'ogre-1'),
  },
  {
    class: 'witch-2', says: 'a level 5 Witch 2.0 lays a hex or gives a command with its Bonus Action beside a spell',
    left: [`${witchTwo(5)} B5`, `${fighter(5)} F5`], right: ['ogre G5', 'ogre G7'], as: {},
    best: both(({ done }) => done.some(({ cost }) => cost === 'bonus_action'), ({ done }) => done.some(({ cost }) => cost === 'action')),
  },
  {
    class: 'witch-2', says: 'the Ogre laughs already: a level 5 Witch 2.0 leaves it, and turns to the other',
    left: [`${witchTwo(5)} B5`, `${fighter(5)} F5`], right: ['ogre G5', 'ogre G8'], as: {},
    change: (copy, get) => held(copy, get, 'ogre-1', fighter(5), 'Hideous Laughter', ['prone', 'incapacitated'], { repeat_on_damage: true }),
    best: ({ done }) => done.filter(({ kind, cost, target }) => kind === 'spell' && cost === 'action' && target).every(({ target }) => target !== 'ogre-1'),
  },
];
