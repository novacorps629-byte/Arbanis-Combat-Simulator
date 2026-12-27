// The tactics of the Sorcerer and the Wizard (SRD 5.2.1 pages 64 to 68 and 80 to 83): which
// Metamagic goes with a spell, whom Sculpt Spells spares, when Innate Sorcery and Dragon Wings
// are worth a Bonus Action, and which dice Empowered Spell rolls again. What each spell can be
// changed with comes with its option (src/rules/metamagic.js).

import { distance } from '../core/grid.js';
import { dangerAt, failChance, getsThrough, harm, has, price, saveOf, shareLost, TURNS, worth, worthOn } from './score.js';

const TRANSMUTABLE = ['acid', 'cold', 'fire', 'lightning', 'poison', 'thunder'];

/** What Sorcery Points cost, as a part of what is left. */
const pointsFor = (scene, { left, free }, points) => (free ? 0 : price(scene, { share: points / Math.max(1, left) }));

/**
 * Whom an area shouldn't hurt, out of the friends in it: as many as Sculpt Spells or Careful Spell
 * can spare, the costliest first.
 * @param {{ x: object, cost: number }[]} hurt the friends in the area, and what it costs to hurt each
 * @returns {{ ids: string[], saved: number, price: number, change: object } | null}
 */
export function sparing(scene, does, hurt) {
  const { sculpts, tricks } = does;
  const most = (list, count) => [...list].sort((a, b) => b.cost - a.cost).slice(0, count);
  const sum = (list) => list.reduce((all, { cost }) => all + cost, 0);
  // "other creatures that you can see": not the Evoker.
  const sculpted = sculpts ? most(hurt.filter(({ x }) => x !== scene.me), sculpts) : [];
  if (sculpted.length) return { ids: sculpted.map(({ x }) => x.id), saved: sum(sculpted), price: 0, change: { sculpt: sculpted.map(({ x }) => x.id) } };
  if (!tricks?.can.includes('careful') || !hurt.length) return null;
  const kept = most(hurt, tricks.spares);
  const cost = pointsFor(scene, tricks, 1);
  if (sum(kept) <= cost) return null;
  const targets = kept.map(({ x }) => x.id);
  return { ids: targets, saved: sum(kept), price: cost, change: named(tricks, { option: 'careful', targets }) };
}

/** A second option of the same spell goes beside the first (Sorcery Incarnate). */
const named = ({ second }, option) => ({ [second ? 'metamagic_more' : 'metamagic']: option });

/** A spell whose damage type a target shrugs off, with one that it doesn't (Transmuted Spell). */
export function transmuted(scene, does, x) {
  const { tricks, damage: { types }, choices, minds } = does;
  // Psychic Spells of the Great Old One (P53) cost nothing.
  const psychic = { ...does, damage: { ...does.damage, types: ['psychic'] } };
  if (minds && getsThrough(scene, does, x) < getsThrough(scene, psychic, x)) return { does: psychic, cost: 0, change: { damage_type: 'psychic' } };
  if (!tricks?.can.includes('transmuted') || choices || !types.length || !types.every((type) => TRANSMUTABLE.includes(type))) return null;
  if (getsThrough(scene, does, x) >= 1) return null;
  const type = TRANSMUTABLE.find((one) => getsThrough(scene, { ...does, damage: { ...does.damage, types: [one] } }, x) >= 1);
  if (!type) return null;
  return { does: { ...does, damage: { ...does.damage, types: [type] } }, cost: pointsFor(scene, tricks, 1), change: named(tricks, { option: 'transmuted', damage_type: type }) };
}

/** Whether one more target is worth a Sorcery Point (Twinned Spell). */
export const twins = (scene, { tricks }, value) => Boolean(tricks?.can.includes('twinned')) && value > pointsFor(scene, tricks, 1);

/**
 * What else to do to a spell that has been chosen: Heightened Spell for one big save, Extended
 * Spell for what it will concentrate on, and Overchannel for the strongest dice.
 * @param {{ use: object, target: object, targets: string[], caught?: string[] }} choice
 */
export function changesFor(scene, { use, target, targets, caught }, already) {
  const { does } = use.entry;
  const change = does.overchannel ? { overchannel: true } : {};
  const { tricks } = does;
  if (!tricks || already.metamagic_more || (already.metamagic && !tricks.second)) return change;
  const { me, foes } = scene;
  // Without its voice there is no other way to cast it (Stolen Voice).
  if (does.unspoken) return { ...change, ...named(tricks, { option: 'subtle' }) };
  if (does.roll === 'save' && tricks.can.includes('heightened')) {
    const at = foes.filter((x) => (caught ?? targets).includes(x.id) && !x.down).sort((a, b) => worth(b) - worth(a))[0] ?? (target.x.friend ? null : target.x);
    if (at) {
      const chance = failChance(does.dc, saveOf(at, does.ability));
      const holds = does.conditions?.length || does.modifiers?.some(({ charmed }) => charmed);
      const lost = holds ? 0.6 * worth(at) : 0.5 * shareLost(does.damage.dice + does.damage.flat, at.left, at.max) * worth(at);
      if ((1 - (1 - chance) ** 2 - chance) * lost > pointsFor(scene, tricks, 2)) return { ...change, ...named(tricks, { option: 'heightened', targets: [at.id] }) };
    }
  }
  const lasting = does.concentration && does.level >= 3 && tricks.can.includes('extended') && dangerAt(scene, me, me.space) > 0;
  if (lasting && tricks.left >= 4) return { ...change, ...named(tricks, { option: 'extended' }) };
  // Nobody counters a spell without words or gestures (page 120), which matters near another caster.
  const watched = does.level >= 3 && foes.some((x) => !x.down && x.spells && x.near <= 60);
  if (watched && tricks.can.includes('subtle') && tricks.left >= 4) return { ...change, ...named(tricks, { option: 'subtle' }) };
  return change;
}

/** What to do before the spells of a turn. See martialSteps for what is given back. */
export function arcaneSteps(scene, { options, elsewhere, wants }) {
  const { me, standing, view } = scene;
  const steps = [];
  if (!standing.length) return steps;
  const spells = view.can.filter(({ kind, does }) => kind === 'spell' && (does.roll === 'attack' || does.roll === 'save'));

  // Innate Sorcery: Advantage on spell attacks and a DC one higher, for a minute (page 65).
  const innate = options.find(({ action }) => action.feature === 'sorcerer:innate-sorcery') ?? options.find(({ action }) => action.feature === 'sorcerer:sorcery-incarnate');
  if (innate && spells.length && elsewhere > 0) {
    const attacks = spells.some(({ does }) => does.roll === 'attack');
    const gain = (attacks ? 0.25 : 0.1) * Math.min(elsewhere, worth(me)) * TURNS * 0.6 - price(scene, { limited: true, share: innate.action.feature.endsWith('incarnate') ? 0.4 : 0.2 });
    if (gain > 0) steps.push({ first: true, value: gain, option: innate, why: 'to cast better' });
  }

  // Dragon Wings: to get away from whoever stands beside it, or to an enemy it can't walk to.
  const wings = options.find(({ action }) => action.feature === 'sorcerer:dragon-wings');
  if (wings && !me.flies) {
    const pressed = standing.some((x) => !x.flies && distance(scene.grid, me.space, x.space) <= 10);
    const value = (wants ? 0.3 * worth(me) : 0) + (pressed ? 0.15 * worth(me) : 0) - price(scene, { limited: true });
    if (value > 0) steps.push({ first: true, value, option: wings, why: wants ? 'to fly to where it wants to be' : 'to fly out of reach' });
  }
  steps.push(...subclassSteps(scene, { options, elsewhere, wants }));
  return steps;
}

/** The Aberrant and Clockwork Sorcerers and the Abjurer (P53, from Allen's sheets), in their own turn. */
function subclassSteps(scene, { options, elsewhere, wants }) {
  const { me, friends, standing } = scene;
  const steps = [];
  const all = (name) => options.filter(({ action }) => action.feature?.endsWith(`:${name}`));
  const points = (amount) => price(scene, { share: amount / Math.max(1, me.sorcery?.left ?? 1) });
  const gap = (x) => (me.space && x.space ? distance(scene.grid, me.space, x.space) : Infinity);
  const threat = (x) => (x.space ? dangerAt(scene, x, x.space) : 0);

  // Wings for a Sorcery Point, for the same reasons as a dragon's.
  const [flesh] = all('revelation-in-flesh');
  if (flesh && !me.flies && !me.winged) {
    const pressed = standing.some((x) => !x.flies && gap(x) <= 10);
    const value = (wants ? 0.3 * worth(me) : 0) + (pressed ? 0.15 * worth(me) : 0) - points(1);
    if (value > 0) steps.push({ first: true, value, option: flesh, why: wants ? 'to fly to where it wants to be' : 'to fly out of reach' });
  }
  // Eyes for whoever is Invisible, before anything else is done with the turn.
  const eyes = flesh ?? options.find(({ action, cost }) => action.spell === 'see-invisibility' && cost === 'bonus_action');
  const lost = standing.filter((x) => has(x, 'invisible') && x.seen === false && (eyes !== flesh || gap(x) <= 60));
  if (eyes && lost.length) {
    const value = 0.4 * Math.max(...lost.map(worth)) - (flesh ? points(1) : price(scene, { limited: true }));
    if (value > 0) steps.push({ first: true, value, option: eyes, why: 'to see who is Invisible' });
  }
  // It hurts everyone around, enemy or friend, and leaves them behind.
  const [implosion] = all('warping-implosion');
  if (implosion && me.implosion) {
    const caught = [...standing, ...friends.filter((x) => x !== me && !x.down)].filter((x) => gap(x) <= 30);
    const hurts = caught.reduce((sum, x) => sum + worthOn(scene, me.implosion, x), 0);
    const value = hurts + 0.5 * harm(scene, threat(me)) - price(scene, { limited: true });
    if (value > 0) steps.push({ value, option: implosion, why: 'to be gone, and leave the damage behind' });
  }
  // Whoever is about to be hurt the most, itself too.
  const wards = all('bastion-of-law').map((option) => ({ option, x: friends.find(({ id }) => id === option.target) })).filter(({ x }) => x && !x.down).map(({ option, x }) => {
    const stops = Math.min(4.5 * option.action.amount, threat(x) * TURNS);
    return { option, x, value: shareLost(stops, Math.max(1, x.left), x.max) * worth(x) - points(option.action.amount) };
  }).sort((a, b) => b.value - a.value);
  if (wards[0]?.value > 0) steps.push({ value: wards[0].value, option: wards[0].option, why: `to ward ${wards[0].x === me ? 'itself' : wards[0].x.name}` });
  // No roll below 10, and no Advantage against it, for a minute.
  const [trance] = all('trance-of-order');
  if (trance && elsewhere > 0) {
    const value = (0.2 * Math.min(elsewhere, worth(me)) + 0.1 * harm(scene, threat(me))) * TURNS * 0.6 - price(scene, { limited: true });
    if (value > 0) steps.push({ first: true, value, option: trance, why: 'to leave nothing to chance' });
  }
  // The ward takes damage as its own Hit Points would. A slot costs less without the action that goes with a spell.
  if (threat(me) > 0) {
    const mends = all('arcane-ward').map((option) => ({ option, value: shareLost(Math.min(2 * option.action.amount, threat(me) * TURNS), Math.max(1, me.left), me.max) * worth(me) - 0.6 * price(scene, { level: option.action.amount }) })).sort((a, b) => b.value - a.value);
    if (mends[0]?.value > 0) steps.push({ value: mends[0].value, option: mends[0].option, why: 'to mend its ward' });
  }
  return steps;
}

/** Empowered Spell and Seeking Spell, asked once the dice are on the table. */
export function arcaneAnswer(scene, ways) {
  const { asked } = scene.view;
  if (!['empowered_spell', 'seeking_spell'].includes(asked?.kind)) return undefined;
  const { me } = scene;
  const left = me.sorcery?.left ?? 1;
  const points = price(scene, { share: 1 / Math.max(1, left) });
  if (asked.kind === 'seeking_spell') return asked.level > 0 || left > 5 || points < 0.2 ? ways[0] : null;
  return asked.amount >= 2.5 + points ? ways[0] : null;
}
