// The tactics of Allen's own material at higher levels (Build Plan P35): the witch's charms, omens
// aside (foresight.js), and what her familiar and the spells outside the SRD let someone do.

import { distance } from '../core/grid.js';
import { hitOf } from './react.js';
import { price, shareLost, TURNS, wanted, worth, worthOn } from './score.js';

const nothing = { dice: 0, flat: 0, types: [] };
const saving = (more) => ({ roll: 'save', dc: 0, damage: nothing, range: 60, ...more });
const damage = (dice, type) => ({ dice, flat: 0, types: [type] });
/** What a saved, or failed, saving throw of anyone's is worth, as foresight.js judges it. */
const SAVE = 0.35;

/** What a charm is worth to the witch now, against what answers it. */
function charmWorth(scene, { feature, by, target, total = 0 }, choice) {
  const { me, foes, friends, profile } = scene;
  const find = (id) => [...foes, ...friends].find((x) => x.id === id);
  const dc = me.dc ?? 14;
  const from = find(by);
  const aimed = find(target);
  const foe = from && !from.friend && !from.down ? from : null;
  const kept = (x) => worth({ power: Math.max(x.power, 4) }) * (x === me ? 1 : 0.5 + 0.5 * profile.teamwork);
  switch (feature) {
    case 'Blackthorn':
      if (!foe) return 0;
      return worthOn(scene, { roll: 'none', damage: damage(9, 'piercing') }, foe)
        + (choice ? worthOn(scene, saving({ dc, ability: 'cha', conditions: [{ condition: choice, repeat_save: true }] }), foe) : 0);
    case 'Poppet':
      if (!foe) return 0;
      return worthOn(scene, { roll: 'none', damage: damage(18, 'psychic') }, foe) + worthOn(scene, saving({ dc, ability: 'wis', conditions: [{ condition: 'paralyzed', until: true }] }), foe);
    case 'Hand of Glory': {
      const near = scene.standing.filter((x) => me.space && distance(scene.grid, me.space, x.space) <= 20);
      const does = saving({ dc, ability: 'wis', sleepless: true, conditions: [{ condition: 'unconscious', rounds: 2, ends_on_damage: true }] });
      return near.reduce((sum, x) => sum + worthOn(scene, does, x), 0);
    }
    case 'Puppet Thread': {
      if (!foe) return 0;
      const hurt = saving({ dc, ability: 'wis', damage: damage(16.5, 'psychic') });
      return (aimed?.friend ? shareLost(hitOf(foe), Math.max(1, aimed.left), aimed.max) * kept(aimed) : 0) + worthOn(scene, hurt, foe);
    }
    // The enemy's save fails after all, or a friend's is made.
    case "Witch's Ladder": return foe ? SAVE * worth(foe) : 0;
    case 'Wishbone': return aimed?.friend ? SAVE * kept(aimed) : 0;
    // A spell gone wrong is a whole turn of its caster's, and so is what it does to it.
    case 'Broken Mirror': return foe ? 2 * foe.power : 0;
    case 'Coffin Nail': return foe ? 0.6 * foe.power : 0;
    // The engine recommends these when the damage would take someone down, or a good part of it.
    case 'Corn Dolly': return aimed?.friend && total >= aimed.left ? 1.2 * kept(aimed) : 0;
    case 'Straw Double': return shareLost(total, Math.max(1, me.left), me.max) * kept(me);
    case 'Rekindling': return Math.max(0, 1 - me.left / me.max) * kept(me);
    default: return 0;
  }
}

/** What a charge is worth keeping for: there are a few until a Long Rest, as with the Hagstone. */
const chargeCost = ({ profile }) => 1.2 + 2.5 * (1.1 - profile.spending);

/**
 * A witch's charm, and whom someone under a Crown of Madness attacks.
 * @returns the option, `null` to decline, or `undefined` to leave it to react.js
 */
export function arbanisAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind === 'crown') {
    // The enemy it wants to see hurt most, and never a friend.
    const next = ways.map((option) => ({ option, x: scene.foes.find(({ id }) => option.id === `use:${id}`) })).filter(({ x }) => x && !x.down);
    next.sort((a, b) => wanted(scene, b.x) * worth(b.x) - wanted(scene, a.x) * worth(a.x));
    return next[0]?.option ?? null;
  }
  if (asked?.kind === 'charm') {
    const cost = chargeCost(scene);
    let best = null;
    for (const option of ways) {
      const [, way, choice] = option.id.split(':');
      // A use of Marked Fate leaves the Reaction for something else, and a failed save is sure.
      const value = charmWorth(scene, asked, choice) + (way === 'fate' ? 0.5 : 0) - (choice === 'reroll' ? 1 : 0);
      if (value > cost && !(best?.value >= value)) best = { option, value };
    }
    return best?.option ?? null;
  }
  const feature = asked?.kind === 'before_roll' && asked.d20 === undefined ? asked.feature?.replace(/ \(no Reaction\)$/, '') : null;
  if (feature === 'Evil-Eye Bead') {
    const roller = scene.foes.find(({ id }) => id === asked.by);
    const aimed = scene.friends.find(({ id }) => id === asked.target);
    if (!roller || !aimed) return null;
    // Disadvantage stops about a quarter of all attacks, and each miss costs the attacker 1d6.
    const lost = 0.25 * shareLost(hitOf(roller), Math.max(1, aimed.left), aimed.max) * worth({ power: Math.max(aimed.power, 4) });
    return lost + 0.5 * worthOn(scene, { roll: 'none', damage: damage(3.5, 'psychic') }, roller) > chargeCost(scene) ? ways[0] : null;
  }
  if (feature === 'Witch Bottle') return 0.25 * SAVE * 2 * worth({ power: Math.max(scene.me.power, 4) }) + 2 > chargeCost(scene) ? ways[0] : null;
  return undefined;
}

/** What to do with the familiar and the spells outside the SRD, beside the rest of a turn. */
export function arbanisSteps(scene, { options }) {
  const { me, friends, standing, profile, grid } = scene;
  const steps = [];
  if (!standing.length || !me.space) return steps;
  const kill = profile.priorities.kill / 3;

  // One Shadow: the familiar is back beside her with all its Hit Points.
  const recall = options.find(({ action }) => action.type === 'feature' && action.feature.endsWith(':one-shadow'));
  if (recall) {
    const pet = scene.view.creatures?.find(({ id }) => id === me.familiar) ?? friends.find(({ id }) => id === me.familiar);
    const gone = !pet || pet.down || pet.dead;
    if (gone) steps.push({ value: 8, option: recall, why: 'to call its familiar back' });
  }

  // Crusader's Mantle: 1d4 more with every weapon hit of whoever is near.
  for (const option of options.filter(({ action }) => action.type === 'cast' && action.spell === 'crusaders-mantle')) {
    if (me.concentrating) break;
    const near = friends.filter((x) => !x.down && x.space && distance(grid, me.space, x.space) <= 30);
    const hits = near.reduce((sum, x) => sum + (x.strikes?.length ? 0.65 * Math.max(1, x.attacksPerAction ?? 1) : 0), 0);
    const value = kill * 2.5 * hits * (TURNS - 1) * 0.6 - price(scene, option.does ?? { level: 3, concentration: true });
    if (value > 0) steps.push({ value, option, why: 'to add to every hit' });
    break;
  }

  // Crown of Madness: the action that keeps it up, while its target has somebody to hit.
  const keep = options.find(({ id }) => id === 'spell:again:crown-of-madness');
  if (keep) {
    const held = standing.find(({ id }) => id === keep.target);
    const beside = held && standing.some((x) => x !== held && distance(grid, held.space, x.space) <= 5);
    if (held) steps.push({ value: (beside ? 1.6 : 0.6) * held.power, option: keep, why: 'to keep control of it' });
  }
  return steps;
}
