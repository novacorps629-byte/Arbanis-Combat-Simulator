// What a creature can do besides attacking, moving and the plain actions: class features, spells
// that ask for more than a target, carried items, and what a spell leaves behind to be used
// again. legalOptions (fight.js) calls these and keeps only what the rules allow, so an entry
// here may still be refused. Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';
import { placeArea } from '../core/area.js';
import { parseDice } from '../core/dice.js';
import { key, spaceSquares, squareName } from '../core/grid.js';
import { fromDouble } from './double.js';
import { laidBy, offerCauldron } from './cauldron.js';
import { effectOf, itemCasting } from './effects.js';
import { around, castingFor, context, engineCheck, isDead, memberOf, viewOf } from './fight.js';
import { otherWeapons } from './hands.js';
import { handWords, typeAgainst } from './higher-options.js';
import { canShine, holyWays, offerLayOnHands, offerSacredWeapon } from './holy.js';
import { inventoryOf, quickly } from './item-options.js';
import { imageSpace, imagesInReach } from './mirage.js';
import { feetBetween, spaceOf } from './movement.js';
import { offerCompanion, placesNear } from './nature.js';
import { isHiddenFrom } from './senses.js';
import { offerVerses } from './song.js';
import { squaresToAppear } from './spell-options.js';
import { offerLines, offerMoves, offerRings } from './threshold.js';
import { isSecond, laysAndSends, orderOf, sentAt, servantsOf } from './witch-two.js';

/** Making Death Saving Throws: at 0 Hit Points, not dead and not Stable. */
const isDying = (state, { character }) => {
  if (character === null) return false;
  const { hp, stable, dead } = state.characters[character].state;
  return hp.current === 0 && !stable && !dead;
};
const byName = (state, id) => memberOf(state, id).name;
const conditionName = (state, id) => around(state).catalog.conditions[id]?.name ?? id;
const sheetOf = (state, { character }) => {
  if (character === null) return null;
  const { build, state: now } = state.characters[character];
  return engine.computePlaySheet(build, now, around(state).catalog);
};
const others = (state, me, { ally }) =>
  state.encounter.combatants.filter((x) => (x.side === me.side) === ally && x.id !== me.id && !isDead(state, x) && x.position && (ally || !isHiddenFrom(state, me.id, x.id)));

/** What an option does, in numbers the tactics can weigh: the average damage and healing. */
const doing = (more) => ({ roll: 'none', damage: { dice: 0, flat: 0, types: [] }, ...more });
const averageDice = (dice) => parseDice(dice).groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, 0);
const average = (dice) => averageDice(dice) + parseDice(dice).modifier;

/** What Grasping Vine does to whoever it holds, for the tactics (P35). */
export const GRIPPED = { condition: 'grappled', until: null, escape: 'either' };

/** A lasting force's attack (Spiritual Weapon) with the slot it was cast with. */
function forceDoes(state, me, spell, zone) {
  const [item, power] = spell.id.split('--');
  const casting = spell.item_power ? itemCasting(state, me.id, around(state).catalog.magic_items[item].powers.find(({ id }) => id === power))
    : castingFor(state, me.id, spell);
  const { damage, upcast, attack, save, drags, grips } = spell.mechanics;
  const above = zone.force.slot_level - spell.level;
  return doing({
    roll: 'attack', bonus: casting.attack_bonus, critical: 20, melee: attack === 'melee', range: zone.force.moves + (zone.force.reach ?? 5),
    ...(drags ? { drags } : {}), ...(grips ? { conditions: [GRIPPED] } : {}),
    damage: {
      dice: damage.reduce((sum, { dice }) => sum + averageDice(dice), 0) + above * (upcast?.damage ?? []).reduce((sum, { dice }) => sum + averageDice(dice), 0),
      flat: damage.reduce((sum, { bonus }) => sum + (bonus ?? 0), 0) + (damage.some((part) => part.add_modifier) ? casting.modifier : 0),
      types: damage.map(({ type }) => type),
    },
  });
}

/** Whether a spell only does its targets good, so that it's offered for one's own side alone. */
export const isHelpful = (mechanics) =>
  Boolean(mechanics) && !mechanics.save && !mechanics.attack && !mechanics.mark &&
  Boolean(mechanics.heal || mechanics.lasts || mechanics.modifiers?.length || mechanics.removes || mechanics.weapon_bonus || mechanics.stabilizes || mechanics.grants || mechanics.revives || mechanics.forms
    || mechanics.temp_hp || mechanics.lifts_curses || mechanics.cures || mechanics.rests || mechanics.restores_slot || mechanics.makes_slot);

/**
 * The ways to cast a spell on one target: the word of a Command, the weapon of Magic Weapon, the
 * condition Lesser Restoration ends. Most spells have just one, with nothing to choose. `choose` is
 * what else there is.
 * @returns {{ name?: string, change: object, choose?: object }[]}
 */
export function castWays(state, mechanics, target) {
  const holy = holyWays(state, mechanics, target);
  if (holy) return holy;
  if (mechanics?.commands) return mechanics.commands.map((word) => ({ name: word, change: { word } }));
  if (mechanics?.forms) return Object.keys(mechanics.forms).map((word) => ({ name: word, change: { word } }));
  if (mechanics?.removes) {
    const { conditions } = engine.encounterCombatant(state.encounter, target, context(state));
    return mechanics.removes.filter((id) => conditions.includes(id)).map((condition) => ({ name: conditionName(state, condition), change: { condition } }));
  }
  if (mechanics?.weapon_bonus) {
    const lines = sheetOf(state, memberOf(state, target))?.attacks.filter(({ weapon }) => weapon) ?? [];
    return [...new Set(lines.map(({ name }) => name))].map((weapon) => ({ name: weapon, change: { weapon } }));
  }
  return [{ change: {} }];
}

/** The squares beside a target, or its own, where a spell's force so `wide` can attack it, nearest first. */
export function forcePoints(state, target, from, wide = 1) {
  const space = spaceOf(state, target);
  const { x, y } = space.position;
  const points = [];
  for (let dx = -wide; dx <= space.size; dx++) for (let dy = -wide; dy <= space.size; dy++) points.push({ x: x + dx, y: y + dy });
  const feet = (at) => Math.max(Math.abs(at.x - from.x), Math.abs(at.y - from.y));
  return points.sort((a, b) => feet(a) - feet(b));
}

/**
 * Where a vine that reaches so many feet can come up to pull a target: beside its caster or on the
 * way to it, the nearest to the caster first (Grasping Vine).
 */
export function vinePoints(state, target, from, reach = 30) {
  const { position } = spaceOf(state, target);
  const points = forcePoints(state, target, from);
  for (let feet = 10; feet <= reach; feet += 5) points.unshift(towards(position, from, feet / 5));
  return points;
}

/** Where a Cube, `side` squares wide, starts from a creature and covers a square (Thunderwave), the most centred first. */
export function cubesBeside(state, me, side, at) {
  const { position, size } = spaceOf(state, me.id);
  const points = [];
  for (let x = at.x - side + 1; x <= at.x; x++) {
    for (let y = at.y - side + 1; y <= at.y; y++) {
      const gap = Math.max(position.x - (x + side), x - (position.x + size), position.y - (y + side), y - (position.y + size));
      if (gap === 0) points.push({ x, y });
    }
  }
  const off = ({ x, y }) => Math.hypot(x + (side - size) / 2 - position.x, y + (side - size) / 2 - position.y);
  return points.sort((a, b) => off(a) - off(b)).map((point) => ({ point }));
}

/**
 * The options of one of the engine's feature entries: who it can be used on, and what has to be
 * chosen with it. `add` returns whether the option was allowed.
 */
export function addFeature(state, me, entry, { add, canAimAt }) {
  const { action, cost } = entry;
  const feature = sheetOf(state, me)?.actions.find(({ key }) => key === action.feature);
  // Stoop (Blood Hawk): a strike comes with Step of the Wind, after a run.
  const stoops = feature.key === 'monk:step-of-the-wind' && viewOf(state, me.id).rules.includes('stoop') ? { stoops: { attack: 'Unarmed Strike', feet: 20 } } : {};
  const offer = (change = {}, { label = entry.label, ...more } = {}) =>
    add({ kind: 'feature', cost, label, ...stoops, ...more, action: { ...action, ...change } });
  const enemies = () => others(state, me, { ally: false });
  const types = feature.save?.damage?.types ?? [];

  // Offered at its own moment, as an attack's follow-up or after a roll.
  if (feature.teleports || feature.modifies_roll || feature.after_damage_reduced || feature.spreads_mark || feature.protects) return;
  if (feature.subclass && !feature.many) {
    offerSubclass(state, me, feature, entry, { offer, canAimAt });
    return;
  }
  if (feature.cauldron) {
    offerCauldron(state, me, feature, { offer, placesNear, doseOf });
    return;
  }
  if (feature.key === 'druid:wild-companion') {
    offerCompanion(state, me, entry, add);
    return;
  }
  if (feature.restores?.for_slot) {
    // Wild Resurgence (page 43) and Font of Inspiration (page 32): a spell slot for a use.
    for (const { level } of sheetOf(state, me).play.spell_slots.filter(({ level: of }) => of >= (feature.restores.slot_from ?? 1))) offer({ level }, { label: `${entry.label} (level ${level})` });
    return;
  }
  if (feature.restores?.for_pact_slot) {
    offer({}, { label: entry.label });
    return;
  }
  if (feature.binds_blade) {
    // Pact of the Blade (SRD p. 74): conjure a melee weapon or bond with a carried magic weapon.
    const weapons = Object.values(around(state).catalog.weapons).filter((w) => w.kind === 'melee').map((w) => w.id);
    offer({ weapon: 'longsword' }, { label: `${entry.label} (Longsword)`, choose: { weapon: weapons } });
    for (const line of sheetOf(state, me).attacks.filter((a) => a.item && a.kind === 'melee')) {
      offer({ item: line.item }, { label: `${entry.label} (${line.name})` });
    }
    return;
  }
  // A summoned creature that such a hit took to 0 Hit Points is gone already.
  const isFoeStill = (id) => {
    const x = memberOf(state, id);
    return Boolean(x) && x.side !== me.side && !isDead(state, x);
  };
  if (feature.eldritch_smite) {
    const hitIds = [...new Set((me.pact_hits ?? []).map((x) => x.on))];
    for (const id of hitIds) {
      if (isFoeStill(id)) {
        offer({ target: id }, { label: `${entry.label} on ${byName(state, id)}`, target: id, choose: { prone: [true, false] } });
      }
    }
    return;
  }
  if (feature.lifedrinker) {
    const hitIds = [...new Set((me.pact_hits ?? []).map((x) => x.on))];
    for (const id of hitIds) {
      if (isFoeStill(id)) {
        offer({ target: id, damage_type: 'necrotic' }, { label: `${entry.label} on ${byName(state, id)}`, target: id, choose: { damage_type: ['necrotic', 'psychic', 'radiant'], heal: [true, false] } });
      }
    }
    return;
  }
  if (feature.hurls_through_hell) {
    const hitIds = [...new Set(me.hits ?? [])];
    for (const id of hitIds) {
      if (isFoeStill(id)) {
        offer({ target: id }, { label: `${entry.label} on ${byName(state, id)}`, target: id });
      }
    }
    return;
  }
  if (feature.commands_familiar) {
    const fam = state.encounter.combatants.find((x) => x.summon?.by === me.id && x.summon.source === 'find-familiar' && !isDead(state, x) && x.position);
    if (!fam) return;
    const famView = viewOf(state, fam.id);
    for (const line of famView.attacks) {
      const reach = line.kind === 'melee' ? (line.reach ?? 5) : (line.range?.long ?? line.range?.normal ?? 5);
      for (const x of enemies()) {
        if (feetBetween(state, spaceOf(state, fam.id), spaceOf(state, x.id)) > reach) continue;
        const choose = fam.summon.chain_master ? { damage_type: [line.damage_type, 'necrotic', 'radiant'] } : undefined;
        offer({ target: x.id, familiar: fam.id, attack: line.name }, { label: `${entry.label}: ${fam.name} ${line.name} at ${x.name}`, target: x.id, ...(choose ? { choose } : {}) });
      }
    }
    return;
  }
  if (feature.shelters) {
    shelter(state, me, feature, offer);
    return;
  }
  if (feature.carries) {
    // "you can choose a willing creature within 5 feet of yourself that is Large or smaller" (page 51).
    offer({ target: undefined });
    for (const x of others(state, me, { ally: true }).filter((y) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, y.id)) <= feature.range)) {
      offer({ target: x.id }, { label: `${entry.label}, taking ${x.name} along`, target: x.id });
    }
    return;
  }
  if (feature.hallows) {
    offerSacredWeapon(state, me, entry, offer);
    return;
  }
  if (feature.slot_restores) {
    offer({ slot_restores: undefined }, { label: `${feature.name}` });
    return;
  }
  if (offerLayOnHands(state, me, feature, entry, { offer, canAimAt })) return;
  if (feature.shares) {
    shareOut(state, me, feature, offer);
    return;
  }
  if (feature.area?.shape === 'sphere') {
    burst(state, me, feature, entry.label, offer);
    return;
  }
  if (feature.area) {
    // Shown aimed at the nearest enemy it can reach, like a spell's area.
    const gap = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id));
    const reached = enemies().filter((x) => gap(x) <= feature.area.size).sort((a, b) => gap(a) - gap(b));
    reached.some(({ position: { x, y } }) => offer({ area: { toward: { x, y } } }, { choose: { area: feature.area } }));
    return;
  }
  if (feature.many) {
    const wanted = feature.creature_types.map((type) => type.toLowerCase());
    // An Emanation doesn't reach anyone behind Total Cover (page 177).
    const covered = (x) => feature.emanates && engine.coverBetween(state.encounter, context(state), me, x).degree === 'total';
    const reached = enemies().filter((x) =>
      !covered(x) &&
      feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= (feature.range ?? Infinity) &&
      (!wanted.length || wanted.includes(engine.creatureTypeOf(context(state), x).toLowerCase())));
    // Abjure Foes is for so many of them, and only those in sight: the nearest first.
    const gap = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id));
    const all = (feature.sees ? reached.filter((x) => engine.canSee(state.encounter, context(state), me, x)).sort((a, b) => gap(a) - gap(b)) : reached).map(({ id }) => id);
    const targets = all.slice(0, feature.most ?? all.length);
    // Radiance of the Dawn ends magical Darkness with no enemy near, too.
    if (!targets.length && feature.subclass === 'radiance_of_the_dawn' && state.encounter.zones.some(({ spell, point }) => spell === 'darkness' && point && feetBetween(state, spaceOf(state, me.id), { position: { x: Math.floor(point.x), y: Math.floor(point.y) }, size: 1, altitude: 0 }) <= 30 + 15)) offer({ targets: [] }, { label: `${entry.label}, to end the Darkness` });
    if (targets.length) offer({ targets }, all.length > 1 ? { choose: { targets: all, count: Math.min(all.length, feature.most ?? all.length) } } : {});
    return;
  }
  if (feature.target === 'self') {
    offer();
    return;
  }
  const spell = feature.cast && around(state).catalog.spells[feature.cast.spell]?.mechanics;
  const helps = feature.heal || feature.removes.length || feature.inspiration_die || isHelpful(spell);
  const aims = state.encounter.combatants.filter((x) => !isDead(state, x) && canAimAt(x.id) && (x.side === me.side) === Boolean(helps));
  const sends = laysAndSends(sheetOf(state, me), feature);
  const both = sends ? servantsOf(state, me).map(({ id }) => id) : [];
  for (const { id } of aims) {
    for (const type of types.length > 1 ? types : [undefined]) {
      const label = `${entry.label}${type ? ` (${type})` : ''} on ${byName(state, id)}`;
      // Witch 2.0, from level 5: "When you use a Bonus Action to lay a curse", her familiar or her mephit goes for it too.
      const sent = sends && sentAt(state, me, id);
      offer({ target: id, ...(type ? { damage_type: type } : {}), ...(sent ? { commands: sent.id } : {}) }, { label, target: id, ...(sent && both.length > 1 ? { choose: { commands: both } } : {}) });
    }
  }
}

/** What a subclass outside the SRD can do in its turn (P50 to P53): whom it is for, and whether it can now. */
function offerSubclass(state, me, feature, entry, { offer, canAimAt }) {
  const { subclass: what } = feature;
  const sheet = sheetOf(state, me);
  const from = spaceOf(state, me.id);
  const on = (list) => {
    for (const x of list.filter(({ id }) => canAimAt(id))) {
      if (!x.position || (feature.range && feetBetween(state, from, spaceOf(state, x.id)) > feature.range)) continue;
      offer({ target: x.id }, { label: `${entry.label} ${what === 'bait_and_switch' ? 'with' : 'on'} ${x.name}`, target: x.id });
    }
  };
  const second = SECOND[what];
  if (second) return second({ state, me, sheet, feature, entry, offer, on });
  if (MANEUVERS.includes(what) && !engine.superiorityOf(sheet, me.features_used)) return;
  if (what === 'warrior_of_the_gods') {
    // As many of its d12s as it takes to be whole again, on average.
    const { spent, max } = sheet.play.uses.find(({ key }) => key.endsWith(':warrior-of-the-gods'));
    const { hp, max_hp: most } = viewOf(state, me.id);
    const amount = Math.min(max - spent, Math.ceil((most - hp) / 6.5));
    if (amount > 0) offer({ amount }, { choose: { amount: max - spent }, does: doing({ heal: Math.min(6.5 * amount, most - hp), range: 0, limited: true, share: amount / (max - spent) }) });
  } else if (what === 'rage_of_the_gods') {
    if (me.toggled_on.some((key) => key.endsWith(':rage'))) offer();
  } else if (what === 'ear_in_every_room') {
    on(state.encounter.combatants.filter((x) => x.verse?.by === me.id && x.id !== me.id));
  } else if (what === 'battle_magic') {
    if (me.features_used.includes('cast-with-an-action')) offer();
  } else if (what === 'know_your_enemy') {
    const known = new Set(state.encounter.marks.filter(({ kind }) => kind === 'known').map(({ on: id }) => id));
    on(others(state, me, { ally: false }).filter(({ id }) => !known.has(id)));
  } else if (what === 'settle_up' || what === 'settle_up_with_slot') {
    // Toward a balance it can pay a part: all it can spare, or less.
    const { balance = 0 } = state.characters[me.character].state.debt ?? {};
    const rest = Math.max(0, balance - (what === 'settle_up' ? 0 : 3 * sheet.proficiency_bonus));
    const most = Math.min(rest, viewOf(state, me.id).hp - 1);
    if (!balance || most < 1) offer();
    else offer({ amount: most }, { label: `${entry.label} (${most} Hit Points)`, choose: { amount: most } });
  } else if (what === 'study_opponent') {
    const known = new Set(state.encounter.marks.filter(({ kind, by }) => kind === 'studied' && by === me.id).map(({ on: id }) => id));
    on(others(state, me, { ally: false }).filter(({ id }) => !known.has(id)));
  } else if (feature.target === 'self') offer();
  else on(others(state, me, { ally: ['rally', 'bait_and_switch', 'commanders_strike'].includes(what) }));
}
/** The turns that wait for another subclass's own moment, or for a place to go: the second group (P53). */
/** The Sorcery Points it has left, and the uses of something else. */
const usesOf = (sheet, id) => {
  const { max = 0, spent = 0 } = sheet.play.uses.find(({ key }) => key.endsWith(`:${id}`)) ?? {};
  return max - spent;
};
const pointsOf = (sheet) => usesOf(sheet, 'sorcery-points');
/** How far a square is from the nearest enemy, up to 60 feet. */
const clear = (state, me, at) => Math.min(60, ...others(state, me, { ally: false }).map((x) => {
  const { position: { x: left, y: top } } = spaceOf(state, x.id);
  return 5 * Math.max(Math.abs(at.x - left), Math.abs(at.y - top));
}));
/** Whoever is on the hook of a Wyrmguard. */
const onHook = (state, me) => {
  const hook = state.encounter.effects.find(({ source, condition }) => source === me.id && condition === 'hooked');
  return hook && state.encounter.combatants.find(({ id }) => id === hook.target);
};
/** Whether someone stands in the square area, `side` squares wide, that starts at a point. */
const touches = (at, side, { position: { x, y }, size }) => x < at.x + side && x + size > at.x && y < at.y + side && y + size > at.y;
/** What a Wild Magic Surge has left going on for someone. */
const surging = (state, { id }, word) => state.encounter.marks.some((m) => m.kind === 'surge' && m.on === id && m.word === word);
/** A Beast Master's companion, while it is up, and what it has been told to do on its turn. */
export const beastOf = (state, me, source = ':primal-companion') => state.encounter.combatants.find((x) => x.summon?.by === me.id && x.summon.source.endsWith(source) && !isDead(state, x));
/**
 * A witch's familiar that waits for her command, while it is up. Below level 5 it attacks and casts only when she
 * spends her Bonus Action on it (Allen, 31 December 2026). From level 5 she has no such command, and it acts freely.
 */
export function waitingFamiliar(state, me) {
  const pet = beastOf(state, me, ':familiar-bond');
  return pet && state.characters[me.character] && sheetOf(state, me).actions.some(({ key }) => key === 'witch:command-familiar') ? pet : undefined;
}
export const heeds = (state, beast) => state.encounter.marks.find(({ kind, on }) => kind === 'heeding' && on === beast.id)?.word;

/** Last of the Guard (Fallen Spire) is active. */
const isLastGuard = (sheet) => sheet.toggles.some(({ key, active }) => active && key.endsWith(':last-of-the-guard'));

const SECOND = {
  // The Wyrmguard. Its chain is 30 feet long until Ground It.
  throw_hook({ state, me, sheet, entry, offer }) {
    if (me.attacks_left > 0 && me.features_used.includes('wyrmhook-thrown')) return;
    const chain = sheet.rules.includes('ground_it') ? 60 : 30;
    for (const x of others(state, me, { ally: false })) {
      if (x.position && feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= chain) offer({ target: x.id }, { label: `${entry.label} at ${x.name}`, target: x.id });
    }
  },
  haul({ state, me, entry, offer }) {
    const x = onHook(state, me);
    if (x) offer({}, { label: `${entry.label}: pull ${x.name} closer` });
  },
  haul_down({ state, me, entry, offer }) {
    const x = onHook(state, me);
    if (x?.altitude > 0) offer({}, { label: `${entry.label}: pull ${x.name} straight down` });
  },
  let_go({ state, me, entry, offer }) {
    const x = onHook(state, me);
    if (x) offer({}, { label: `${entry.label} in ${x.name}` });
  },
  first_song({ state, me, entry, offer }) {
    offerVerses(state, me, entry, offer);
  },
  sing_on({ state, me, entry, offer }) {
    offerVerses(state, me, entry, offer);
  },
  leave_image({ state, me, entry, offer }) {
    const own = { ...me.position, altitude: me.altitude };
    const there = viewOf(state, me.id).rules.includes('nobody_there') ? toEnemies(state, me, squaresToAppear(state, me, 30)) : [];
    if (there.length) offer({}, { label: `${entry.label}, within 30 feet`, choose: { to: { feet: 30, squares: [own, ...there].map(squareName) } } });
    else offer();
  },
  image_step({ state, me, offer }) {
    if (me.features_used.includes('mirage-step')) return;
    const others = state.encounter.combatants.filter((x) => x !== me && x.position && !isDead(state, x) && engine.canSee(state.encounter, context(state), me, x));
    for (const image of imagesInReach(state, me).filter(({ point: { x, y } }) => x !== me.position.x || y !== me.position.y)) {
      // It knows that there is no room, unless it can't see whoever is there.
      if (others.some((x) => feetBetween(state, imageSpace(image), spaceOf(state, x.id)) === 0)) continue;
      const { id, point } = image;
      const at = squareName(point);
      offer({ to: { x: point.x, y: point.y } }, { id: `feature:ranger:image-step:${id}`, label: `Step: trade places with the image at ${at}` });
    }
  },
  kindle_lamp({ state, me, offer }) {
    const { play } = sheetOf(state, me);
    const left = (name) => play.uses.some(({ key: id, max, spent }) => id.endsWith(`:${name}`) && spent < max);
    // Once it has gone dark there is no kindling it before a rest.
    if (play.uses.some(({ key: id }) => id.endsWith(':lamp-goes-dark')) && !left('lamp-goes-dark')) return;
    if (left('kindling')) offer();
    else {
      const level = play.spell_slots.find(({ total, spent }) => spent < total)?.level ?? play.pact_magic?.slot_level;
      if (level) offer({}, { label: `Kindle the Lamp (a level ${level} spell slot)` });
    }
  },
  the_reckoning({ state, me, sheet, offer }) {
    if (!sheet.toggles.some(({ key: id, active }) => active && id.endsWith(':rage'))) return;
    const near = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= 30;
    if (others(state, me, { ally: false }).some((x) => x.position && near(x) && engine.canSee(state.encounter, context(state), me, x))) offer();
  },
  hold_the_threshold({ state, me, sheet, entry, offer }) {
    // With Last of the Guard the same line costs no Channel Divinity.
    if (!isLastGuard(sheet)) offerLines(state, me, entry, offer);
  },
  move_the_line({ state, me, entry, offer }) {
    if (!me.line_moved) offerMoves(state, me, entry, offer);
  },
  close_the_ring({ state, me, entry, offer }) {
    offerRings(state, me, entry, offer);
  },
  last_of_the_guard({ state, me, entry, offer }) {
    offerLines(state, me, { ...entry, label: `${entry.label}, with a line` }, offer);
    offer({}, { label: entry.label });
  },
  every_door_is_yours({ state, me, sheet, entry, offer }) {
    if (isLastGuard(sheet)) offerLines(state, me, entry, offer);
  },
  surge_teleport({ state, me, offer }) {
    if (!surging(state, me, 'hops')) return;
    const squares = squaresToAppear(state, me, 20);
    if (squares.length) offer({ to: squares[0] }, { choose: { to: { feet: 20, squares: squares.map(squareName) } } });
  },
  revelation_in_flesh({ sheet, entry, offer }) {
    // One change to the body for a point; more at once when they are chosen by hand.
    const most = Math.min(4, pointsOf(sheet));
    if (most) offer({ amount: 1 }, { label: `${entry.label} (Sorcery Points)`, choose: { amount: most } });
  },
  warping_implosion({ state, me, sheet, offer }) {
    if (!usesOf(sheet, 'warping-implosion')) return;
    const near = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= 30;
    const caught = others(state, me, { ally: false }).filter(near);
    // It gets away from those it leaves behind.
    const squares = squaresToAppear(state, me, 120).sort((a, b) => clear(state, me, b) - clear(state, me, a));
    if (squares.length && caught.length) offer({ to: squares[0] }, { target: caught[0].id, choose: { to: { feet: 120, squares: squares.map(squareName) } } });
  },
  bastion_of_law({ state, me, sheet, entry, offer }) {
    const most = Math.min(5, pointsOf(sheet));
    if (!most) return;
    const warded = new Set(state.encounter.marks.filter(({ kind }) => kind === 'bastion').map(({ on: id }) => id));
    for (const x of sideOf(state, me, true)) {
      if (warded.has(x.id) || !x.position || feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) > 30) continue;
      offer({ target: x.id, amount: most }, { label: `${entry.label} on ${x.name} (${most}d8)`, target: x.id, choose: { amount: most } });
    }
  },
  arcane_ward({ sheet, entry, offer }) {
    const spent = (id) => sheet.play.uses.find(({ key }) => key.endsWith(`:${id}`))?.spent ?? 0;
    if (!spent('arcane-ward-made') || !spent('arcane-ward')) return;
    for (const { level, spent: gone, total } of sheet.play.spell_slots) {
      if (gone < total) offer({ amount: level }, { label: `${entry.label} (level ${level} slot, ${2 * level} Hit Points)` });
    }
  },
  clockwork_cavalcade({ state, me, sheet, offer }) {
    if (!usesOf(sheet, 'clockwork-cavalcade')) return;
    const side = sideOf(state, me, true).filter((x) => x.position);
    const lost = (x) => {
      const { hp, max_hp: whole } = viewOf(state, x.id);
      return whole - hp;
    };
    const inside = (at) => side.filter((x) => x.id === me.id || touches(at, 6, spaceOf(state, x.id)));
    const heals = (at) => inside(at).reduce((sum, x) => sum + lost(x), 0);
    const cubes = side.flatMap((x) => cubesBeside(state, me, 6, spaceOf(state, x.id).position).map(({ point }) => point));
    const [best] = cubes.map((at) => ({ at, heal: Math.min(100, heals(at)) })).sort((a, b) => b.heal - a.heal);
    if (!best?.heal) return;
    // Whoever is worst off gets the most of it.
    const part = Math.min(1, 100 / heals(best.at));
    const parts = inside(best.at).filter(lost).map((x) => ({ target: x.id, does: doing({ heal: Math.round(part * lost(x)) }) }));
    offer({ to: best.at }, { does: doing({ heal: parts[0].does.heal, range: 30, limited: true, share: 1, parts }) });
  },
  healing_light({ state, me, sheet, entry, offer }) {
    // As many d6s as it takes for each to be whole again, on average, up to the Charisma modifier.
    const { spent, max } = sheet.play.uses.find(({ key: id }) => id.endsWith(':healing-light'));
    const most = Math.min(max - spent, Math.max(1, viewOf(state, me.id).modifiers.cha));
    for (const x of sideOf(state, me, true)) {
      if (!x.position || feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) > 60 || (x.id !== me.id && isHiddenFrom(state, me.id, x.id))) continue;
      const { hp, max_hp: whole } = viewOf(state, x.id);
      const amount = Math.min(most, Math.ceil((whole - hp) / 3.5));
      if (amount <= 0) continue;
      offer({ target: x.id, amount }, {
        label: `${entry.label} on ${x.name} (${amount}d6)`, target: x.id, choose: { amount: most },
        does: doing({ heal: Math.min(3.5 * amount, whole - hp), range: 60, limited: true, share: amount / max }),
      });
    }
  },
  travel_along_the_tree({ state, me, sheet, feature, entry, offer }) {
    const raging = sheet.toggles.some(({ key: id, active }) => active && id.endsWith(':rage'));
    if (feature.economy === 'free' ? !me.toggled_on.some((id) => id.endsWith(':rage')) : !raging) return;
    const { spent, max } = sheet.play.uses.find(({ key: id }) => id.endsWith(':travel-along-the-tree'));
    const go = (feet, change, more) => {
      const squares = toEnemies(state, me, squaresToAppear(state, me, feet));
      if (squares.length) offer({ to: squares[0], ...change }, { ...more, choose: { to: { feet, squares: squares.map(squareName) }, ...more.choose } });
    };
    go(60, {}, { label: `${feature.name}, up to 60 feet` });
    if (max === spent) return;
    const along = others(state, me, { ally: true }).filter((x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= 10).map(({ id }) => id);
    const targets = along.slice(0, 6);
    go(150, targets.length ? { targets } : {}, {
      label: `${feature.name}, up to 150 feet${targets.length ? ` with ${targets.map((id) => byName(state, id)).join(', ')}` : ''}`,
      ...(targets.length ? { choose: { targets: along, count: targets.length } } : {}),
    });
  },
  shadow_step({ state, me, sheet, entry, offer }) {
    const dark = (at) => engine.inShadow(context(state), { ...me, ...(at ? { position: at, altitude: 0 } : {}) });
    const all = toEnemies(state, me, squaresToAppear(state, me, 60));
    const shaded = dark() ? all.filter(dark) : [];
    const point = viewOf(state, me.id).rules.includes('improved_shadow_step') && sheet.play.uses.some(({ key: id, max, spent }) => id === 'monk:focus-points' && max > spent);
    if (shaded.length) offer({ to: shaded[0] }, { choose: { to: { feet: 60, squares: shaded.map(squareName) } } });
    if (point && all.length) offer({ to: all[0], amount: 1 }, { label: `${entry.label} (1 Focus Point, in any light, with an Unarmed Strike)`, choose: { to: { feet: 60, squares: all.map(squareName) } } });
  },
  command_beast({ state, me, entry, offer }) {
    // Witch 2.0: one command for her familiar, or for her mephit.
    if (isSecond(sheetOf(state, me))) {
      for (const { id, name } of servantsOf(state, me).filter((x) => !orderOf(state, x))) offer({ commands: id }, { label: `${entry.label}: ${name}`, target: id });
      return;
    }
    const beast = waitingFamiliar(state, me) ?? beastOf(state, me);
    if (beast && heeds(state, beast) !== 'any') offer({}, { label: `${entry.label} (any action)`, target: beast.id });
  },
  beast_strikes({ state, me, entry, offer }) {
    const beast = beastOf(state, me);
    if (beast && !heeds(state, beast)) offer({}, { label: entry.label, target: beast.id });
  },
  blessing_of_the_trickster({ state, me, entry, offer, on }) {
    const { on: has } = state.encounter.marks.find(({ kind, by }) => kind === 'sly' && by === me.id) ?? {};
    if (has !== me.id) offer({ target: me.id }, { label: `${entry.label} on ${me.name}`, target: me.id });
    on(others(state, me, { ally: true }).filter(({ id }) => id !== has));
  },
  invoke_duplicity({ state, me, entry, offer }) {
    const squares = toEnemies(state, me, squaresToAppear(state, me, 30));
    if (squares.length) offer({ to: squares[0] }, { label: `${entry.label}, within 30 feet`, choose: { to: { feet: 30, squares: squares.map(squareName) } } });
  },
  move_duplicity({ state, me, entry, offer }) {
    const there = fromDouble(state, me);
    if (!there) return;
    const near = (position) => feetBetween(state, spaceOf(state, me.id), { ...spaceOf(state, me.id), position, altitude: 0 }) <= 120;
    const squares = toEnemies(there, me, squaresToAppear(there, me, 30, false, me)).filter(near);
    if (squares.length) offer({ to: squares[0] }, { label: `${entry.label}, up to 30 feet`, choose: { to: { squares: squares.map(squareName) } } });
  },
  end_duplicity({ state, me, offer }) {
    if (fromDouble(state, me)) offer();
  },
  move_darkness({ state, me, offer }) {
    const zone = state.encounter.zones.find(({ by, spell, point }) => by === me.id && spell === 'darkness' && point);
    if (!zone || me.features_used.some((id) => id.endsWith(':move-darkness'))) return;
    const near = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id));
    for (const x of others(state, me, { ally: false }).filter((y) => near(y) <= 60 && !isHiddenFrom(state, me.id, y.id))) {
      const { position, size } = spaceOf(state, x.id);
      offer({ to: { x: position.x + size / 2, y: position.y + size / 2 } }, { label: `Move Darkness onto ${x.name}`, target: x.id, choose: { to: { feet: 60 } } });
    }
  },
  inspiring_smite({ me, offer }) {
    if (me.features_used.includes('cast:divine-smite')) offer();
  },
  hand_of_healing({ state, me, on }) {
    on(sideOf(state, me, true).filter((x) => {
      const { hp, max_hp: most, conditions, rules } = viewOf(state, x.id);
      return hp < most || (rules && viewOf(state, me.id).rules.includes('physicians_touch') && TOUCHED.some((id) => conditions.includes(id)));
    }));
  },
  hand_of_healing_in_flurry(turn) {
    const { granted_attacks: strikes } = turn.me;
    if (strikes?.count > 0 && strikes.feature?.endsWith(':flurry-of-blows')) SECOND.hand_of_healing(turn);
  },
  elemental_attunement({ sheet, offer }) {
    if (!sheet.toggles.some(({ key: id, active }) => active && id.endsWith(':elemental-attunement'))) offer();
  },
  mantle_of_inspiration({ state, me, entry, offer }) {
    // Those with the fewest Hit Points left first, as far as the Charisma modifier goes.
    const near = others(state, me, { ally: true }).filter((x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= 60);
    const part = ({ id }) => { const { hp, max_hp: most } = viewOf(state, id); return hp / most; };
    const all = near.sort((a, b) => part(a) - part(b)).map(({ id }) => id);
    const targets = all.slice(0, Math.max(1, viewOf(state, me.id).modifiers.cha));
    if (targets.length) offer({ targets }, { label: `${entry.label} on ${targets.map((id) => byName(state, id)).join(', ')}`, ...(all.length > 1 ? { choose: { targets: all, count: targets.length } } : {}) });
  },
  moonlight_step({ state, me, entry, offer }) {
    // Right beside an enemy, with a friend along from level 14.
    const squares = toEnemies(state, me, squaresToAppear(state, me, 30));
    if (!squares.length) return;
    const go = { to: { feet: 30, squares: squares.map(squareName) } };
    offer({ to: squares[0] }, { label: `${entry.label}, up to 30 feet`, choose: go });
    if (!viewOf(state, me.id).rules.includes('lunar_form')) return;
    const along = others(state, me, { ally: true }).filter((x) => !isDead(state, x) && feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= 10).map(({ id }) => id);
    if (along.length) offer({ to: squares[0], targets: along.slice(0, 1) }, { label: `${entry.label}, up to 30 feet with ${byName(state, along[0])}`, choose: { ...go, targets: along, count: 1 } });
  },
  wrath_of_the_sea({ state, me, offer }) {
    if (!seaOf(state, me).length) offer();
  },
  crashing_waves({ state, me, sheet, offer }) {
    const feet = sheet.classes.find(({ class_id: id }) => id === 'druid').level >= 6 ? 10 : 5;
    const around = seaOf(state, me).map(({ on }) => spaceOf(state, on));
    if (others(state, me, { ally: false }).some(({ id }) => engine.canSee(state.encounter, context(state), me, memberOf(state, id)) && around.some((space) => feetBetween(state, space, spaceOf(state, id)) <= feet))) offer();
  },
  oceanic_gift({ state, me, on }) {
    if (!seaOf(state, me).length) on(others(state, me, { ally: true }));
  },
  oceanic_gift_for_both(turn) {
    const { max, spent } = turn.sheet.play.uses.find(({ key: id }) => id === 'druid:wild-shape');
    if (max - spent >= 2) SECOND.oceanic_gift(turn);
  },
  starry_form({ sheet, feature, offer }) {
    if (!sheet.toggles.some(({ key: id, active }) => active && id.split(':').at(-1) === feature.key.split(':').at(-1))) offer();
  },
  arcane_charge({ state, me, entry, offer }) {
    if (!me.surged) return;
    const squares = toEnemies(state, me, squaresToAppear(state, me, 30));
    if (squares.length) offer({ to: squares[0] }, { label: `${entry.label}, up to 30 feet`, choose: { to: { feet: 30, squares: squares.map(squareName) } } });
  },
  mage_hand_legerdemain({ state, me, on }) {
    // Only for Versatile Trickster does it matter whom the hand is beside.
    if (!viewOf(state, me.id).rules.includes('versatile_trickster')) return;
    const beside = state.encounter.marks.find(({ kind, by }) => kind === 'handed' && by === me.id)?.on;
    on(others(state, me, { ally: false }).filter(({ id }) => id !== beside));
  },
  cloak_of_shadows({ state, me, offer }) {
    if (engine.inShadow(context(state), me)) offer();
  },
};
/** Whom the Wrath of the Sea of a Druid is around. */
const seaOf = (state, me) => state.encounter.marks.filter(({ label, by }) => label === 'Wrath of the Sea' && by === me.id);
/** What Physician's Touch ends. */
const TOUCHED = ['paralyzed', 'stunned', 'blinded', 'poisoned', 'deafened'];
/** The places nearest to an enemy it knows of first: where someone who fights hand to hand wants to be. */
const toEnemies = (state, me, squares) => {
  const foes = others(state, me, { ally: false }).filter((x) => !isHiddenFrom(state, me.id, x.id)).map(({ id }) => spaceOf(state, id));
  const { size } = spaceOf(state, me.id);
  const gap = (position) => Math.min(...foes.map((space) => feetBetween(state, { position, size, altitude: 0 }, space)));
  return squares.map((at) => ({ at, feet: gap(at) })).sort((a, b) => a.feet - b.feet).map(({ at }) => at);
};
const MANEUVERS = ['evasive_footwork', 'feinting_attack', 'lunging_attack', 'rally', 'bait_and_switch', 'commanders_strike'];

/**
 * The cantrips of a College of Valor or an Eldritch Knight in place of an attack, one in each Attack
 * action, and from level 18 the knight's level 1 and 2 Wizard spells in place of two
 * (college-of-valor.json, eldritch-knight.json).
 */
export function inAttacks(state, me, spells) {
  const { rules } = viewOf(state, me.id);
  if (me.character === null || !['cantrip_attack', 'war_magic'].some((id) => rules.includes(id))) return [];
  // Once in each Attack action, so again after an Action Surge.
  if (me.attacks_left > 0 && me.features_used.includes('cantrip-attack')) return [];
  const { catalog } = around(state);
  const fits = ({ level: own, lists, mechanics }, level = own) => !mechanics?.no_combat_effect && (level === 0 ? rules.includes('cantrip_attack') || lists.includes('wizard') : level < 3 && lists.includes('wizard') && rules.includes('spell_in_attacks'));
  return spells
    .filter(({ cost, action }) => cost === 'action' && !action.metamagic && fits(catalog.spells[action.spell], action.slot_level))
    .map((entry) => ({ ...entry, cost: 'attack', label: `${entry.label} (in place of ${catalog.spells[entry.action.spell].level ? 'two attacks' : 'an attack'})`, action: { ...entry.action, in_attack: true } }));
}

/** Elder Champion: its spells that take an action, as a Bonus Action too (oath-of-the-ancients.json). */
export function swiftly(state, me, spells) {
  const { rules } = viewOf(state, me.id);
  // A Wild Magic Surge (wild-magic-sorcery.json) makes every spell that quick for a minute.
  const quick = surging(state, me, 'quick');
  if (me.character === null || !(quick || ['swift_spells', 'spell_breaker', 'improved_illusions'].some((id) => rules.includes(id)))) return [];
  // Dispel Magic for an Abjurer (abjurer.json).
  const swift = (id) => quick || rules.includes('swift_spells') || (rules.includes('spell_breaker') && id === 'dispel-magic') || (rules.includes('improved_illusions') && id === 'minor-illusion');
  return spells
    .filter(({ cost, action }) => cost === 'action' && !action.metamagic && swift(action.spell))
    .map((entry) => ({ ...entry, cost: 'bonus_action', label: `${entry.label} as a Bonus Action`, action: { ...entry.action, bonus_action: true } }));
}

/**
 * Our own rules on a feature. Martial Arts' Bonus Unarmed Strike is only for someone "unarmed or
 * wielding only Monk weapons" (page 50): the sheet knows about armor, and hands.js what is held.
 */
export function featureRefusal(state, me, { feature }) {
  if (!feature?.endsWith?.(':martial-arts')) return null;
  const [other] = otherWeapons(state, me.id);
  return other ? `${me.name} holds a ${other}, which isn't a Monk weapon.` : null;
}

/** What a Warrior of the Elements can strike with (warrior-of-the-elements.json). */
const ELEMENTS = ['fire', 'cold', 'lightning', 'acid', 'thunder'];
const CUNNING = { poison: 'cunning_strike', trip: 'cunning_strike', withdraw: 'cunning_strike', stealth_attack: 'supreme_sneak', daze: 'devious_strikes', knock_out: 'devious_strikes', obscure: 'devious_strikes', point: 'silent_strikes', muffle: 'silent_strikes' };
const BRUTAL = { forceful: 'brutal_strike', hamstring: 'brutal_strike', staggering: 'improved_brutal_strike', sundering: 'improved_brutal_strike' };

/**
 * What can be chosen with an attack: Cunning Strikes (pages 62 to 64), Brutal Strikes (pages 29 and
 * 30), Open Hand Technique (page 52), Tactical Master (page 48). `usual` is what it has unless that
 * is changed: Frenzy's dice, which come with the first hit (page 30), like the Zealot's Divine Fury,
 * and Force damage (page 51), or an element while a Warrior of the Elements is attuned.
 */
export function attackChoices(state, me, { attack, granted }) {
  const view = viewOf(state, me.id);
  const line = view.attacks.find(({ name }) => name === attack);
  if (me.character === null || !line) return {};
  const knows = (rule) => view.rules.includes(rule);
  const from = (list) => Object.keys(list).filter((id) => knows(list[id]));
  const toggled = (id) => sheetOf(state, me).toggles.some(({ key, active }) => active && key.endsWith(`:${id}`));
  const unused = (id) => !me.riders_used.includes(id);
  const level = sheetOf(state, me).classes.find(({ class_id: id }) => id === 'barbarian')?.level ?? 0;
  const cunning = line.riders.some(({ id }) => id === 'sneak-attack') && unused('sneak-attack') ? from(CUNNING) : [];
  const brutal = line.ability === 'str' && unused('brutal-strike') && toggled('reckless-attack') ? from(BRUTAL) : [];
  const fist = engine.isUnarmed(line);
  const attuned = fist && knows('elemental_attunement');
  const moonlit = knows('improved_circle_forms') && sheetOf(state, me).form;
  const choose = {
    ...(cunning.length ? { cunning, cunningCount: knows('improved_cunning_strike') ? 2 : 1 } : {}),
    ...(brutal.length ? { brutal, brutalCount: level >= 17 ? 2 : 1 } : {}),
    ...(granted && knows('open_hand_technique') && me.granted_attacks?.feature?.endsWith(':flurry-of-blows') ? { technique: ['addle', 'push', 'topple'] } : {}),
    ...(knows('tactical_master') && line.mastery ? { mastery: ['push', 'sap', 'slow'] } : {}),
    ...(knows('empowered_strikes') && fist ? { force_damage: [true, false] } : {}),
    ...(attuned ? { damage_type: ELEMENTS } : {}),
    ...(moonlit ? { damage_type: [...new Set([line.damage_type, 'radiant'])] } : {}),
    ...(line.pact_weapon ? { damage_type: [...new Set([line.damage_type, 'necrotic', 'psychic', 'radiant'])] } : {}),
    ...(canShine(state, me.id, attack) ? { radiant: [true, false] } : {}),
  };
  const firsts = line.riders.filter(({ id }) => ['frenzy', 'divine-fury'].includes(id) && unused(id))
    .map(({ id, type }) => ({ rider: id, ...(typeof type === 'string' ? {} : { type: type[0] }) }));
  const usual = {
    ...(firsts.length ? { riders: firsts } : {}),
    ...(attuned ? { damage_type: ELEMENTS[0] } : choose.force_damage ? { force_damage: true } : {}),
  };
  return { ...(Object.keys(choose).length ? { choose: { choose } } : {}), usual };
}

/**
 * What goes with any hit, also in a Reaction: Force damage for a Monk's Unarmed Strike (page 51).
 * Frenzy is only for its own turn.
 */
export function always(state, id, attack) {
  const { attacks, rules } = viewOf(state, id);
  return rules?.includes('empowered_strikes') && engine.isUnarmed(attacks.find(({ name }) => name === attack)) ? { force_damage: true } : {};
}

/** Everyone alive on a side who has a place on the map, the creature itself too. */
const sideOf = (state, me, ally) => [...(ally ? [me] : []), ...others(state, me, { ally })];

/** Who stands in an area around a point. */
function inside(state, area, point) {
  const { squares } = placeArea(around(state).map, area, null, { point });
  return (x) => spaceSquares(spaceOf(state, x.id)).some(({ x: a, y: b }) => squares.has(key(a, b)));
}

/**
 * Preserve Life: its Hit Points go to those at 0 first, then to whoever has the smallest part of
 * theirs left, each up to half. The option can be changed to share them out differently.
 */
function shareOut(state, me, feature, offer) {
  const gap = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id));
  const hurt = sideOf(state, me, true)
    .map((x) => ({ x, view: viewOf(state, x.id) }))
    .filter(({ x, view }) => view.hp < Math.floor(view.max_hp / 2) && gap(x) <= feature.range &&
      // Not behind Total Cover (page 179).
      !engineCheck(state, { type: 'feature', id: me.id, feature: feature.key, shares: { [x.id]: 1 } }).length)
    .sort((a, b) => a.view.hp / a.view.max_hp - b.view.hp / b.view.max_hp);
  let left = feature.shares;
  const shares = {};
  for (const { x, view } of hurt) {
    const amount = Math.min(left, Math.floor(view.max_hp / 2) - view.hp);
    if (amount > 0) shares[x.id] = amount;
    left -= amount;
  }
  const parts = Object.entries(shares).map(([target, heal]) => ({ target, does: doing({ heal }) }));
  if (!parts.length) return;
  const label = `${feature.name} on ${parts.map(({ target, does }) => `${byName(state, target)} (${does.heal})`).join(', ')}`;
  offer({ target: undefined, shares }, { label, does: doing({ heal: parts[0].does.heal, limited: true, parts }), choose: { shares: feature.shares } });
}

/**
 * Land's Aid: one option for each hurt ally to heal, and one that only does damage, each with the
 * Sphere where it catches the most enemies. It spares every ally. An Elemental Burst only does damage.
 */
function burst(state, me, feature, name, offer) {
  const { area, range, save, heal } = feature;
  const allies = sideOf(state, me, true);
  const enemies = others(state, me, { ally: false });
  const from = spaceOf(state, me.id);
  const spots = [];
  const tried = new Set();
  // Someone just out of range can still be in the Sphere, so its middle comes as near as it can.
  const near = (at, start) => Math.min(Math.max(at, start - range / 5), start + from.size - 0.5 + range / 5);
  for (const x of [...enemies, ...allies]) {
    const { position, size } = spaceOf(state, x.id);
    const beyond = feetBetween(state, from, spaceOf(state, x.id)) > range;
    for (const [dx, dy] of [[0, 0], [size, 0], [0, size], [size, size], ...(beyond ? [[size / 2, size / 2]] : [])]) {
      const wanted = { x: position.x + dx, y: position.y + dy };
      const point = beyond ? { x: near(wanted.x, from.position.x), y: near(wanted.y, from.position.y) } : wanted;
      const at = { position: { x: Math.floor(point.x), y: Math.floor(point.y) }, size: 1 };
      if (tried.has(key(point.x, point.y)) || feetBetween(state, from, at) > range) continue;
      tried.add(key(point.x, point.y));
      const isIn = inside(state, area, point);
      spots.push({ point, caught: enemies.filter(isIn), helped: allies.filter(isIn) });
    }
  }
  const harm = doing({
    roll: 'save', ability: save.ability, dc: save.dc, half: save.damage.half,
    damage: { dice: averageDice(save.damage.dice), flat: save.damage.bonus, types: save.damage.types },
  });
  const hurt = allies.filter((x) => viewOf(state, x.id).hp < viewOf(state, x.id).max_hp);
  for (const ally of [undefined, ...(heal ? hurt : [])]) {
    // Land's Aid spares its user's side, and an Elemental Burst doesn't.
    const good = ({ caught, helped }) => caught.length - (heal ? 0 : 2 * helped.length);
    const [best] = spots.filter(({ helped }) => !ally || helped.includes(ally)).sort((a, b) => good(b) - good(a));
    if (!best || (!ally && !best.caught.length)) continue;
    const healed = ally ? averageDice(heal.dice) + heal.bonus : 0;
    const type = save.damage.types.length > 1 && best.caught.length ? typeAgainst(state, me, save.damage.types, best.caught[0].id) : save.damage.types[0];
    const parts = [
      ...(ally ? [{ target: ally.id, does: doing({ heal: healed }) }] : []),
      ...[...best.caught, ...(heal ? [] : best.helped)].map(({ id }) => ({ target: id, does: { ...harm, damage: { ...harm.damage, types: [type] } } })),
    ];
    const caught = best.caught.map((x) => x.name).join(', ');
    offer(
      { target: ally?.id, area: { point: best.point }, ...(heal ? { unaffected: allies.map(({ id }) => id) } : {}), ...(save.damage.types.length > 1 ? { damage_type: type } : {}) },
      {
        label: `${name}${caught ? ` at ${caught}` : ''}${ally ? `, healing ${ally.name}` : ''}`,
        ...(ally ? { target: ally.id } : {}),
        does: doing({ ...(ally ? { heal: healed } : {}), limited: true, parts }),
        choose: { area, ...(save.damage.types.length > 1 ? { damage_type: save.damage.types } : {}) },
      },
    );
  }
}

/**
 * Nature's Sanctuary (page 46): where the Cube covers the most of its user's side, and the Bonus
 * Action that moves it along with them.
 */
function shelter(state, me, feature, offer, from = null) {
  const area = { shape: 'cube', size: feature.shelters.size };
  const allies = sideOf(state, me, true).filter((x) => !isDead(state, x));
  const spots = allies.flatMap(({ position: { x, y } }) => [0, 1, 2].flatMap((dx) => [0, 1, 2].map((dy) => ({ x: x - dx, y: y - dy }))));
  const covered = (point) => (point ? allies.filter(inside(state, area, point)) : []);
  const now = covered(from).length;
  const tried = new Set();
  for (const point of spots.toSorted((a, b) => covered(b).length - covered(a).length)) {
    if (tried.has(key(point.x, point.y)) || (from && covered(point).length <= now)) continue;
    tried.add(key(point.x, point.y));
    const parts = covered(point).map(({ id }) => ({ target: id, does: doing({ shelters: true }) }));
    if (offer({ area: { point } }, { choose: { area: { ...area, range: feature.range } }, does: doing({ shelters: true, limited: !from, parts }) })) return;
  }
}

/** The Circle of the Land's spells that Natural Recovery casts without a slot (page 46). */
export function recoverable(state, me, spells) {
  const sheet = sheetOf(state, me);
  if (!sheet?.recovery_spells.length || !sheet.play.uses.some(({ key: name, spent, max }) => name === 'druid:natural-recovery-spell' && spent < max)) return [];
  return spells.filter(({ action }) => sheet.recovery_spells.includes(action.spell) && around(state).catalog.spells[action.spell].level > 0)
    .map((entry) => {
      const { slot_level: slot, pact, ...action } = entry.action;
      return { ...entry, label: `${around(state).catalog.spells[action.spell].name} (Natural Recovery)`, slot_levels: [], action: { ...action, recovery: true } };
    });
}

/** Moving a lasting area onto an enemy (Moonbeam), where it catches none of one's own side. */
function moveAreas(state, me, { add, canPay }) {
  const { encounter } = state;
  const { catalog } = around(state);
  for (const zone of encounter.zones.filter(({ by, point }) => by === me.id && point)) {
    const { moves: feet, quick } = catalog.spells[zone.spell]?.mechanics?.zone ?? {};
    if (!feet || !canPay[quick ? 'bonus_action' : 'action']) continue;
    // What burns around a sphere is measured from the sphere's own space.
    const reaches = (at) => (zone.area.shape === 'emanation' ? withinFeet(state, zone.area, at) : inside(state, zone.area, at));
    const already = reaches(zone.point);
    const { save } = zone;
    const damage = {
      dice: zone.damage.reduce((sum, { dice }) => sum + (dice ? averageDice(dice) : 0), 0),
      flat: zone.damage.reduce((sum, { bonus }) => sum + bonus, 0),
      types: zone.damage.map(({ type }) => type),
    };
    const does = doing({ roll: 'save', ability: save.ability, dc: save.dc, half: save.on_success === 'half', damage });
    for (const x of others(state, me, { ally: false }).filter((y) => !already(y))) {
      const { position, size } = spaceOf(state, x.id);
      // A Flaming Sphere rolls into its space, or as far that way as it gets.
      const point = zone.ram || zone.bites ? towards(zone.point, position, feet / 5) : { x: position.x + size / 2, y: position.y + size / 2 };
      const isIn = zone.ram ? (y) => inSpace(state, y, point) : reaches(point);
      if (!zone.bites && sideOf(state, me, true).some(reaches(point))) continue;
      if (zone.bites && !isIn(x)) continue;
      const parts = others(state, me, { ally: false }).filter((y) => isIn(y) && !already(y)).map(({ id }) => ({ target: id, does }));
      add({
        kind: 'spell', cost: quick ? 'bonus_action' : 'action', label: `Move ${zone.label} to ${x.name}`, target: x.id, does: { ...does, parts },
        choose: { area: { point: true } }, action: { type: 'move_zone', id: me.id, zone: zone.id, point },
      });
    }
  }
}

/** Who stands within so many feet of a thing that fills one square. */
function withinFeet(state, { size }, at) {
  return (x) => feetBetween(state, { position: at, size: 1, altitude: 0 }, spaceOf(state, x.id)) <= size;
}
const inSpace = (state, { id }, at) => spaceSquares(spaceOf(state, id)).some(({ x, y }) => x === at.x && y === at.y);

/** The square on the way from one to another, no further than so many. */
function towards(from, to, most) {
  const far = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  const part = far > most ? most / far : 1;
  return { x: from.x + Math.trunc((to.x - from.x) * part), y: from.y + Math.trunc((to.y - from.y) * part) };
}

/** Gust of Wind can blow another way, and a Silent Image can be somewhere else, on a later turn. */
function turnAreas(state, me, { add, canPay }) {
  const { spells } = around(state).catalog;
  const enemies = others(state, me, { ally: false });
  for (const zone of state.encounter.zones.filter(({ by }) => by === me.id)) {
    const way = spells[zone.spell]?.mechanics?.zone;
    if (zone.toward && canPay.bonus_action) {
      for (const x of enemies) {
        const point = { ...x.position };
        const { squares } = placeArea(around(state).map, zone.area, spaceOf(state, me.id), { toward: point });
        const isIn = (y) => spaceSquares(spaceOf(state, y.id)).some((at) => squares.has(key(at.x, at.y)));
        if (sideOf(state, me, true).some((y) => y.id !== me.id && isIn(y))) continue;
        add({
          kind: 'spell', cost: 'bonus_action', label: `Turn ${zone.label} to ${x.name}`, target: x.id,
          choose: { area: { point: true } }, action: { type: 'move_zone', id: me.id, zone: zone.id, point },
        });
      }
    }
    if (way?.anywhere && canPay.action) {
      add({
        kind: 'spell', cost: 'action', label: `Move ${zone.label}`, choose: { area: { point: true } },
        action: { type: 'move_zone', id: me.id, zone: zone.id, point: { ...me.position } },
      });
    }
  }
}

/** What a magic item does: a brew as strong as its witch makes it (P35), or else as it is written. */
export function doseOf(state, me, item) {
  const magic = around(state).catalog.magic_items[item] ?? {};
  if (!magic.brew) return magic;
  const { temp_hp: temporary, witch, measure = 0, ...dose } = engine.brewDose(state.encounter, context(state), me, magic.brew);
  return { ...dose, ...(dose.heal && measure ? { heal: `${dose.heal} + ${measure}` } : {}), ...(temporary === undefined ? {} : { temp_hp: temporary + witch + measure }) };
}

/** The brews a creature carries that are thrown, such as Sleep Dust, each as an action without its place. */
export function brewsToThrow(state, me) {
  const { magic_items: brews } = around(state).catalog;
  const carried = inventoryOf(state, me.id).map(({ item }) => item);
  return [...new Set(carried)].filter((item) => brews[item]?.throws).flatMap((item) => {
    const throwing = [{ cost: 'action', label: `Throw a ${brews[item].name}`, action: { type: 'use_item', id: me.id, item } }];
    // A brew of Witch 2.0 takes the Magic action, which Fast Hands doesn't shorten.
    return doseOf(state, me, item).second ? throwing : quickly(state, me.id, throwing);
  });
}

/** Items to drink, eat or use, sleepers to wake, holds to break, and lasting spells to use again. */
export function addMore(state, me, { add, canPay }) {
  const { encounter } = state;
  const allies = others(state, me, { ally: true });
  const enemies = others(state, me, { ally: false });
  const { catalog } = around(state);

  // A potion or a Goodberry takes a Bonus Action (page 99), a Healer's Kit the Utilize
  // action (page 97).
  const items = inventoryOf(state, me.id);
  const usable = (kind) => [...new Set(items.filter(({ item }) => kind(item)).map(({ item }) => item))];
  for (const { action, cost, label } of brewsToThrow(state, me).filter((brew) => canPay[brew.cost])) {
    const { mechanics, range } = catalog.spells[doseOf(state, me, action.item).throws.spell];
    const does = effectOf(state, action);
    const choose = { area: { ...mechanics.area, range: parseInt(range, 10) } };
    // Shown aimed at the first enemy it can reach, or else where it stands.
    [...enemies, me].some(({ position: { x, y } }) =>
      add({ kind: 'feature', cost, label, choose, ...(does ? { does } : {}), action: { ...action, area: { point: { x: x + 0.5, y: y + 0.5 } } } }));
  }
  const use = (item, cost, label, target, does) =>
    add({ kind: 'feature', cost, label, target, does: doing(does), action: { type: 'use_item', id: me.id, item, ...(target === me.id ? {} : { target }) } });
  const nameOf = (item) => (catalog.magic_items[item] ?? catalog.gear[item]).name;
  if (canPay.bonus_action) {
    for (const item of usable((id) => catalog.magic_items[id]?.category === 'potion' && (catalog.magic_items[id].heal || catalog.magic_items[id].temp_hp))) {
      const { heal, temp_hp: temporary } = doseOf(state, me, item);
      const does = { ...(heal ? { heal: average(heal) } : { temporary }), range: 5, limited: true };
      use(item, 'bonus_action', `Drink a ${nameOf(item)}`, me.id, does);
      for (const x of allies) use(item, 'bonus_action', `Give a ${nameOf(item)} to ${x.name}`, x.id, does);
    }
    // The witch's other support brews (P35), for whoever has something to gain from them.
    for (const item of usable((id) => catalog.magic_items[id]?.brew && !catalog.magic_items[id].throws && !catalog.magic_items[id].heal && !catalog.magic_items[id].temp_hp)) {
      const { removes, all, modifiers } = doseOf(state, me, item);
      const { variant } = items.find((x) => x.item === item);
      const lays = laidBy(state, me, modifiers, variant);
      const kind = catalog.magic_items[item].variants.find(({ id }) => id === variant)?.name;
      for (const x of [me, ...allies]) {
        const label = `${x === me ? 'Drink' : 'Give'} a ${nameOf(item)}${kind ? ` (${kind})` : ''}${x === me ? '' : ` to ${x.name}`}`;
        const has = removes.filter((id) => viewOf(state, x.id).conditions.includes(id));
        const brew = (change, name, does) => add({
          kind: 'feature', cost: 'bonus_action', label: name, target: x.id, does: doing({ range: 5, limited: true, ...does }),
          action: { type: 'use_item', id: me.id, item, ...(x === me ? {} : { target: x.id }), ...change },
        });
        if (all || !removes.length) brew({}, label, { lays: catalog.magic_items[item].name, modifiers: lays, ...(has.length ? { removes: has } : {}) });
        else for (const condition of has) brew({ condition }, `${label} against ${conditionName(state, condition)}`, { removes: [condition] });
      }
    }
    for (const item of usable((id) => catalog.gear[id]?.restores)) use(item, 'bonus_action', `Eat a ${nameOf(item)}`, me.id, { heal: catalog.gear[item].restores, range: 0, limited: true });
  }
  // Fast Hands: the Utilize action as a Bonus Action (Thief, page 64). Magic items and brews are
  // offered so where they are listed.
  if (canPay.bonus_action && viewOf(state, me.id).rules.includes('fast_hands')) {
    for (const item of usable((id) => catalog.gear[id]?.stabilizes)) {
      for (const x of allies) {
        add({
          kind: 'feature', cost: 'bonus_action', label: `Use a ${nameOf(item)} on ${x.name} as a Bonus Action`, target: x.id,
          does: doing({ heal: 0, stabilizes: true, range: 5, limited: true }), action: { type: 'use_item', id: me.id, item, target: x.id, bonus_action: true },
        });
      }
    }
  }
  moveAreas(state, me, { add, canPay });
  turnAreas(state, me, { add, canPay });
  if (canPay.utilize) {
    for (const item of usable((id) => catalog.gear[id]?.stabilizes)) {
      for (const x of allies) use(item, 'action', `Use a ${nameOf(item)} on ${x.name}`, x.id, { heal: 0, stabilizes: true, range: 5, limited: true });
    }
  }
  if (canPay.action) {
    // The Help action can stabilize too, on a DC 10 Medicine check (page 18).
    const { skills, ability_checks: checks } = viewOf(state, me.id);
    const chance = Math.min(1, Math.max(0, (11 + (skills.medicine ?? checks.wis)) / 20));
    for (const x of allies.filter((y) => isDying(state, y))) {
      add({
        kind: 'action', cost: 'action', label: `First aid for ${x.name} (DC 10 Medicine check)`, target: x.id,
        does: doing({ heal: 0, stabilizes: true, chance, range: 5 }), action: { type: 'help', id: me.id, target: x.id, stabilize: true },
      });
    }
    for (const x of allies) {
      const effects = encounter.effects.filter(({ target }) => target === x.id);
      if (effects.some(({ wakes }) => wakes)) {
        add({ kind: 'feature', cost: 'action', label: `Shake ${x.name} awake`, target: x.id, action: { type: 'wake', id: me.id, target: x.id } });
      }
      for (const hold of effects.filter((e) => e.escape_dc !== null && e.escape_by_others)) {
        add({ kind: 'action', cost: 'action', label: `Free ${x.name} from ${hold.label} (DC ${hold.escape_dc})`, target: x.id, action: { type: 'escape', id: me.id, effect: hold.id, target: x.id } });
      }
    }
  }

  // An attack that a feature gave, such as War Priest's, can be an Unarmed Strike too.
  if (me.granted_attacks?.count > 0 && ['*', 'Unarmed Strike'].includes(me.granted_attacks.attack)) {
    for (const [label, how] of [['Grapple', { option: 'grapple' }], ['Knock down', { option: 'shove', shove: 'prone' }], ['Push', { option: 'shove', shove: 'push' }]]) {
      for (const x of enemies) {
        add({ kind: 'attack', cost: 'free', label: `${label} ${x.name} (granted)`, target: x.id, action: { type: 'unarmed', id: me.id, target: x.id, ...how, granted: true } });
      }
    }
  }

  if (!canPay.bonus_action) return;
  for (const zone of encounter.zones.filter(({ by, shelters }) => by === me.id && shelters)) {
    shelter(state, me, { shelters: { size: zone.area.size }, range: zone.shelters.range }, ({ area: { point } }, more) =>
      add({ kind: 'feature', cost: 'bonus_action', label: `Move ${zone.label}`, ...more, action: { type: 'move_zone', id: me.id, zone: zone.id, point } }), zone.point);
  }
  for (const { label } of encounter.marks.filter(({ kind, by }) => kind === 'quarry' && by === me.id)) {
    const spell = Object.values(catalog.spells).find(({ name }) => name === label);
    if (spell?.item_power) continue; // An Oathbow's sworn enemy stays the same.
    for (const x of enemies) {
      add({ kind: 'spell', cost: 'bonus_action', label: `Move ${label} to ${x.name}`, target: x.id, ...(spell?.mechanics?.mark ? { does: doing({ mark: averageDice(spell.mechanics.mark.dice), range: 90 }) } : {}), action: { type: 'move_mark', id: me.id, target: x.id, ...(spell ? { spell: label } : {}) } });
    }
  }
  for (const zone of encounter.zones.filter(({ by, force, point }) => by === me.id && force && point)) {
    const spell = catalog.spells[zone.spell];
    if (spell.mechanics.acts) {
      for (const x of enemies) {
        for (const { word, name, does } of handWords(state, me, zone, spell, x.id)) {
          const spots = [zone.point, ...forcePoints(state, x.id, zone.point, zone.space)];
          // It crushes from where it is.
          (word === 'crush' ? spots.slice(0, 1) : spots).some((point) =>
            add({ kind: 'spell', cost: 'bonus_action', label: `${zone.label} (${name}) at ${x.name}`, target: x.id, does, choose: { area: { point: true } }, action: { type: 'strike', id: me.id, zone: zone.id, target: x.id, point, ...(word ? { word } : {}) } }));
        }
      }
      continue;
    }
    const does = forceDoes(state, me, spell, zone);
    for (const x of enemies) {
      const from = zone.point;
      // It stays where it is if it can.
      [from, ...forcePoints(state, x.id, from)].some((point) =>
        add({ kind: 'spell', cost: 'bonus_action', label: `${zone.label} at ${x.name}`, target: x.id, does, choose: { area: { point: true } }, action: { type: 'strike', id: me.id, zone: zone.id, target: x.id, point } }),
      );
    }
  }
}
