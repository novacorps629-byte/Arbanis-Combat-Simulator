// The tactics of Allen's own material at higher levels (Build Plan P35): the witch's charms, omens
// aside (foresight.js), and what her familiar and the spells outside the SRD let someone do.

import { distance } from '../core/grid.js';
import { hitOf } from './react.js';
import { curseCost, dangerAt, easeOf, price, shareLost, TURNS, wanted, worth, worthOn } from './score.js';

const nothing = { dice: 0, flat: 0, types: [] };
const saving = (more) => ({ roll: 'save', dc: 0, damage: nothing, range: 60, ...more });
const damage = (dice, type) => ({ dice, flat: 0, types: [type] });
/** What a saved, or failed, saving throw of anyone's is worth, as foresight.js judges it. */
const SAVE = 0.35;

/**
 * What turning a save round is worth: what the spell does on a failure, less the half of its damage that
 * a success leaves. When it isn't a spell that is known, such as a curse at the end of a turn, `usual`.
 */
function turned(stake, usual, does) {
  if (!stake) return usual;
  const { half, damage: { dice, flat, ...damage } } = stake;
  const part = half ? 0.5 : 1;
  return does({ ...stake, roll: 'none', half: false, damage: { ...damage, dice: dice * part, flat: flat * part } });
}

/** A curse by a witch whose curses need Concentration (a test rule), or by any other. */
const holding = (me, does) => ({ ...does, holdsCurse: Boolean(me.holdsCurses) });

/** What a charm is worth to the witch now, against what answers it. */
function charmWorth(scene, asked, choice) {
  const { feature, by, target, total = 0, stake } = asked;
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
        + (choice ? worthOn(scene, saving({ dc, ability: me.curse_save ?? 'cha', conditions: [{ condition: choice, repeat_save: true }] }), foe) - curseCost(scene, holding(me, { dc, ability: me.curse_save ?? 'cha' }), foe) : 0);
    case 'Poppet':
      if (!foe) return 0;
      // In Witch 2.0 it is Paralyzed only for what is left of this turn.
      return worthOn(scene, { roll: 'none', damage: damage(18, 'psychic') }, foe) + (me.mends ? 0.4 : 1) * worthOn(scene, saving({ dc, ability: 'wis', conditions: [{ condition: 'paralyzed', until: true }] }), foe);
    case 'Hand of Glory': {
      const near = scene.standing.filter((x) => me.space && distance(scene.grid, me.space, x.space) <= 20);
      const does = saving({ dc, ability: 'wis', sleepless: true, conditions: [{ condition: 'unconscious', rounds: 2, ends_on_damage: true }] });
      return near.reduce((sum, x) => sum + worthOn(scene, does, x), 0);
    }
    case 'Puppet Thread': {
      if (!foe) return 0;
      // In Witch 2.0 it takes 10 off the roll, and the engine recommends it when that makes it miss.
      const misses = !me.mends || asked.recommended !== false;
      const hurt = saving({ dc, ability: 'wis', damage: damage(16.5, 'psychic') });
      return (aimed?.friend && misses ? shareLost(hitOf(foe), Math.max(1, aimed.left), aimed.max) * kept(aimed) : 0) + worthOn(scene, hurt, foe);
    }
    // The enemy's save fails after all, or a friend's is made.
    // One on a Bandit is lost to the giant beside it.
    case "Witch's Ladder": return foe && worth(foe) >= 0.4 * Math.max(...scene.standing.map(worth)) ? turned(stake, SAVE * worth(foe), (does) => worthOn(scene, does, foe)) : 0;
    case 'Wishbone': return aimed?.friend
      ? turned(stake, SAVE * kept(aimed), ({ damage: { dice, flat }, conditions, modifiers }) => shareLost(dice + flat, Math.max(1, aimed.left), aimed.max) * kept(aimed)
        + (conditions?.length || modifiers?.length ? SAVE * kept(aimed) * (stake.level > 0 ? 1 : 0.2) : 0)) : 0;
    // A spell gone wrong is a whole turn of its caster's, and so is what it does to it.
    case 'Broken Mirror': return foe ? 2 * foe.power : 0;
    case 'Coffin Nail': return foe ? 0.6 * foe.power : 0;
    // The engine recommends these when the damage would take someone down, or a good part of it.
    case 'Corn Dolly': return aimed?.friend && total >= aimed.left ? 1.2 * kept(aimed) : 0;
    case 'Straw Double': return shareLost(total, Math.max(1, me.left), me.max) * kept(me);
    // It heals her familiar as well, when that is within 100 feet.
    case 'Rekindling': return [me, ...friends.filter((x) => x.huntsFor === me.id && !x.down && x.space && me.space && distance(scene.grid, me.space, x.space) <= 100)]
      .reduce((sum, x) => sum + Math.max(0, me.mends ? Math.min(me.mends / x.max, 1 - x.left / x.max) : 1 - x.left / x.max) * kept(x), 0)
      // It also saves whoever this damage would take to 0 Hit Points.
      + (aimed?.friend && total >= aimed.left ? kept(aimed) : 0);
    // It costs the Reaction and no charge, and the curse is a new one for whoever gets it (P36).
    case 'Passed Down': {
      const [condition, to] = (choice ?? '').split('@');
      const next = find(to);
      if (!next || next.friend || next.down) return 0;
      // A Festering Hex starts again with its smallest die, and hurts more with each failed save.
      const [first = 0, ...later] = condition === 'festering-hex' ? me.festers ?? [] : [];
      const does = { dc, ability: me.curse_save ?? 'cha', dire: true, damage: damage((me.bites ?? 0) + first, 'necrotic'), conditions: [{ condition, repeat_save: true }] };
      return worthOn(scene, saving({ ...does, ...(later.length ? { festers: later.slice(0, 3), ...(me.mends ? { sooner: true } : {}) } : {}), ripens: me.ripens ?? 0 }), next) - (condition === 'ill-omen' ? 0 : curseCost(scene, holding(me, does), next));
    }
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
    // The strong ones that turn a save round are for fights that need them.
    const cost = asked.feature === 'Passed Down' ? 0.5 : chargeCost(scene) * (/^save_/.test(asked.moment) ? easeOf(scene) : 1);
    let best = null;
    for (const option of ways) {
      const [, way, choice] = option.id.split(':');
      // A use of Marked Fate leaves the Reaction for something else, and a failed save is sure.
      const value = charmWorth(scene, asked, choice) + (way === 'fate' ? 0.5 : 0) - (choice === 'reroll' ? (scene.me.mends ? 0.5 * charmWorth(scene, asked, choice) : 1) : 0);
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
export function arbanisSteps(scene, { options, bonus = 0 }) {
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

  // A familiar that waits for her command: worth the best it could do on its own turn, right after hers, when that is
  // more than what else she would do with the Bonus Action. It waits below level 5.
  const command = me.waiting && options.find(({ action }) => action.type === 'feature' && action.feature.endsWith(':command-familiar'));
  const sent = command && friends.find(({ id }) => id === me.waiting.id);
  if (sent?.space && !sent.down) {
    const its = { ...scene, me: sent };
    const near = standing.filter((x) => distance(grid, sent.space, x.space) <= sent.speed + 5);
    const blows = sent.strikes.map(({ melee, bonus: hits, damage, types = [] }) => ({ roll: 'attack', bonus: hits, critical: 20, melee, damage: { dice: damage, flat: 0, types } }));
    const value = Math.max(0, ...near.flatMap((x) => [...blows.map((does) => worthOn(its, does, x)), ...me.waiting.spells.map((does) => worthOn(its, does, x) - price(its, does))]));
    if (value > bonus) steps.push({ first: true, value, option: command, why: 'to send its familiar at them' });
  }

  // Witch 2.0: one command, for the familiar or the mephit, whichever does more with it. Its breath catches those beside its target.
  for (const { id, feet, does } of me.servants ?? []) {
    const option = options.find(({ action }) => action.type === 'feature' && action.commands === id && action.feature.endsWith(':command-familiar'));
    const servant = friends.find((x) => x.id === id);
    if (!option || !servant?.space || servant.down) continue;
    const its = { ...scene, me: servant };
    const near = standing.filter((x) => distance(grid, servant.space, x.space) <= feet);
    const value = Math.max(0, ...does.flatMap(({ catches, ...one }) => near.map((x) => worthOn(its, one, x)
      + (catches ? 0.5 * Math.max(0, ...near.filter((y) => y !== x && distance(grid, x.space, y.space) <= 10).map((y) => worthOn(its, one, y))) : 0))));
    if (value > bonus) steps.push({ first: true, value, option, why: `to command ${servant.name}` });
  }

  // Master of the Cauldron: a Healing Draught for someone who needs one, when she has none left (P36).
  // She gives up the brew that is worth the least. It is drunk on a later turn, so it is worth a bit less than
  // healing now, and more for someone who will fall before then.
  const hurt = friends.filter((x) => !x.dead && !x.summoned && x.left < 0.4 * x.max);
  const [makes] = options.filter(({ action, heals }) => heals && action.becomes === 'healing-draught').sort((a, b) => a.kept - b.kept);
  if (makes && !options.some(({ action }) => action.type === 'use_item' && action.item === 'healing-draught')) {
    const gain = Math.max(0, ...hurt.map((x) => 0.8 * worthOn(scene, { roll: 'none', damage: nothing, heal: makes.heals }, x)
      + (x.down || !x.space || dangerAt(scene, x, x.space) < x.left ? 0 : 0.3 * (profile.priorities.heal / 3) * worth({ power: Math.max(x.power, 4) }))));
    if (gain) steps.push({ value: gain - price(scene, { share: 0.4 * makes.kept }), option: makes, why: 'to have something that heals' });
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
    // With nobody in reach it acts as it likes, so only who can still come near it is worth something.
    const near = held && standing.some((x) => x !== held && distance(grid, held.space, x.space) <= 15);
    if (held && near) steps.push({ value: (beside ? 1.6 : 0.3) * held.power, option: keep, why: 'to keep control of it' });
  }
  return steps;
}
