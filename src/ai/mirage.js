// The tactics of the Mirage Walker, Allen's own Ranger subclass: when to leave an image and where,
// when to change places with it, and which blows are worth The Wrong One. And for its enemies: whoever
// can't tell an image from the ranger goes for the nearer of the two, and a clever one who can strikes
// the image first.

import { distance, parseSquare } from '../core/grid.js';
import { plansFor, wayHarm } from './options.js';
import { harm, dangerAt, shareLost, worth, worthOn } from './score.js';

const D6 = 3.5;
/** How many more turns of its own an image should be of use, in a fight that lasts about four rounds. */
const LASTS = 2.5;
/** How often somebody goes for the image, or the ranger needs The Wrong One, while it stands there. */
const SAVES = 0.5;
const LITTLE = 0.05;
/** An image vanishes when its ranger ends its turn farther away than this. */
const LEASH = 60;
/** An enemy this near to an image could strike at whoever walks on from there. */
const REACH = 10;

const spaceOf = ({ at, size, altitude }) => ({ position: parseSquare(at), size, altitude });
const ownImages = ({ me, view }) => (view.images ?? []).filter(({ by }) => by === me.id);
/** The uses of The Wrong One that it has left. */
const usesLeft = ({ me }) => me.mirage?.left ?? 0;

const decoys = new WeakMap();
/** The images that this creature takes for the ranger, as if each were one more of them. */
export function decoysOf(scene) {
  const { view, me, foes, grid } = scene;
  if (!view.images) return [];
  if (!decoys.has(scene)) {
    decoys.set(scene, view.images.filter(({ fools }) => fools).flatMap((image) => {
      const x = foes.find(({ id }) => id === image.by);
      const space = spaceOf(image);
      return x && !x.down ? [{ ...x, id: image.id, space, near: distance(grid, me.space, space), decoy: image.id }] : [];
    }));
  }
  return decoys.get(scene);
}

/** Of a ranger and its images, the one that a fooled enemy goes for: whichever is the nearest. */
export function nearestOf(scene, x) {
  if (!x || !scene.view.images) return x;
  return decoysOf(scene).filter(({ name, side }) => name === x.name && side === x.side)
    .reduce((best, one) => (one.near < best.near ? one : best), x);
}

/** An attack on an image as an option, with what the same attack on the ranger would have been. */
export const atImage = (me, { attack }, x) => ({
  id: `attack:image:${x.decoy}:${attack}`, kind: 'attack', cost: 'attack', label: `${attack} at ${x.name}`,
  action: { type: 'batter', id: me.id, zone: x.decoy, attack },
});

/** What 1d6 more damage once a turn does to the best of these enemies. */
function hazeOn(scene, list = scene.standing) {
  const { me } = scene;
  const blow = (x) => Math.max(0, ...me.strikes.map(({ bonus, melee }) => worthOn(scene, { roll: 'attack', bonus, melee, damage: { dice: D6, flat: 0, types: [] } }, x)));
  // More attacks are more chances for the one hit that it goes with.
  return Math.max(0, ...list.map(blow)) * (1 + 0.3 * Math.min(1, me.attacksPerAction - 1));
}

/** What The Wrong One saves it while an image stands. */
const savesOf = (scene) => (usesLeft(scene) ? SAVES * harm(scene, dangerAt(scene, scene.me, scene.me.space)) : 0);

/** What an image in this place is worth from now on. */
function imageWorth(scene, space) {
  const { me, standing, grid } = scene;
  const beside = standing.filter((x) => x.space && distance(grid, space, x.space) <= 5);
  // Beside an enemy it helps at once. Elsewhere only a Step does, which has to be worth the way.
  const haze = beside.length ? hazeOn(scene, beside) : 0.6 * hazeOn(scene);
  const saves = savesOf(scene);
  // It is no place to end up in, in the middle of them.
  return LASTS * haze + saves * (beside.length > 1 ? 0.5 : 1);
}

/**
 * What walking on after a Step to this space is worth: the best of the places it had in mind that it
 * gets to from there, without the blows that the way from here would cost, if nobody can strike at it
 * there either. Whoever runs away only counts how much farther it still gets.
 */
function onward(scene, space, plans, runs, stand) {
  const { me, standing, grid } = scene;
  const feet = me.speed - me.moved - (me.mirage.reach < 60 ? 15 : 0); // a Step is free from level 7
  if (feet <= 0) return -Infinity;
  if (runs) return stand + feet / 5;
  if (standing.some((x) => x.space && distance(grid, space, x.space) <= REACH)) return -Infinity;
  return Math.max(-Infinity, ...plans.filter(({ place }) => place.move?.provokes?.length && distance(grid, space, place.space) <= feet)
    .map(({ place, value }) => value + wayHarm(scene, place.move) - wayHarm(scene, place.move, true)));
}

/**
 * Leaving an image, a Step, A Blow from Elsewhere, and an enemy who strikes the image first. `bound`
 * is where a teleport is about to take it, and `runs` whether it is getting away from the fight.
 */
export function mirageSteps(scene, { options, uses, best, plans, worthOf, bonus, main, bound = null, runs = false }) {
  const { me, view, standing, profile, grid } = scene;
  if (!standing.length) return [];
  const steps = [];
  if (me.mirage) {
    const images = ownImages(scene);
    const leave = options.find(({ id }) => id.endsWith(':leave-image'));
    const near = images.filter((image) => distance(grid, me.space, spaceOf(image)) <= me.mirage.reach);
    if (leave && near.length < me.mirage.most && !runs) {
      // One that it teleports away from would be gone at the end of this turn.
      const lasts = (space) => !bound || distance(grid, bound, space) <= LEASH;
      const taken = new Set(images.map(({ at }) => at));
      const places = (leave.choose?.to.squares ?? []).filter((at) => !taken.has(at)).map((at) => ({ at, space: { ...me.space, position: parseSquare(at) } }))
        .filter(({ space }) => lasts(space)).map(({ at, space }) => ({ at, value: imageWorth(scene, space) }));
      const own = { at: null, value: lasts(me.space) ? imageWorth(scene, me.space) : 0 };
      const place = places.reduce((a, b) => (b.value > a.value + 1e-9 ? b : a), own);
      // With Hunter's Mark it comes along for the same Bonus Action.
      const along = /hunters-mark/.test(bonus?.use?.entry?.id ?? '');
      const value = place.value - (bonus?.value ?? 0);
      const to = place.at && parseSquare(place.at);
      if (!along && value > 0) {
        steps.push({ first: true, value, option: to ? { ...leave, label: `Leave an Image at ${place.at}`, action: { ...leave.action, to } } : leave, why: 'to be in two places' });
      }
    }
    const strikes = !me.used.action || me.attacksLeft > 0;
    for (const option of options.filter(({ id }) => !me.mirage.blocked && id.includes(':image-step:'))) {
      const image = images.find(({ id }) => option.id.endsWith(`:${id}`));
      if (!image) continue;
      const space = spaceOf(image);
      const there = plansFor(scene, uses, [{ space, move: null, feet: 0, cost: 0 }], worthOf).here;
      // An image that stands beside the target already does as much without a Step.
      const target = there.does.main?.target.x;
      const hazy = target?.space && images.some((one) => distance(grid, spaceOf(one), target.space) <= 5 && one !== image);
      const haze = strikes && target && !hazy && !me.mirage.hazed ? hazeOn(scene, [target]) : 0;
      const beside = best.does.main?.target.x.space && images.some((one) => distance(grid, spaceOf(one), best.does.main.target.x.space) <= 5);
      // A way on which a blow could drop it leads nowhere.
      const deadly = (best.place.move?.provokes ?? []).reduce((sum, id) => sum + (standing.find((x) => x.id === id)?.power ?? 5), 0) >= me.left;
      const value = Math.max(there.value, onward(scene, space, plans, runs, there.value));
      const gain = value + haze - best.value + (deadly ? 0.5 * worth(me) : 0) - (beside && strikes && !me.mirage.hazed ? hazeOn(scene, [best.does.main.target.x]) : 0);
      if (gain > LITTLE) steps.push({ first: true, value: gain, option, why: 'to be somewhere else at once' });
    }
    // The extra attack comes last, because the image goes with it. It can also need the hand that holds
    // the other blade, so what Nick still gives from here comes first.
    const { free } = plansFor(scene, uses.filter(({ entry }) => entry.action?.light_extra), [{ space: me.space, move: null, feet: 0, cost: 0 }], worthOf).here.does;
    if (me.used.action && !me.attacksLeft && !runs && !(free?.value > LITTLE)) {
      const blows = options.filter(({ id }) => id.startsWith('attack:from-image:')).flatMap((option) => {
        const x = standing.find(({ id }) => id === option.target);
        const strike = me.strikes.find(({ name, melee }) => name === option.action.attack && (option.action.thrown ? !melee : true));
        if (!x || !strike) return [];
        // It goes without the ability modifier, which effects.js knows about.
        const own = view.can.find(({ action }) => action.from_image && action.attack === option.action.attack && Boolean(action.thrown) === Boolean(option.action.thrown))?.does;
        const does = own ?? { roll: 'attack', bonus: strike.bonus, critical: 20, melee: strike.melee, damage: { dice: strike.damage, flat: 0, types: [] } };
        return [{ option, value: worthOn(scene, does, x) }];
      });
      const blow = blows.reduce((a, b) => (b.value > a.value ? b : a), { value: 0 });
      // What is lost with the image: the next one takes a Bonus Action.
      const cost = images.length > 1 ? 0 : 0.2 * hazeOn(scene) + savesOf(scene);
      if (blow.value > cost) steps.push({ value: blow.value - cost, option: blow.option, why: 'from where it seems to stand' });
    }
  }
  // "a clever one attacks the image first": with an attack to spare, and only when it knows better.
  const left = me.attacksLeft || (me.used.action ? 0 : me.attacksPerAction);
  if (!runs && view.images && profile.cunning >= 0.6 && left >= 2 && main > LITTLE) {
    for (const image of view.images.filter(({ own, fools, seen }) => !own && !fools && seen)) {
      const ranger = standing.find(({ id }) => id === image.by);
      if (!ranger?.space || distance(grid, ranger.space, spaceOf(image)) > 60) continue;
      const ways = options.filter(({ id }) => id.startsWith(`attack:image:${image.id}:`))
        .map((option) => ({ option, bonus: me.strikes.find(({ name }) => name === option.action.attack)?.bonus ?? -1 }))
        .sort((a, b) => b.bonus - a.bonus);
      if (ways[0]?.bonus >= 0) steps.push({ first: true, value: 2 * LITTLE, option: ways[0].option, why: 'to be rid of the image' });
    }
  }
  return steps;
}

/** The part of its Hit Points that a blow has to take before The Wrong One is worth a use. */
const WORTH_IT = 0.05;

/** What it answers about its images; `undefined` when the question isn't one of these. */
export function mirageAnswer(scene, ways) {
  const { me, foes, view: { asked } } = scene;
  if (!asked) return undefined;
  const { feature, by, target, recommended } = asked;
  // They are listed with the best first.
  if (feature === 'Leave an Image' || feature === 'No Harm Done') return recommended ? ways[0] : null;
  if (feature === 'Which image vanishes') return ways[0];
  if (feature !== 'The Wrong One') return undefined;
  const from = foes.find(({ id }) => id === target || id === by);
  const attacks = from && from.power >= 15 ? 2 : 1;
  const damage = from ? from.power / 0.6 / attacks : 5;
  return shareLost(damage, Math.max(1, me.left), me.max) >= WORTH_IT || me.left < me.max / 2 ? ways[0] : null;
}
