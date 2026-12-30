// The images of a Mirage Walker, Allen's own Ranger subclass: the blow that it can strike from where
// one of them stands, an attack on an image, and what each side makes of them.

import * as engine from '../../engine/dist/index.js';
import { squareName } from '../core/grid.js';
import { context, isDead, memberOf, viewOf } from './fight.js';
import { feetBetween, spaceOf } from './movement.js';
import { isHiddenFrom } from './senses.js';

/** What the engine writes down once a Mirage Walker has struck from an image's space. */
const ELSEWHERE = 'blow-from-elsewhere';
const ATTACKED = 'attack-action';

const imagesOf = (state) => state.encounter.zones.filter(({ after }) => after);
/** The space of an image. */
export const imageSpace = ({ point, area, after }) => ({ position: point, size: Math.max(1, area.size / 5), altitude: after.altitude });
const feetTo = (state, me, zone) => feetBetween(state, spaceOf(state, me.id), imageSpace(zone));
/** The images that a Mirage Walker can change places with now, and those near enough for its Reaction. */
export const imagesInReach = (state, me) => {
  const far = viewOf(state, me.id).rules.includes('nobody_there') ? 60 : 30;
  return imagesOf(state).filter((zone) => zone.by === me.id && feetTo(state, me, zone) <= far);
};

/** Attacks on the images of an enemy, and A Blow from Elsewhere for whoever has images of its own. */
export function addImages(state, me, { add, canPay }) {
  const images = imagesOf(state);
  if (!images.length || !me.position) return;
  const { attacks, rules } = viewOf(state, me.id);
  if (canPay.attack) {
    for (const zone of images.filter(({ by }) => memberOf(state, by)?.side !== me.side)) {
      for (const attack of new Set(attacks.filter(({ granted_only: granted }) => !granted).map(({ name }) => name))) {
        add({
          id: `attack:image:${zone.id}:${attack}`, kind: 'attack', cost: 'attack', label: `${attack} at the image of ${memberOf(state, zone.by).name} (${squareName(zone.point)})`,
          action: { type: 'batter', id: me.id, zone: zone.id, attack },
        });
      }
    }
  }
  if (!rules?.includes('two_places_at_once') || me.features_used.includes(ELSEWHERE)) return;
  if (!canPay.action && !me.features_used.includes(ATTACKED)) return;
  const enemies = state.encounter.combatants.filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !isHiddenFrom(state, me.id, x.id));
  for (const zone of images.filter(({ by }) => by === me.id)) {
    if (feetTo(state, me, zone) > 60) continue;
    for (const { name: attack, weapon, kind, reach, range } of attacks) {
      if (!weapon) continue;
      const ways = kind === 'ranged' ? [[{}, range?.long ?? 0, '']] : [[{}, reach ?? 5, ''], ...(range ? [[{ thrown: true }, range.long, ' (thrown)']] : [])];
      for (const [how, far, word] of ways) {
        for (const { id, name } of enemies.filter((x) => feetBetween(state, imageSpace(zone), spaceOf(state, x.id)) <= far)) {
          add({
            id: ['attack', 'from-image', zone.id, attack, how.thrown && 'thrown', id].filter(Boolean).join(':'), kind: 'attack', cost: 'free',
            label: `${attack}${word} at ${name}, from the image at ${squareName(zone.point)}`, target: id,
            action: { type: 'attack', id: me.id, attack, target: id, from_image: zone.id, ...how },
          });
        }
      }
    }
  }
}

/**
 * The images as a side knows them. `fools`: whether the one who decides takes this one for the ranger.
 * Nobody does who has touched or studied it, or has seen a Mirage Walker's trick before.
 */
export function imagesSeen(state, side, who) {
  const me = who !== null && memberOf(state, who)?.side === side ? memberOf(state, who) : null;
  const images = imagesOf(state).filter(({ by }) => memberOf(state, by)).map((zone) => {
    const by = memberOf(state, zone.by);
    const { position, size, altitude } = imageSpace(zone);
    const shown = { id: zone.id, by: zone.by, at: squareName(position), size, altitude };
    if (by.side === side) return { ...shown, own: true };
    const there = me?.position ? { ...by, id: zone.id, position, altitude } : null;
    const sees = Boolean(there) && !viewOf(state, me.id).conditions.includes('blinded') && engine.seesSpace(state.encounter, context(state), me, there);
    const fools = sees && !engine.knowsImage(state.encounter, context(state), me, zone);
    return { ...shown, own: false, seen: sees, fools };
  });
  return images.length ? { images } : {};
}
