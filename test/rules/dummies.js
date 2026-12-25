// Someone to fight for the tests of what monsters do: they never miss, and they always fail or
// always make their saves.

import { spaceForSize } from '../../engine/dist/index.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { changed, content, fight as arenaFight, onTurnOf } from './arena.js';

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
  dummy('beast', -30, { creature_type: 'Beast' }),
];
export const from = {
  ...content,
  catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, ...Object.fromEntries(people.map((x) => [x.id, x])) } },
  maps: new Map(content.maps)
    .set('long-field', { ...content.maps.get('open-field-20x12'), id: 'long-field', size: [135, 12] })
    .set('dark-field', { ...content.maps.get('open-field-20x12'), id: 'dark-field', light: 'dark' }),
};
export const fight = (left, right, { map, ...more } = {}) => arenaFight(left, right, { from, ...(map ? { map } : {}), ...more });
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
export const width = (id) => spaceForSize(from.catalog.monsters[id].size);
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
