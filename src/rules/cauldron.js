// What a Cauldron Witch does with the finished brews she carries (Build Plan P36; the build kit, V4):
// boiling one over into a mephit, turning one into another, and sharing one as steam.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { squareName } from '../core/grid.js';
import { around, isDead, memberOf, viewOf } from './fight.js';
import { inventoryOf } from './item-options.js';
import { feetBetween, spaceOf } from './movement.js';

export const BOIL_OVER = 'witch:boil-over';
/** How far off a mephit can come up, in feet, as in the build kit's own files. */
export const BOILS_WITHIN = 60;

const doing = (more) => ({ roll: 'none', damage: { dice: 0, flat: 0, types: [] }, ...more });
const average = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, 0) + modifier;
};

/** The finished brews someone carries, each kind once: `name` says what a tonic was brewed against. */
function brewsOf(state, me) {
  const { magic_items: items } = around(state).catalog;
  const found = new Map();
  for (const { id, item, variant } of inventoryOf(state, me.id)) {
    const magic = items[item];
    if (!magic?.brew || found.has(`${item}:${variant}`)) continue;
    const kind = magic.variants.find((x) => x.id === variant)?.name;
    found.set(`${item}:${variant}`, { id, item, variant, magic, key: [item, variant].filter(Boolean).join('-'), name: `${magic.name}${kind ? ` (${kind})` : ''}` });
  }
  return [...found.values()];
}

/** The creatures that this witch has boiled over, and that are still about. */
const boiledBy = (state, me) => state.encounter.combatants.filter((x) => x.summon?.by === me.id && x.summon.source === BOIL_OVER && !isDead(state, x));

/**
 * The options of one of these features.
 * @param {(state: object, id: string, size: number, feet: number) => object[]} placesNear from nature.js
 * @param {(state: object, me: object, item: string) => object} doseOf from more-options.js
 */
export function offerCauldron(state, me, feature, { offer, placesNear, doseOf }) {
  const brews = brewsOf(state, me);
  if (feature.cauldron === 'boil_over') boilOver(state, me, { feature, brews, offer, placesNear, doseOf });
  else if (feature.cauldron === 'transmute') transmute(state, me, { feature, brews, offer });
  else share(state, me, { feature, brews, offer, doseOf });
}

function boilOver(state, me, { feature, brews, offer, placesNear, doseOf }) {
  if (!brews.length) return;
  const { catalog } = around(state);
  const squares = placesNear(state, me.id, 1, BOILS_WITHIN);
  if (!squares.length) return;
  const feet = (at, id) => feetBetween(state, { position: at, size: 1, altitude: 0 }, spaceOf(state, id));
  const [enemy] = state.encounter.combatants.filter((x) => x.side !== me.side && x.position && x.hidden === null && !isDead(state, x))
    .sort((a, b) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, a.id)) - feetBetween(state, spaceOf(state, me.id), spaceOf(state, b.id)));
  // Beside the nearest enemy, or else beside the witch.
  const at = (enemy && squares.find((x) => feet(x, enemy.id) <= 5)) ?? squares[0];
  const { spec, vars } = feature.summon;
  // One more than she can have takes the place of the oldest, which is no gain.
  const full = boiledBy(state, me).length >= spec.at_most;
  for (const form of spec.forms) {
    const { hit_points: hp, actions } = engine.summonMonster(catalog.summons[form.summon], vars);
    const { bonus, damage } = actions.find(({ attack }) => attack).attack;
    const summons = { bonus, damage: damage.reduce((sum, part) => sum + part.average, 0), attacks: 1, hp };
    for (const { id, item, key, name } of brews) {
      // What heals is worth keeping.
      const { heal, temp_hp: temporary } = doseOf(state, me, item);
      const does = doing({ range: 0, limited: true, share: heal ? 1 : temporary ? 0.3 : 0.15, summons });
      offer({ item: id, summon: { forms: [form.id] }, to: at }, {
        named: `${feature.key}:${key}`, label: `${feature.name}: ${name} into a${/^[AEIOU]/.test(form.name) ? 'n' : ''} ${form.name}`,
        choose: { to: { feet: BOILS_WITHIN, squares: squares.map(squareName) } }, ...(full ? {} : { does }),
      });
    }
  }
}

function transmute(state, me, { feature, brews, offer }) {
  const { build, state: now } = state.characters[me.character];
  const { catalog } = around(state);
  const { recipes = [] } = engine.computePlaySheet(build, now, catalog);
  for (const { id, item, key, name } of brews) {
    for (const becomes of recipes.filter((x) => x !== item)) {
      const { name: other, variants } = catalog.magic_items[becomes];
      for (const variant of variants.length ? variants : [undefined]) {
        offer({ item: id, becomes, ...(variant ? { variant: variant.id } : {}) }, {
          named: `${feature.key}:${key}:${[becomes, variant?.id].filter(Boolean).join('-')}`,
          label: `${feature.name}: ${name} into a ${other}${variant ? ` (${variant.name})` : ''}`,
        });
      }
    }
  }
}

function share(state, me, { feature, brews, offer, doseOf }) {
  const { combatants } = state.encounter;
  const allies = combatants.filter((x) => x.side === me.side && x.id !== me.id && x.position && !isDead(state, x)
    && feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= feature.range).map(({ id }) => id);
  for (const { id, item, variant, key, name, magic } of brews.filter((x) => !x.magic.throws)) {
    const { heal, temp_hp: temporary, removes = [], all, modifiers = [] } = doseOf(state, me, item);
    const lays = modifiers.map((x) => ({ ...x, on: 'target', ...(x.resists?.includes('$variant') ? { resists: [variant] } : {}) }));
    const parts = [me.id, ...allies].flatMap((target) => {
      const has = removes.filter((x) => viewOf(state, target).conditions.includes(x));
      const ends = has.length ? { removes: all ? has : has.slice(0, 1) } : {};
      const does = heal ? { heal: average(heal) } : temporary ? { temporary } : { ...ends, ...(lays.length ? { lays: magic.name, modifiers: lays } : {}) };
      return Object.keys(does).length ? [{ target, does: doing(does) }] : [];
    });
    const names = allies.map((x) => memberOf(state, x).name);
    offer({ target: undefined, item: id, targets: allies }, {
      named: `${feature.key}:${key}`, label: `${feature.name}: ${name} for ${[memberOf(state, me.id).name, ...names].join(', ')}`,
      ...(parts.length ? { does: doing({ limited: true, parts }) } : {}),
      ...(allies.length ? { choose: { targets: allies, count: allies.length } } : {}),
    });
  }
}
