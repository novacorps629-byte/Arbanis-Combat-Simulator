// The tactics of the Barbarian, Fighter, Monk and Rogue (SRD 5.2.1 pages 28 to 30, 47 to 52 and 62
// to 64): in which of its ways an attack is best made, and what is worth doing before the attacks
// and after them. The numbers come from effects.js. How much a small gain counts is judged here.

import { distance } from '../core/grid.js';
import { shinesBetter } from './holy.js';
import { exploits } from './spellwise.js';
import { gapAdds } from './wyrmguard.js';
import { silentForms } from './stillhand.js';
import { dangerAt, failChance, getsThrough, harm, looksImmune, price, shareLost, TURNS, worth, worthOn } from './score.js';

const D6 = 3.5;
const BRUTAL_DIE = 5.5;

/** What a Cunning Strike costs in Sneak Attack dice, and what it does (pages 62 to 64). */
const CUNNING = {
  poison: { dice: 1, conditions: [{ condition: 'poisoned', repeat_save: true }] },
  trip: { dice: 1, conditions: [{ condition: 'prone' }], largest: 2 },
  daze: { dice: 2, stops: 0.35 },
  obscure: { dice: 3, conditions: [{ condition: 'blinded', until: 'next turn' }] },
  knock_out: { dice: 6, conditions: [{ condition: 'unconscious', repeat_save: true, ends_on_damage: true }] },
};

/** Whether an attack of its own is an Unarmed Strike, whatever it is called. */
const isFist = ({ me }, { attack }) => me.strikes.some(({ name, unarmed }) => unarmed && name === attack);
const pairsOf = (list) => list.flatMap((one, i) => list.slice(i + 1).map((two) => [one, two]));
/** A creature's size is in squares: 1 for Medium, 2 for Large. */
const fits = (x, { largest = Infinity }) => x.size <= largest;

/** A friend who could strike this target on its next turn. */
const helper = ({ friends, me, grid }, x) =>
  friends.some((y) => y !== me && !y.down && y.space && distance(grid, y.space, x.space) <= 35 && y.power >= 3);

/**
 * The best way to make an attack with Advantage (1), Disadvantage (-1) or neither (0): with a Sneak
 * Attack and Cunning Strikes, a Brutal Strike, the Open Hand Technique, another mastery property.
 * @returns {{ does: object, change?: object }} the attack as it then is, and what to ask for
 */
export function formsOf(scene, does, x, mode, attacks) {
  const beside = (y) => y.space && x.space && distance(scene.grid, y.space, x.space) <= 5;
  const usable = (does.riders ?? []).filter(({ needs }) =>
    needs === null || (needs === 'target_damaged' ? x.damage > 0
      : mode > 0 || (mode === 0 && scene.friends.some((y) => y !== scene.me && !y.down && beside(y)))));
  // "Necrotic or Radiant", as Divine Strike and Divine Fury say: the first that isn't known to do less.
  const through = (type) => getsThrough(scene, { damage: { types: [type] } }, x);
  const bestOf = (types) => types.reduce((best, type) => (through(type) > through(best) ? type : best));
  const { choose, usual } = does;
  const change = {
    ...usual,
    ...(usable.length ? { riders: usable.map(({ id, types }) => ({ rider: id, ...(types.length ? { type: bestOf(types) } : {}) })) } : {}),
    ...(does.twoHanded ? { two_handed: true } : {}),
  };
  const damage = { ...does.damage, ...does.twoHanded };
  damage.flat += exploits(scene, does, x, attacks) + gapAdds(scene, does, x, attacks);
  if (change.force_damage) damage.types = ['force'];
  // The first element that isn't known to do nothing.
  if (scene.me.attuned && isFist(scene, does)) {
    change.damage_type = choose.damage_type.find((type) => getsThrough(scene, { damage: { types: [type] } }, x) >= 1) ?? choose.damage_type[0];
    damage.types = [change.damage_type];
  }
  // A Druid of the Moon in a form: Radiant damage, when its own type is known not to get through.
  if (scene.me.shape && choose?.damage_type?.includes('radiant') && getsThrough(scene, { damage }, x) < 1) {
    change.damage_type = 'radiant';
    damage.types = ['radiant'];
  }
  // Sacred Weapon: "either Radiant damage or its normal damage type" (page 56).
  if (scene.me.shines === does.attack && does.melee && !x.friend && shinesBetter(scene, does, x)) {
    damage.types = ['radiant'];
    change.radiant = true;
  }
  // Borrowed Life: more Necrotic damage, and Hit Points back from a Humanoid.
  const drawn = does.drains && !x.friend && !['undead', 'construct'].some((type) => x.kind.startsWith(type))
    ? does.drains * getsThrough(scene, { damage: { types: ['necrotic'] } }, x) : 0;
  const { me } = scene;
  const fed = x.kind.startsWith('humanoid') ? Math.min(drawn, me.max - me.left) : 0;
  const extra = usable.reduce((sum, r) => sum + r.damage, 0) + drawn;
  const rest = { ...does, damage };
  // The Assassin's first round: its level on top of a Sneak Attack, and then Death Strike doubles all of it.
  const sneaks = usable.some(({ needs }) => needs === 'advantage_or_ally');
  const flat = damage.flat + usable.reduce((sum, r) => sum + (r.ambush ?? 0), 0);
  const times = sneaks && does.deathStrike ? 1 + failChance(does.deathStrike, x.save ?? 1) : 1;
  const struck = (dice) => ({ ...damage, dice: dice * times, flat: flat * times });
  const usualForm = { does: extra ? { ...rest, damage: struck(damage.dice + extra), rest, ...(fed ? { gains: worthOn(scene, { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, heal: fed }, me) } : {}) } : rest, ...(Object.keys(change).length ? { change } : {}) };
  if (!choose || x.friend || scene.profile.cunning < 0.25) return usualForm;

  const forms = [usualForm];
  const add = (dice, also, more, others = {}) => {
    const { does: base } = usualForm;
    forms.push({ does: { ...base, ...others, damage: extra ? struck(damage.dice + extra + dice) : { ...base.damage, dice: base.damage.dice + dice }, also, rest }, change: { ...change, ...more } });
  };
  const { dc } = choose;
  // The 2d6 of Envenom Weapons only for someone who isn't known to shrug off poison.
  const venom = does.envenoms && getsThrough(scene, { damage: { types: ['poison'] } }, x) >= 1 ? { hurts: 2 * D6 } : {};
  if (choose.cunning && usable.some(({ needs }) => needs === 'advantage_or_ally')) {
    const single = choose.cunning.filter((id) => CUNNING[id] && fits(x, CUNNING[id]) && !looksImmune(scene, CUNNING[id], x));
    for (const ids of [...single.map((id) => [id]), ...(choose.cunningCount > 1 ? pairsOf(single) : [])]) {
      const dice = ids.reduce((sum, id) => sum + CUNNING[id].dice, 0) * D6;
      if (dice <= usable.find(({ needs }) => needs === 'advantage_or_ally').damage) add(-dice, ids.map((id) => ({ id, dc, ...CUNNING[id], ...(id === 'poison' ? venom : {}) })), { cunning: ids });
    }
    // Getting away from someone at its throat, when the Bonus Action is gone.
    const near = scene.standing.filter((y) => y.near <= 5);
    if (choose.cunning.includes('withdraw') && scene.me.used.bonusAction && near.length) {
      add(-D6, [{ id: 'withdraw', stops: 0 }], { cunning: ['withdraw'] }, { gains: 0.5 * harm(scene, dangerAt(scene, scene.me, scene.me.space)) });
    }
    if (choose.cunning.includes('stealth_attack') && scene.me.isHidden && isTucked(scene)) {
      add(-D6, [], { cunning: ['stealth_attack'] }, { gains: 0.1 * worth(scene.me) + 0.3 * harm(scene, dangerAt(scene, scene.me, scene.me.space)) });
    }
  }
  if (choose.cunning && usable.some(({ needs }) => needs === 'advantage_or_ally')) {
    const { damage: most } = usable.find(({ needs }) => needs === 'advantage_or_ally');
    for (const { id, dice, gains } of silentForms(scene, choose.cunning, x, usualForm.does, mode)) if (dice * D6 <= most) add(-dice * D6, [], { cunning: [id] }, { gains });
  }
  if (choose.brutal && mode > 0) {
    // Sundering Blow is for the next attack of someone else, and Hamstring for whoever walks.
    const effects = { sundering: helper(scene, x) ? 0.15 : 0, staggering: 0.08, hamstring: 0.06, forceful: 0 };
    const ids = choose.brutal.toSorted((a, b) => effects[b] - effects[a]).slice(0, choose.brutalCount);
    add(BRUTAL_DIE * choose.brutalCount, ids.map((id) => ({ id, stops: effects[id] })), { brutal: ids }, { forgoes: true });
  }
  if (choose.technique) {
    if (!x.conditions.includes('prone')) add(0, [{ id: 'topple', dc, conditions: [{ condition: 'prone' }] }], { technique: 'topple' });
    add(0, [{ id: 'addle', stops: 0.02 }], { technique: 'addle' });
  }
  // Sap in place of a property that does less: Disadvantage on its next attack roll.
  if (choose.mastery && !['sap', 'topple', 'vex'].includes(does.mastery) && !scene.me.sapped.includes(x.id)) {
    add(0, [{ id: 'sap', stops: x.power >= 7 ? 0.13 : 0.25 }], { mastery: 'sap' }, { onMiss: 0 });
  }
  if (forms.length === 1) return usualForm;
  const value = ({ does: way }) => worthOn(scene, way, x, { mode, attacks });
  return forms.reduce((best, form) => (form !== best && value(form) > value(best) ? form : best));
}

/** Whether everyone standing would have to shoot past Three-Quarters Cover here (page 64). */
const isTucked = ({ standing, tucked }) => standing.length > 0 && tucked === true;

/**
 * What to do before anything else in a turn, or once the attacks are made.
 * @param {object} turn what decide.js has found out so far
 * @param {object[]} turn.options what it can do now, other than moving
 * @param {(how?: object, anywhere?: boolean) => number} turn.strikes the best attack from here, or
 *   from anywhere it can get to, as it is, or with Advantage
 * @param {number} turn.elsewhere the worth of the best turn from any place
 * @returns {{ first?: boolean, value: number, option: object, why: string }[]} with `first`, `value`
 *   is what it adds to everything after it
 */
export function martialSteps(scene, { options, strikes, elsewhere, main, acted, reached, stay, casts = false }) {
  const { me, standing, profile } = scene;
  const steps = [];
  if (!standing.length) return steps;
  const find = (name) => options.find(({ action }) => action.feature === name);
  const threat = harm(scene, dangerAt(scene, me, me.space));
  const nearest = Math.min(...standing.map(({ near }) => near));

  // A Rage comes first when there is someone to use it on: its damage and its Resistance count all fight.
  const rage = find('barbarian:rage');
  if (rage && nearest <= 2 * Math.max(me.speed, 30)) steps.push({ first: true, value: 0.25 * worth({ power: Math.max(me.power, 4) }), option: rage, why: 'to hit harder and to be hurt less' });
  // It ends without an attack or a Bonus Action.
  const extend = find('barbarian:extend-rage');
  if (extend && me.raging && !me.rageGoesOn && !reached) steps.push({ value: 0.3, option: extend, why: 'to keep raging' });

  const reckless = find('barbarian:reckless-attack');
  if (reckless) {
    // Attacks against it have Advantage too: about a quarter more of them hit, and a Rage halves that.
    const cost = 0.35 * threat * (me.raging ? 0.5 : 1);
    const gain = strikes({ reckless: true }) - strikes() - cost;
    if (gain > 0) steps.push({ first: true, value: gain, option: reckless, why: 'to attack with Advantage' });
  }

  const aim = find('rogue:steady-aim');
  if (aim && !acted && !casts) {
    // It can't move afterwards, so all of the turn has to be worth it from here.
    const steady = strikes({ steady: true });
    // Unless it has Roving Aim: then it aims for whatever it can get to.
    const gain = me.aimsMoving ? strikes({ steady: true }, true) - strikes({}, true) : steady + stay - elsewhere;
    if ((me.aimsMoving || steady > strikes()) && gain > 0) steps.push({ first: true, value: gain, option: aim, why: 'to attack with Advantage' });
  }

  steps.push(...subclassSteps(scene, { options, strikes, main, acted, reached }));

  const superior = find('monk:superior-defense');
  if (superior) {
    const gain = 0.4 * threat * TURNS - 3 * price(scene, { limited: true, share: 1 / Math.max(1, me.focus?.left) });
    if (gain > 0) steps.push({ first: true, value: gain, option: superior, why: 'to be hurt less' });
  }
  // Quivering Palm: the vibrations are set for 4 Focus Points, and another attack ends them.
  for (const x of standing) {
    const palm = options.find(({ action, target }) => action.feature === 'monk:quivering-palm' && target === x.id);
    if (!palm || me.vibrates.length) continue;
    const does = { roll: 'save', ability: 'con', dc: 8 + Math.max(...me.strikes.map(({ bonus }) => bonus)), half: true, damage: { dice: 65, flat: 0, types: ['force'] } };
    const gain = worthOn(scene, does, x) - worthOn(scene, { ...does, damage: { dice: 12, flat: 0, types: [] } }, x) - price(scene, { limited: true, share: 4 / Math.max(4, me.focus?.left) });
    if (gain > 0) steps.push({ value: gain, option: palm, why: 'to end the vibrations with its next attack' });
  }

  // When the attacks are made, and the Bonus Action is left.
  if (acted && !me.dodging) {
    const patient = find('monk:patient-defense');
    if (patient) steps.push({ value: 0.4 * threat - price(scene, { limited: true, share: 1 / Math.max(1, me.focus?.left) }), option: patient, why: 'to be hard to hit' });
  }
  const merge = find('fighter:merge-with-shadows') ?? options.find(({ action }) => action.feature?.endsWith(':merge-with-shadows'));
  if (merge && acted && profile.cunning >= 0.25) steps.push({ value: 0.1 * worth(me) + 0.3 * threat, option: merge, why: 'to be hard to see' });
  return steps;
}

/**
 * The Battle Master, Zealot, Oath of Vengeance and the second group (P50 to P53, from Allen's sheets). Rally, Evasive
 * Footwork and Warrior of the Gods are weighed like spells, by what effects.js says of them.
 */
function subclassSteps(scene, { options, strikes, main, acted, reached }) {
  const { me, friends, standing } = scene;
  const steps = [];
  const all = (name) => options.filter(({ action }) => action.feature?.endsWith(`:${name}`));
  const at = ({ target }) => [...standing, ...friends].find(({ id }) => id === target);
  const best = (list, valueOf) => list.map((option) => ({ option, x: at(option) })).filter(({ x }) => x)
    .map((one) => ({ ...one, value: valueOf(one.x) })).sort((a, b) => b.value - a.value)[0];
  const extra = (x) => strikes({ sureOf: [...(me.sureOf ?? []), x.id] }) - strikes();
  const die = price(scene, { limited: true, share: 1 / Math.max(1, me.dice?.left) });

  // It lasts a minute, and goes on to the next enemy: more than this one turn.
  const vow = best(all('vow-of-enmity'), (x) => 2 * extra(x) - 0.5 * price(scene, { limited: true }));
  if (vow?.value > 0 && !(me.sureOf ?? []).includes(vow.x.id)) steps.push({ first: true, value: vow.value, option: vow.option, why: `to hunt down ${vow.x.name}` });
  const feint = best(all('feinting-attack'), (x) => extra(x) - 0.5 * die);
  if (feint?.value > 0 && !acted) steps.push({ first: true, value: feint.value, option: feint.option, why: 'to attack with Advantage' });
  const [lunge] = all('lunging-attack');
  if (lunge && !reached) steps.push({ value: 0.03 * worth(me) + 0.1, option: lunge, why: 'to get there and strike harder' });
  // An ally who hits much harder than it does itself.
  const own = Math.max(0, ...me.strikes.map(({ damage }) => damage));
  const strongest = (x) => Math.max(0, ...x.strikes.map(({ damage }) => damage));
  const order = best(all('commanders-strike'), strongest);
  if (order && reached && order.value + me.dice.die / 2 > 1.7 * own) steps.push({ value: strikes() + 0.1, option: order.option, why: `because ${order.x.name} hits harder` });
  const know = best(all('know-your-enemy'), worth);
  if (know && acted) steps.push({ value: 0.2, option: know.option, why: 'to learn what hurts it' });

  const [divine] = all('rage-of-the-gods');
  if (divine) steps.push({ first: true, value: 0.2 * worth(me) + 0.2, option: divine, why: 'to fly and be hurt less' });
  // Advantage on attacks and saves for a round, for everyone near.
  const [zeal] = all('zealous-presence');
  if (zeal) {
    const near = friends.filter((x) => x !== me && !x.down && x.space && distance(scene.grid, me.space, x.space) <= 60);
    const gain = near.reduce((sum, x) => sum + 0.32 * x.power, 0) - 0.5 * price(scene, { limited: true });
    if (gain > 0) steps.push({ value: gain, option: zeal, why: 'to spur its friends on' });
  }
  // The second group (P53): what makes a tough fight easier for all of it.
  const lasting = (name, gain, share, why) => {
    const [option] = all(name);
    const value = gain - price(scene, { limited: true, ...(share ? { share } : {}) });
    if (option && value > 0) steps.push({ first: true, value, option, why });
  };
  const focus = (cost) => cost / Math.max(cost, me.focus?.left ?? 0);
  if ((me.focus?.left ?? 0) >= 2) lasting('elemental-attunement', 0.2 * worth(me) + 0.2, focus(1), 'to strike from farther away');
  lasting('living-legend', 0.25 * worth(me), 0, 'to miss less');
  const threat = harm(scene, dangerAt(scene, me, me.space));
  lasting('elder-champion', 0.1 * worth(me) + 0.3 * shareLost(10 * TURNS, Math.max(1, me.left), me.max) * worth(me), 0, 'to heal every turn');
  const [cloak] = all('cloak-of-shadows');
  const hides = 0.3 * worth(me) + 0.4 * threat * TURNS - price(scene, { limited: true, share: focus(3) });
  if (cloak && hides > 0) steps.push({ value: hides, option: cloak, why: 'to be unseen' });
  // Nobody can be got to on foot: a leap to the nearest of them.
  if (!reached && !acted) {
    for (const [name, why] of [['travel-as-rage-starts', 'to get there'], ['eagle', 'to get there'], ['shadow-step', 'to get there and strike with Advantage'], ['travel-along-the-tree', 'to get there'], ['arcane-charge', 'to get there'], ['moonlight-step', 'to get there and strike with Advantage']]) {
      // With a Focus Point, a strike follows a Shadow Step.
      const leap = all(name).find(({ action }) => action.amount) ?? all(name)[0];
      if (leap) steps.push({ value: 0.03 * worth(me) + 0.1, option: leap, why });
    }
  }
  thirdSteps(scene, { main, all, best, lasting, strikes, acted, reached, threat, steps });
  fifthSteps(scene, { all, best, threat, steps });
  // One of the strikes of a Flurry of Blows, for a friend who needs it more.
  const mercy = best(all('hand-of-healing-in-flurry'), (x) => worthOn(scene, { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, range: 5, heal: me.martialDie + 3 }, x));
  if (mercy?.value > strikes()) steps.push({ value: mercy.value, option: mercy.option, why: `to heal ${mercy.x.name}` });
  const [angel] = all('avenging-angel');
  if (angel && me.aura) {
    const near = standing.filter((x) => distance(scene.grid, me.space, x.space) <= me.aura.feet + 10 && !looksImmune(scene, { conditions: [{ condition: 'frightened' }] }, x));
    const gain = near.reduce((sum, x) => sum + 0.12 * worth(x), 0) + 0.1 * worth(me) - price(scene, { limited: true });
    if (gain > 0) steps.push({ first: true, value: gain, option: angel, why: 'to fly and to frighten whoever comes near' });
  }
  return steps;
}

/** The last group (P53): a link with an enemy's mind, and an illusion to fight beside. */
function fifthSteps(scene, { all, best, threat, steps }) {
  const { me, friends, standing } = scene;
  const gap = (a, b) => (a.space && b.space ? distance(scene.grid, a.space, b.space) : Infinity);
  const goesOn = 0.6 * TURNS;
  // Half of those it tries it on shake it off. The strongest is also the likeliest to come for it.
  // Another link would only end the one it has.
  const isLinked = standing.some(({ id }) => id === me.mind?.on);
  const link = best(isLinked ? [] : all('clairvoyant-combatant'), (x) =>
    0.5 * goesOn * (0.32 * me.power + 0.2 * threat * (x.power / Math.max(1, ...standing.map(({ power }) => power)))) - price(scene, me.mind?.level ? { level: me.mind.level } : { limited: true }));
  if (link?.value > 0) steps.push({ first: true, value: link.value, option: link.option, why: `to foresee what ${link.x.name} does` });

  // Advantage for those who fight beside the illusion: the Cleric, and from level 17 its friends.
  const shares = me.rules?.includes('improved_duplicity');
  const helps = (x, foe) => !x.down && x.space && x.strikes?.some(({ melee }) => melee) && gap(x, foe) <= 5 + (x === me ? 0 : x.speed ?? 0);
  const gains = (foe) => [me, ...(shares ? friends.filter((x) => x !== me) : [])].filter((x) => helps(x, foe)).reduce((sum, x) => sum + 0.32 * x.power, 0);
  // Not beside someone whom a blow would only wake.
  const near = standing.filter((x) => !x.wakes && (!x.dazed || standing.every(({ dazed }) => dazed))).sort((a, b) => a.near - b.near)[0];
  // Improved Duplicity heals someone beside the illusion as it ends, which takes no action.
  const [over] = all('end-duplicity');
  if (over && shares && me.double) {
    const heals = { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, range: 1000, heal: me.clericLevel };
    const mended = Math.max(0, ...friends.concat(me).filter((x) => x === me || (x.space && gap({ space: me.double }, x) <= 5)).map((x) => worthOn(scene, heals, x)));
    const leaves = near && distance(scene.grid, me.double, near.space) <= 5 ? goesOn * gains(near) : 0;
    if (mended > leaves + price(scene, { limited: true, share: 0.2 })) steps.push({ first: true, value: mended - leaves, option: over, why: 'to be healed by its illusion' });
  }
  const [double] = all('invoke-duplicity');
  const value = near && !me.double ? goesOn * gains(near) - price(scene, { limited: true, share: 0.4 }) : 0;
  const [follow] = all('move-duplicity');
  if (follow && near && me.double && distance(scene.grid, me.double, near.space) > 5 && gains(near) > 0) {
    steps.push({ first: true, value: gains(near), option: follow, why: 'to fight beside its illusion' });
  }
  if (double && value > 0) steps.push({ first: true, value, option: double, why: 'to fight beside its illusion' });
}

/** The third group (P53): the Colleges, Domains and Circles that do something in their own turn. */
function thirdSteps(scene, { main, all, best, lasting, strikes, acted, reached, threat, steps }) {
  const { me, friends, standing } = scene;
  const gap = (a, b) => (a.space && b.space ? distance(scene.grid, a.space, b.space) : Infinity);
  const top = (does, list) => Math.max(0, ...list.map((x) => worthOn(scene, does, x)));

  lasting('unbreakable-majesty', 0.4 * threat * TURNS, 0, 'to be hard to hit');
  const [mantle] = all('mantle-of-inspiration');
  if (mantle) {
    const gets = { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, range: 60, temporary: mantle.does?.temporary ?? 9 };
    const gain = friends.filter(({ id }) => mantle.action.targets.includes(id)).reduce((sum, x) => sum + worthOn(scene, gets, x), 0) - price(scene, { limited: true });
    if (gain > 0) steps.push({ value: gain, option: mantle, why: 'to shield its friends' });
  }
  const [corona] = all('corona-of-light');
  const lit = standing.filter((x) => gap(me, x) <= 60).length;
  if (corona && lit >= 3) steps.push({ value: 0.1 * lit * worth(me), option: corona, why: 'to make its light harder to withstand' });
  // Whom a Trip should also bring down, once the attacks of this turn are made.
  const hand = best(all('mage-hand-legerdemain'), (x) => 1 / (1 + x.near));
  if (hand && acted) steps.push({ value: 0.05, option: hand.option, why: `to trip ${hand.x.name} as well` });

  const { circle } = me;
  if (!circle) return;
  const use = price(scene, { limited: true, share: 1 / Math.max(1, circle.uses.left) });
  const shot = top(circle.arrow, standing.filter((x) => gap(me, x) <= 60));
  const [archer] = all('starry-archer');
  if (archer && !circle.starry && 2.5 * shot > use) steps.push({ first: true, value: 2.5 * shot - use, option: archer, why: 'to shoot with the light of the stars' });
  const [arrow] = all('luminous-arrow');
  if (arrow && shot > 0) steps.push({ value: shot, option: arrow, why: 'to shoot with the light of the stars' });

  const { feet, does } = circle.waves;
  const strikesAround = (y) => top(does, standing.filter((x) => gap(y, x) <= feet));
  const own = strikesAround(me);
  const [wrath] = all('wrath-of-the-sea');
  if (wrath && 2.5 * own > use) steps.push({ first: true, value: 2.5 * own - use, option: wrath, why: 'to surround itself with the sea' });
  const gift = best(all('oceanic-gift').filter(({ target }) => target !== me.id), (x) => (x.down ? 0 : strikesAround(x)));
  if (gift && gift.value > own && 2.5 * gift.value > use) steps.push({ first: true, value: 2.5 * gift.value - use, option: gift.option, why: `to surround ${gift.x.name} with the sea` });
  const [waves] = all('crashing-waves');
  if (waves) {
    const value = Math.max(0, ...friends.concat(me).filter(({ id }) => circle.sea.includes(id)).map(strikesAround));
    if (value > 0) steps.push({ value, option: waves, why: 'to strike with the sea' });
  }
  // The place beside an enemy that it is already at, for the Advantage.
  const [step] = all('moonlight-step');
  if (step && reached && !acted) {
    // Only when attacking is what it will do: Advantage is nothing to a spell that heals or asks for a save.
    const gain = strikes({ steady: true }) - Math.max(strikes(), main) - 0.5 * price(scene, { limited: true, share: 1 / Math.max(1, circle.steps?.left) });
    if (gain > 0) steps.push({ first: true, value: gain, option: step, why: 'to strike with Advantage' });
  }
}

const TROUBLE = { frightened: 3, poisoned: 2, charmed: 1 };

/**
 * What a martial class answers to a question of its own: what to regain as Initiative is rolled,
 * which condition Self-Restoration ends, and at whom to redirect an attack.
 * @returns {object | null | undefined} the option, null for none of them, undefined for a question that isn't one of these
 */
export function martialAnswer(scene, ways) {
  const { me, foes } = scene;
  const [first] = ways;
  if (first.id.startsWith('at-initiative:')) {
    return ways.find(({ id }) => {
      // Once per Long Rest each, so not for a single use or a few points.
      if (id.endsWith('persistent-rage')) return me.rages.left === 0 || me.rages.max - me.rages.left >= 2;
      if (id.endsWith('uncanny-metabolism')) return me.focus.left <= me.focus.max / 2 || (me.focus.left < me.focus.max && me.left <= me.max / 2);
      return true;
    }) ?? null;
  }
  if (first.id.startsWith('self-restoration:')) {
    const worst = ({ id }) => TROUBLE[id.split(':').at(-1)] ?? 0;
    return ways.reduce((best, way) => (worst(way) > worst(best) ? way : best));
  }
  if (first.id.startsWith('redirect:')) {
    const bonus = Math.max(...me.strikes.map((s) => s.bonus));
    const does = { roll: 'save', ability: 'dex', dc: 8 + bonus, damage: { dice: 2 * me.martialDie, flat: 5, types: [] } };
    const cost = price(scene, { limited: true, share: 1 / Math.max(1, me.focus.left) });
    let best = null;
    for (const option of ways) {
      const target = foes.find(({ id }) => id === option.target);
      const value = target && !target.down ? worthOn(scene, does, target) - cost : 0;
      if (value > 0 && !(best?.value >= value)) best = { option, value };
    }
    return best?.option ?? null;
  }
  return undefined;
}
