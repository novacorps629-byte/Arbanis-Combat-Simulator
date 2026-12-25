// Changing shape: Wild Shape (SRD 5.2.1 pages 42 and 43) and Polymorph (page 153) as options, and
// what someone who has the form of a Beast can't do. The engine carries them out.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { around, context, isDead, memberOf, viewOf } from './fight.js';
import { formsUnder } from './highest-options.js';

const averageOf = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, modifier);
};
const nothing = { dice: 0, flat: 0, types: [] };

/** The form a creature has now, `{ form, source }`, or null in its own. */
export function shapeOf(state, id) {
  const { monster, character, shape } = memberOf(state, id);
  if (monster === null) return state.characters[character].state.shape ?? null;
  return shape === undefined ? null : { form: shape, source: 'polymorph' };
}

/** The Beast whose form it has now, or null. */
export const formOf = (state, id) => {
  const shape = shapeOf(state, id);
  return shape && around(state).catalog.monsters[shape.form];
};

/**
 * "Your equipment ... merges into the new form" (Wild Shape, by our choice), or "The target's gear
 * melds into the new form. The creature can't use or otherwise benefit from any of that equipment."
 */
export function shapeRefusal(state, action) {
  const form = action.type === 'use_item' && formOf(state, action.id);
  return form ? `What ${memberOf(state, action.id).name} carries is part of its form as a ${form.name}.` : null;
}

/** What someone could do as this Beast, in numbers the tactics can weigh. */
const known = new WeakMap();
function numbersOf(form) {
  if (!known.has(form)) {
    const strikes = form.actions.filter(({ attack }) => attack).map(({ attack }) => ({
      melee: attack.kind === 'melee',
      bonus: attack.bonus,
      damage: attack.damage.reduce((sum, part) => sum + (part.dice ? averageOf(part.dice) + part.bonus : part.average), 0),
    }));
    known.set(form, {
      name: form.name, hp: form.hit_points, ac: form.armor_class, attacks: form.multiattack ?? 1, strikes,
      speed: Math.max(...Object.values(form.speed).filter(Number.isFinite)), walks: form.speed.walk ?? 0,
    });
  }
  return known.get(form);
}
/** How hard it hits in a turn, against an ordinary AC. */
const powerOf = (form) => {
  const { attacks, strikes } = numbersOf(form);
  return attacks * Math.max(0, ...strikes.map(({ bonus, damage }) => (Math.min(19, 8 + bonus) / 20) * damage));
};

/** The forms a Druid of this level does best to know: those that fight well on land, the strongest first. */
export const bestForms = (catalog, level) => Object.values(catalog.monsters)
  .filter((form) => engine.formProblem(catalog, form.id, level) === null && (form.speed.walk ?? 0) >= 30)
  .sort((a, b) => powerOf(b) * (10 + b.armor_class) - powerOf(a) * (10 + a.armor_class) || (a.id < b.id ? -1 : 1))
  .slice(0, engine.formsKnown(level))
  .map(({ id }) => id);

/** Wild Shape: each form it knows, and its own again. */
export function addShapes(state, me, { add, canPay }) {
  if (!canPay.bonus_action || me.character === null) return;
  const { build, state: now } = state.characters[me.character];
  const { catalog } = around(state);
  const { wild_shape: wild, rules } = engine.computePlaySheet(build, now, catalog);
  const option = (form, label, does) => add({
    id: `shape:${form ?? 'own'}`, kind: 'feature', cost: 'bonus_action', label, ...(does ? { does } : {}), action: { type: 'shift', id: me.id, form },
  });
  if (now.shape) option(null, 'Leave the form it has');
  for (const id of wild?.forms ?? []) {
    if (now.shape?.form === id) continue;
    const form = catalog.monsters[id];
    const shape = { ...numbersOf(form), temporary: wild.temp_hp, casts: rules.includes('beast_spells') };
    option(id, `Wild Shape: ${form.name}`, { roll: 'none', damage: nothing, range: 0, limited: true, shape });
  }
}

/** The Beasts that Polymorph could turn a creature into, by its Challenge Rating or level. */
export function formsFor(state, id) {
  const { catalog } = around(state);
  const c = memberOf(state, id);
  const most = c.monster === null ? viewOf(state, id).level : engine.challenge(engine.monsterDef(context(state), c).cr);
  return Object.values(catalog.monsters).filter((form) => engine.isBeast(form) && engine.challenge(form.cr) <= most);
}

/**
 * Polymorph: an enemy becomes the most harmless Beast that can still live on land, and someone of
 * its own side the strongest. Every other Beast that is allowed can be chosen instead.
 */
export function offerForms(state, me, { spell, targets, range, slot }, offer) {
  const { form_rules: rules, save } = spell.mechanics;
  const { save_dc: dc } = viewOf(state, me.id).spellcasting[0] ?? {};
  const shaped = [];
  for (const id of targets.ids) {
    const x = memberOf(state, id);
    const own = x.side === me.side;
    if (isDead(state, x) || (!own && x.hidden !== null) || ['polymorph', 'shapechange'].includes(shapeOf(state, id)?.source)) continue;
    if (!own && !save) continue;
    const forms = rules ? formsUnder(state, rules, id) : formsFor(state, id);
    const strength = (form) => powerOf(form) * (20 + form.hit_points);
    const onLand = forms.filter((form) => (form.speed.walk ?? 0) >= (own ? 30 : 5));
    const [form] = onLand.sort((a, b) => (own ? strength(b) - strength(a) : strength(a) - strength(b)) || (a.id < b.id ? -1 : 1));
    if (!form) continue;
    const doing = { damage: nothing, range: spell.range === 'Self' ? 0 : range, level: slot, concentration: spell.concentration, sight: true };
    offer(id, { targets: [id], form: form.id }, {
      way: form.name,
      choose: { form: forms.map((x) => x.id) },
      does: own
        ? { roll: 'none', ...doing, shape: { ...numbersOf(form), temporary: form.hit_points, casts: Boolean(rules?.casts) } }
        : { roll: 'save', ability: 'wis', dc, ...doing, conditions: [{ condition: 'shaped', ends_on_damage: !rules?.lasting }] },
    });
    if (own) shaped.push({ id, form, does: { roll: 'none', ...doing, shape: { ...numbersOf(form), temporary: form.hit_points, casts: false } } });
  }
  // Animal Shapes (page 108): "any number of willing creatures", and here one form for all of them.
  // Whoever casts spells keeps its own shape.
  const others = shaped.filter(({ id }) => id !== me.id && !viewOf(state, id).spellcasting.length);
  if (spell.mechanics.targets || save || others.length < 2) return;
  const [{ form }] = others;
  const alike = others.filter((x) => x.form.id === form.id);
  if (alike.length < 2) return;
  offer(undefined, { targets: alike.map(({ id }) => id), form: form.id }, {
    way: `${form.name} for ${alike.map(({ id }) => memberOf(state, id).name).join(', ')}`,
    choose: { targets: targets.ids, form: formsUnder(state, rules, alike[0].id).map((x) => x.id) },
    does: { ...alike[0].does, shape: undefined, parts: alike.map(({ id, does }) => ({ target: id, does })) },
  });
}
