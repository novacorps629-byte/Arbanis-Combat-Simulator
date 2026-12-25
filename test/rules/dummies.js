// Someone to fight for the tests of what monsters do: they never miss, and they always fail or
// always make their saves.

import { spaceForSize } from '../../engine/dist/index.js';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { feetBetween, spaceOf } from '../../src/rules/movement.js';
import { changed, content, fight as arenaFight, onTurnOf, withDiceIn } from './arena.js';

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export const TYPES = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder', 'slashing'];

/** A creature with nothing but attacks: one for each type of damage, always 10 of it, and one from afar. */
const dummy = (id, save, more = {}) => ({
  ...structuredClone(content.catalog.monsters.tough),
  id,
  name: id,
  source: 'test',
  armor_class: 5,
  hit_points: 1000,
  hit_dice: null,
  gear: null,
  traits: [],
  skills: Object.fromEntries(['athletics', 'acrobatics', 'medicine'].map((skill) => [skill, save])),
  saving_throws: Object.fromEntries(ABILITIES.map((ability) => [ability, save])),
  actions: [...TYPES, 'arrow'].map((type) => {
    const [made] = structuredClone(content.catalog.monsters.tough.actions.filter(({ attack }) => attack));
    const far = type === 'arrow';
    return { ...made, name: type, attack: { ...made.attack, kind: far ? 'ranged' : 'melee', bonus: 50, reach: far ? null : 5, range: far ? '600' : null, damage: [{ average: 10, dice: null, bonus: 0, type: far ? 'piercing' : type }] } };
  }),
  ...more,
});
const people = [
  dummy('weak', -30), dummy('strong', 30),
  dummy('small', -30, { size: 'Small' }), dummy('huge', -30, { size: 'Huge' }),
  dummy('frail', -30, { hit_points: 10 }), dummy('undead', -30, { creature_type: 'Undead' }),
  dummy('beast', -30, { creature_type: 'Beast' }), dummy('vast', -30, { size: 'Gargantuan' }),
];
const squaresOf = (letters) => [...letters].flatMap((x) => Array.from({ length: 12 }, (_, y) => `${x}${y + 1}`));
export const from = {
  ...content,
  catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, ...Object.fromEntries(people.map((x) => [x.id, x])) } },
  maps: new Map(content.maps)
    .set('long-field', { ...content.maps.get('open-field-20x12'), id: 'long-field', size: [135, 12] })
    .set('dark-field', { ...content.maps.get('open-field-20x12'), id: 'dark-field', light: 'dark' })
    .set('sunny-field', { ...content.maps.get('open-field-20x12'), id: 'sunny-field', sunlight: true })
    .set('river', { ...content.maps.get('open-field-20x12'), id: 'river', squares: { water: squaresOf('ABCDEFGHIJKLMNO'), running: squaresOf('ABCDEFGHIJKLMNO') } })
    // Water everywhere but in the last five columns, and two trees 50 feet apart with a third too far away.
    .set('lake', { ...content.maps.get('open-field-20x12'), id: 'lake', squares: { water: squaresOf('ABCDEFGHIJKLMNO') } })
    .set('grove', { ...content.maps.get('open-field-20x12'), id: 'grove', squares: { trees: ['B2', 'L2', 'S12'] } }),
};
/** Lycanthropes start in their hybrid form (D190), which has every ability of the stat block, and its size. */
export const HYBRIDS = { 'shapes.start': 'fighting' };
export const fight = (left, right, { map, changes = {}, ...more } = {}) => arenaFight(left, right, { from, changes: { ...HYBRIDS, ...changes }, ...(map ? { map } : {}), ...more });
export const turnOf = (state, id, more) => onTurnOf(state, id, more, from);
/** The same with no movement left, because listing every way a dragon can fly takes most of the time. */
export const standing = (state, id, more = () => {}) => turnOf(state, id, (copy, get) => {
  get(id).moved = 1000;
  more(copy, get);
});
export const change = (state, by) => changed(state, by, from);
export const find = (state, id) => state.encounter.combatants.find((c) => c.id === id);

/** "A", "B" and so on, then "AA": the name of a column, counted from 0. */
export const column = (n) => (n < 26 ? '' : String.fromCharCode(64 + Math.floor(n / 26))) + String.fromCharCode(65 + (n % 26));
const hybridOf = ({ bonus_actions: lines }) => lines.flatMap(({ deed }) => deed?.forms ?? []).find(({ starts }) => starts === 'fighting');
export const width = (id) => spaceForSize(hybridOf(from.catalog.monsters[id])?.size ?? from.catalog.monsters[id].size);
/** Whose column 1 square is this many feet from a monster that stands in the corner. */
export const away = (id, feet) => `${column(width(id) - 1 + feet / 5)}1`;

export const attackWith = (id, name, target, more = {}) => ({
  id: 'test', who: id, kind: 'attack', target, action: { type: 'attack', id, attack: name, target, ...more },
});
/** Takes an option. To everything that is asked then, `answer` picks one of the answers, or the last: no. */
export function taking(state, option, answer = () => undefined) {
  let done = applyOption(state, option);
  const events = [...done.events];
  for (let answers; ['choice', 'reaction'].includes((answers = legalOptions(done.state))[0]?.kind);) {
    done = applyOption(done.state, answer(answers, done.state) ?? answers.at(-1));
    events.push(...done.events);
  }
  return { state: done.state, events };
}
/** Ends turns until it is this creature's. */
export function untilTurnOf(state, id, answer) {
  const events = [];
  for (let i = 0; i < 40; i++) {
    const done = taking(state, legalOptions(state, { moves: false, tried: false }).at(-1), answer);
    events.push(...done.events);
    state = done.state;
    if (state.over || state.encounter.order[state.encounter.turn] === id) break;
  }
  return { state, events };
}

/** The entries of the coverage list that name this test of this file as their proof. */
export function proven({ name }, file) {
  const all = Object.entries(content.coverage.monsters).filter(([, { proof }]) => proof?.includes(`${file}: ${name}`));
  if (!all.length) throw new Error('no monster has this test as its proof');
  return all.map(([key, entry]) => {
    const [id, section] = key.split(':');
    const monster = from.catalog.monsters[id];
    return { key, id, monster, bonus: section === 'bonus-actions', ability: monster[section.replace('-', '_')].find((x) => x.name === entry.name) };
  });
}

/** Tries every ability that names this test as its proof, and says about all of them what went wrong. */
export function each(t, file, tries) {
  const wrong = [];
  for (const made of proven(t, file)) {
    try {
      tries(made);
    } catch (error) {
      wrong.push(`${made.key}: ${error.message}`);
    }
  }
  if (wrong.length) throw new Error(wrong.join('\n'));
}

/** Someone is held by a creature with one of its attacks, as after a hit with it. */
export function hold(copy, by, who, { label = 'x', conditions = ['grappled'], ...more } = {}) {
  const { effects, combatants } = copy.encounter;
  const c = combatants.find(({ id }) => id === who);
  const id = `effect-9${effects.length}`;
  conditions.forEach((condition, i) => {
    if (!c.conditions.includes(condition)) c.conditions.push(condition);
    effects.push({ id: i ? `${id}-${i}` : id, target: who, condition, label, source: by, concentration: false, ends: null, escape_dc: i ? null : 10, escape_skill: null, ends_on: [], repeat_save: null, ...(i ? { tied_to: id } : more) });
  });
}
/** Everything a creature can do with one of its abilities now. */
export const uses = (state, name) => legalOptions(state, { moves: false }).filter(({ action }) => action.ability === name);
export const conditionsOf = (state, id) => viewOf(state, id).conditions;

/** The first answer, which is yes: for taking(). */
export const yes = (answers) => answers[0];
export const dice = (state, ...faces) => withDiceIn(from, state, ...faces);
export const roll = (events, type, who) => events.find((e) => e.type === type && (!who || e.who === who));
/** Hits for certain: a 15 on the d20, twice when there are two, against AC 5. */
export const hitting = (state, id, name, who = 'weak', more = {}) => taking(dice(state, [20, 15], [20, 15]), attackWith(id, name, who, more), yes);
export const beside = (id, who = 'weak', more = undefined) => standing(fight([`${id} A1`], [`${who} ${away(id, 5)}`]), id, more);
/** How many Hit Points someone loses in these events. */
export const hurtBy = (events, who = 'weak') => events.filter((e) => e.type === 'hp' && e.who === who && e.to < e.from).reduce((sum, e) => sum + e.from - e.to, 0);
export const feetApart = (state, a, b) => feetBetween(state, spaceOf(state, a), spaceOf(state, b));
export const effectsOn = (state, who, label) => state.encounter.effects.filter((x) => x.target === who && x.label === label);
/** Its action and Bonus Action are there again, and what it can do only now and then. */
export const rested = (state, id) => change(state, (_, get) => {
  Object.assign(get(id).used, { action: false, bonus_action: false, reaction: false });
  Object.assign(get(id), { attacks_left: 0, expended: [], moved: 1000 });
});

// --- what a text says ------------------------------------------------------------------------------

const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];
/** The conditions in "has the Grappled and Restrained conditions", in small letters. */
const conditionsIn = (text) => CONDITIONS.filter((name) => new RegExp(`(?:has|have|give it) (?:the )?(?:[A-Z]\\w+(?:,| and|, and) )*${name}(?:(?:,| and|, and) [A-Z]\\w+)* conditions?`).test(text)).map((name) => name.toLowerCase());
const numberIn = (text, pattern) => { const found = pattern.exec(text); return found ? Number(found[1]) : null; };

/**
 * What the text of an attack or a saving throw effect says it does on a hit or a failure, read from the
 * words of the SRD and not from our data, so that the two can be compared.
 */
export function said(text) {
  const [, does] = /(?:_Hit:_|_Hit or Miss:_|_(?:First )?Failure:_)(.*)$/s.exec(text) ?? [null, text];
  const [failure, success = ''] = does.split('_Success:_');
  const [first, second = ''] = failure.split('_Second Failure:_');
  const until = /until the (start|end) of (.*?)(?:'s|’s)? next turn/.exec(first);
  // A size only counts for what comes after it.
  const size = /[Ii]f (?:the )?target is (?:a )?(\w+) or smaller/.exec(first);
  const given = first.search(/ conditions?\b/);
  return {
    conditions: conditionsIn(first),
    most: size && (given < 0 || size.index < given) ? size[1].toLowerCase() : null,
    charge: numberIn(first, /moved (\d+)\+ feet straight toward/),
    escape: numberIn(first, /escape DC (\d+)/),
    until: until && { at: until[1], of: until[2] === 'its' ? 'target' : 'monster' },
    repeats: /repeats the save at the end of each of its turns/.test(first),
    pushed: numberIn(first, /(?:pushe[sd]|pushed)[^.]*? (\d+) feet straight away/),
    pulled: numberIn(first, /(?:pulls|moves) the target (?:up to )?(\d+) feet straight toward/),
    slower: numberIn(first, /Speed decreases by (\d+) feet/),
    immune: /is immune to this/.test(success),
    second: conditionsIn(second),
  };
}
