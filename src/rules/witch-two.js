// Witch 2.0, Allen's draft of 31 December 2026, beside the witch of Version 4: who waits for her command,
// and what it may do once it has one. The engine has the rest, under the rule "witch_2".
//
// Her familiar and her mephit move and use their Reaction as they like, but take only the Dodge action
// unless she commands them. A command given with a curse is only for that creature.

import { effectOf } from './effects.js';
import { blockOf, isDead, memberOf, viewOf } from './fight.js';
import { feetBetween, spaceOf } from './movement.js';

const BOND = 'witch-2:familiar-bond';
const BOILED = 'witch-2:boil-over';
/** What they do without a command. */
const UNTOLD = ['move', 'land', 'dodge', 'stand', 'lie', 'leave', 'escape', 'undo'];

export const isCommanded = ({ summon }) => summon?.source === BOND || summon?.source === BOILED;
/** Her class, by the rules of her sheet. */
export const isSecond = (sheet) => sheet.rules.includes('witch_2');
/** Whether laying this curse is a command as well: from level 5, when it takes her Bonus Action. */
export const laysAndSends = (sheet, { save, economy }) => Boolean(save?.curse) && economy === 'bonus_action' && isSecond(sheet) && (sheet.classes.find(({ class_id: id }) => id === 'witch-2')?.level ?? 0) >= 5;
/** The familiar and the mephit that this witch can command now, the familiar first. */
export const servantsOf = (state, me) => state.encounter.combatants.filter((x) => x.summon?.by === me.id && isCommanded(x) && !isDead(state, x) && !x.away && x.position)
  .sort((a, b) => Number(b.summon.source === BOND) - Number(a.summon.source === BOND));
/** What a creature has been told: `{ target }` when it is for one creature only, or null. */
export const orderOf = (state, { id }) => state.encounter.marks.find(({ kind, on }) => kind === 'heeding' && on === id) ?? null;

/** Why a familiar or a mephit of Witch 2.0 can't do this on its turn, or null. */
export function servantRefusal(state, me, action) {
  if (!isCommanded(me) || (UNTOLD.includes(action.type) && !action.bonus_action)) return null;
  const witch = memberOf(state, me.summon.by);
  if (!witch) return null;
  const order = orderOf(state, me);
  if (!order) return `${me.name} waits for a command from ${witch.name}.`;
  if (me.summon.source === BOND && !(action.type === 'attack' && action.attack === 'Ill-Wishing')) return `${witch.name} can only command ${me.name} to use Ill-Wishing.`;
  if (!order.target) return null;
  const aimed = [action.target, ...(action.targets ?? [])].filter(Boolean);
  // An area says whom it reaches only once it is aimed.
  if (!aimed.length && action.area) return null;
  return aimed.includes(order.target) ? null : `${me.name} is to go for ${memberOf(state, order.target)?.name ?? 'someone who is gone'}.`;
}

/** What is left of the things it could do, for the tactics: with an order for one creature, only against that one. */
export function servantCan(state, me, can) {
  if (!me || !isCommanded(me)) return can;
  const target = orderOf(state, me)?.target;
  return can.filter(({ action }) => !servantRefusal(state, me, { ...action, target, targets: undefined }))
    .map((entry) => (target ? { ...entry, does: { ...entry.does, only: [target] } } : entry));
}

/** What a command gets done, one entry for each thing it could do: its attacks or, when that is ready, its breath. */
export function serviceOf(state, servant) {
  const { id } = servant;
  const { attacks, save_actions: lines, attacks_per_action: times = 1 } = viewOf(state, id);
  const does = [
    ...attacks.filter(({ name }) => ['Ill-Wishing', 'Claw'].includes(name)).map(({ name }) => ({ ...effectOf(state, { type: 'attack', id, attack: name }), times })),
    ...lines.filter(({ area }) => area).map(({ name }) => effectOf(state, { type: 'save_action', id, ability: name })),
  ].filter((x) => x.damage);
  return { id, feet: speedOf(state, servant) + 5, does };
}
const speedOf = (state, servant) => Math.max(0, ...Object.values(blockOf(state, servant).speed).filter(Number.isFinite));

/** Whom she sends at a creature that she curses: whoever can get to it and hits hardest, or else her familiar. */
export function sentAt(state, me, target) {
  const all = servantsOf(state, me).map((x) => serviceOf(state, x));
  const near = all.filter(({ id, feet }) => feetBetween(state, spaceOf(state, id), spaceOf(state, target)) <= feet);
  const hard = ({ does }) => Math.max(0, ...does.map(({ damage, times = 1, roll }) => (damage.dice + damage.flat + (damage.onCursed ?? 0)) * (roll === 'attack' ? times * (damage.onCursed ? 0.85 : 0.65) : 0.75)));
  const [best] = near.sort((a, b) => hard(b) - hard(a));
  return best ? { ...best, near: true } : all[0] ? { ...all[0], near: false } : null;
}
