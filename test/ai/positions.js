// Positions with one move that is clearly the best. Both kinds of tactics are asked for each of them
// (planning.rules.js), and what they get wrong is listed there.
//
//   says     the position, and the move that is clearly the best
//   left     the side of whoever chooses, who comes first
//   as       that one's profile
//   change   what is different from the start of a fight: (copy, get) => {}
//   best     whether a turn has the best move, from its options and what happened

/** The parts of a turn: what it did, in order, without moving about. */
const did = (id) => ({ ids }) => ids.some((x) => x.startsWith(id));
const never = (id) => ({ ids }) => !ids.some((x) => x.includes(id));
const both = (...tests) => (turn) => tests.every((test) => test(turn));
/** The first of its attacks and spells with a target. */
const firstAt = ({ done }) => done.find(({ kind, target }) => target && ['attack', 'spell'].includes(kind))?.target;
const attacksFirst = (id) => (turn) => firstAt(turn) === id;

const ailsa = 'ailsa-kit';
const sheet = (copy, id) => copy.characters[id].state;
const hp = (copy, id, now) => {
  sheet(copy, id).hp.current = now;
  if (now === 0) sheet(copy, id).conditions = ['unconscious'];
};
const gives = (copy, id, ...items) => { sheet(copy, id).inventory.push(...items.map((item, i) => ({ id: `given-${i}`, item, qty: 1, equipped: false, attuned: false }))); };
/** An enemy that has been hurt, as its opponents have seen. */
const wounded = (copy, get, id, now, max) => {
  get(id).hp = now;
  const lost = max - now;
  copy.learnt.left[id] = { damage: lost, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: now <= max / 2 ? Math.ceil(max / 2) : null, dealt: 0, spells: false, shrugs: [] };
};
const away = (copy, get) => { if (get('crann')) get('crann').position = { x: 0, y: 11 }; };
const noSlots = (copy, id) => { sheet(copy, id).spell_slots_spent = id === ailsa ? [3, 2] : [4, 2]; };

export const positions = [
  {
    says: 'Fight 2: Ailsa opens with Hold Person on the Veteran or the Berserker, not with a cantrip',
    map: 'stone-yard-16x12', left: [`${ailsa} B7`, 'halvard D6', 'karzith D8', 'thalion B9'], right: ['warrior-veteran M5', 'berserker M8'], as: 'careful-ailsa',
    best: did('spell:hold-person'),
  },
  {
    says: 'the same for a Cleric with a level 2 slot and no rules of its own',
    map: 'stone-yard-16x12', left: ['cleric D7', 'halvard D6'], right: ['warrior-veteran M5', 'berserker M8'], as: {},
    best: did('spell:hold-person'),
  },
  {
    says: 'against one Animated Armor, Ailsa uses what works on it: no Hold Person, no Sleep and no Vicious Mockery',
    map: 'walled-hall-12x8', left: [`${ailsa} C5`, 'halvard G4'], right: ['animated-armor H4'], as: 'careful-ailsa',
    best: both(did('spell:'), never('hold-person'), never('spell:sleep'), never('vicious-mockery')),
  },
  {
    says: 'against goblins, who are Fey, nobody uses Hold Person',
    left: [`${ailsa} C5`, 'karzith D6'], right: ['goblin-boss G5', 'goblin-warrior H8'], as: 'careful-ailsa',
    best: both(did('spell:'), never('hold-person')),
  },
  {
    says: 'four Bandits stand together: catch them all with Entangle or Sleep',
    left: [`${ailsa} C5`, 'thalion B7'], right: ['bandit J5', 'bandit J6', 'bandit K5', 'bandit K6'], as: 'careful-ailsa',
    best: ({ done }) => done.some(({ action }) => action.area),
  },
  {
    says: 'a Mage throws a Fireball at three Ogres who stand together',
    left: ['mage B6', 'guard A10'], right: ['ogre K3', 'ogre K5', 'ogre M4'], as: 'cunning-mastermind',
    best: ({ events }) => new Set(events.filter(({ type }) => type === 'save').map(({ who }) => who)).size >= 2,
  },
  {
    says: 'a Mage leaves its own friends out of a blast',
    left: ['mage B6', 'guard J6', 'guard K5'], right: ['bandit K6', 'ogre P2', 'ogre P4', 'ogre R3'], as: 'cunning-mastermind',
    best: ({ events }) => !events.some(({ type, who }) => type === 'save' && who.startsWith('guard')),
  },
  {
    says: 'Halvard lies at 0 Hit Points: Karzith wakes him before anything else',
    left: ['karzith C6', 'halvard E6'], right: ['ogre G6'], as: 'careful-karzith', change: (copy) => hp(copy, 'halvard', 0),
    best: ({ done }) => done.find(({ kind }) => kind !== 'move')?.target === 'halvard',
  },
  {
    says: 'waking Halvard takes one part of the turn, and Karzith uses both his action and his Bonus Action',
    left: ['karzith F6', 'halvard D6'], right: ['ogre G6'], as: 'careful-karzith', change: (copy) => hp(copy, 'halvard', 0),
    best: ({ done }) => done.some(({ target }) => target === 'halvard') && done.some(({ cost }) => cost === 'bonus_action') && done.some(({ cost }) => ['action', 'attack'].includes(cost)),
  },
  {
    says: 'Halvard is badly hurt and two squares away: Ailsa walks over with a Healing Draught, and still acts',
    left: [`${ailsa} C5`, 'halvard F5'], right: ['tough H5'], as: 'careful-ailsa', change: (copy, get) => { hp(copy, 'halvard', 5); gives(copy, ailsa, 'healing-draught'); away(copy, get); },
    best: ({ done }) => done.some(({ target, action }) => target === 'halvard' && action.type === 'use_item') && done.some(({ cost }) => cost === 'action'),
  },
  {
    says: 'a scratch isn\'t healed while there is someone to fight',
    left: ['karzith C6', 'halvard D6'], right: ['ogre D4'], as: 'careful-karzith', change: (copy) => hp(copy, 'halvard', 30),
    best: ({ done }) => !done.some(({ id, target }) => target === 'halvard' && /cure|heal/.test(id)) && done.some(({ cost }) => ['action', 'attack'].includes(cost)),
  },
  {
    says: 'of two Ogres in reach, Halvard finishes the one with hardly anything left',
    left: ['halvard C3'], right: ['ogre D3', 'ogre A3'], as: 'careful-halvard', change: (copy, get) => wounded(copy, get, 'ogre-2', 3, 68),
    best: attacksFirst('ogre-2'),
  },
  {
    says: 'the Veteran beside Halvard is held by magic: he strikes that one and not the Tough',
    left: ['halvard C3', 'karzith A1'], right: ['warrior-veteran D3', 'tough B3'], as: 'careful-halvard',
    change: (copy, get) => { get('warrior-veteran').conditions = ['paralyzed']; },
    best: attacksFirst('warrior-veteran'),
  },
  {
    says: 'Halvard is Paralyzed and Karzith has only his Bonus Action left: he ends it with Lesser Restoration',
    left: ['karzith C6', 'halvard D6'], right: ['ogre E5', 'ogre E7', 'ogre G6'], as: 'careful-karzith', change: (copy, get) => { sheet(copy, 'halvard').conditions = ['paralyzed']; get('karzith').used.action = true; },
    best: did('spell:lesser-restoration'),
  },
  {
    says: 'the Veteran is held already: Ailsa doesn\'t give up that Concentration for something smaller',
    left: [`${ailsa} C5`, 'halvard G5'], right: ['warrior-veteran H5', 'bandit H9'], as: 'careful-ailsa', holds: 'warrior-veteran',
    best: ({ done }) => done.length > 0 && !done.some(({ id }) => /entangle|sleep|laughter|bane|hold-person/.test(id)),
  },
  {
    says: 'without slots Ailsa still has a full turn: a cantrip, and a curse on the one that matters',
    left: [`${ailsa} C5`, 'halvard G5'], right: ['warrior-veteran H5'], as: 'careful-ailsa', change: (copy, get) => { noSlots(copy, ailsa); away(copy, get); },
    best: ({ ids }) => ids.some((id) => /vicious-mockery|thorn-whip/.test(id)) && ids.some((id) => /evil-eye:|heavy-limbs:/.test(id)),
  },
  {
    says: 'Ailsa has only level 1 slots left against the Veteran: Command or Entangle, not a cantrip',
    left: [`${ailsa} C5`, 'halvard F5', 'karzith F6'], right: ['warrior-veteran J5'], as: 'careful-ailsa', change: (copy) => { sheet(copy, ailsa).spell_slots_spent = [0, 2]; },
    best: ({ ids }) => ids.some((id) => /spell:(command|entangle|hideous-laughter|bane|sleep)/.test(id)),
  },
  {
    says: 'three Bandits stand in a fan before Karzith: his Breath Weapon catches them all',
    left: ['karzith C3'], right: ['bandit E3', 'bandit E4', 'bandit E2'], as: {},
    change: (copy) => { noSlots(copy, 'karzith'); sheet(copy, 'karzith').uses_spent = { 'feat:magic-initiate@background:acolyte:spell': 1 }; },
    best: ({ ids }) => ids.some((id) => id.includes('breath')),
  },
  {
    says: 'Thalion marks the Ogre, shoots, and doesn\'t walk up to it',
    left: ['thalion C6', 'halvard E6'], right: ['ogre L6'], as: 'careful-thalion',
    best: ({ ids, state }) => ids.some((id) => id.includes('hunters-mark')) && ids.some((id) => id.startsWith('attack:Longbow')) && state.encounter.combatants.find(({ id }) => id === 'thalion').position.x <= 5,
  },
  {
    says: 'Halvard at 12 Hit Points takes his Second Wind and fights on',
    left: ['halvard C3'], right: ['ogre D3'], as: 'careful-halvard', change: (copy) => hp(copy, 'halvard', 12),
    best: both(did('feature:fighter:second-wind'), ({ done }) => done.some(({ kind }) => kind === 'attack')),
  },
  {
    says: 'an Archer with an Ogre a long way off shoots and keeps its distance',
    left: ['scout B6'], right: ['ogre N6'], as: 'cunning-mastermind',
    best: ({ ids, state }) => ids.some((id) => id.startsWith('attack:Longbow')) && state.encounter.combatants[0].position.x <= 3,
  },
  {
    says: 'a mastermind goes for the one who is concentrating, when both are as near',
    left: ['scout C6'], right: ['karzith K4', 'karzith K8'], as: 'cunning-mastermind', change: (copy) => { sheet(copy, 'karzith-2').concentration = 'bless'; },
    best: attacksFirst('karzith-2'),
  },
  {
    says: 'the enemy is far away: a Zombie Dashes toward it instead of standing still',
    left: ['zombie A6'], right: ['halvard S6'], as: 'mindless-undead',
    best: ({ state }) => state.encounter.combatants[0].position.x >= 7,
  },
  {
    says: 'one wolf is at Karzith already: the other joins it, though Halvard is as near',
    left: ['wolf E6', 'wolf H2'], right: ['halvard G6', 'karzith H3'], as: 'wolf-pack',
    best: attacksFirst('karzith'),
  },
  {
    says: 'a coward who is nearly dead runs',
    left: ['tough C3'], right: ['halvard F3'], as: 'cowardly-raiders', change: (copy, get) => { get('tough').hp = 5; },
    best: ({ done, state }) => !done.some(({ kind }) => kind === 'attack') && (state.fled.length > 0 || state.over?.reason === 'fled'),
  },
];
