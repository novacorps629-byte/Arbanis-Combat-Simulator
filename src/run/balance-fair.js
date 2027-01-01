// The fairer subclass tests (Allen, 30 December 2026). What differs from balance-parties.js: forty groups of enemies
// for each level, drawn by chance; two parties around each character; the same spell list for everyone of a class;
// each class also without a subclass; and the tactics that look ahead.
//
//   node src/run/balance-fair.js --set enemies            fit the enemies, once. The result goes in fair-groups.json
//   node src/run/balance-fair.js --set singles            one character under test in a standard party
//   node src/run/balance-fair.js --set mixed              two of Allen's and two standard characters, and their twins
//   node src/run/balance-fair.js --set days               full days: random fights until one is lost, eight at most
//   node src/run/balance-fair.js --set days --size 0.5,0.7   only the two standard parties, to choose the size of a day's fights
//   node src/run/balance-fair.js --fights 5 --from 6      five fights with each group, from the sixth on
//   node src/run/balance-fair.js --part 3/18              one of 18 equal shares, for several computers
//   node src/run/balance-fair.js --level 5 --only s1,s2   one level (or some: 3,5), or only these parties
//   node src/run/balance-fair.js --set enemies --only 17-mixed-7 --draw 12   twelve more draws for one that found no fit
//   node src/run/balance-fair.js --groups 5-boss-1,5-boss-2   only these groups
//   node src/run/balance-fair.js --again                 against other groups, to see whether something shows up again
//   node src/run/balance-fair.js --skip 104               without the first 104 groups, which have been played
//   node src/run/balance-fair.js --without familiar:Ill-Wishing   without an action or a spell of a witch's familiar, or
//                                                        without a spell of the lists, such as witchfire: what is it worth?
//   node src/run/balance-fair.js --without withering:weird        without one spell of the witch's Withering
//   node src/run/balance-fair.js --without action:boil-over       without an action that a subclass gives
//   node src/run/balance-fair.js --without mephits:damage        mephits of Boil Over that hurt nobody, but are there to be hit
//   node src/run/balance-fair.js --without familiar-command      a witch's familiar below level 5 attacks and casts freely, as before 31 December 2026
//   node src/run/balance-fair.js --without mephits:breath        mephits of Boil Over without their breath
//   node src/run/balance-fair.js --without third-charge          a Seer below level 5 with two charm charges instead of three
//   node src/run/balance-fair.js --without late-bite             a Malefic Witch with Malign Bite from level 2, as before 31 December 2026
//   node src/run/balance-fair.js --without witchs-vigil          a Cauldron Witch without that spell, which Version 4 doesn't list; `no-vigil-2` gives
//                                                        it to the Cauldron Witch of Witch 2.0, whose draft doesn't have it
//   node src/run/balance-fair.js --without free-curses           witches whose ongoing curses need Concentration, as a test
//   node src/run/balance-fair.js --without early-wounds          the familiar of a witch below level 5 without Inflict Wounds
//   node src/run/balance-fair.js --without third-brew            a witch below level 5 with one brew less: the one she makes last
//   node src/run/balance-fair.js --without "third-charge;late-bite"   first without the one, then without the other
//   node src/run/balance-fair.js --without curses                witches with no curses; also `charms` or `brews`
//   node src/run/balance-fair.js --give wizard:mass-suggestion   a spell of its class that its list leaves out, taken first
//   node src/run/balance-fair.js --curses wis            a witch's curses against another save than Charisma
//   node src/run/balance-fair.js --tactics fast           the quicker tactics of the earlier tests
//
// It prints a line of JSON for every party and group: how many fights it won, and the Hit Points it had left in each.

import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { healersOf } from './balance-days.js';
import { planOf, shareLeft } from './balance.js';
import { loadContent } from './content.js';
import { playPlan } from './day.js';
import { randomFrom } from './fair-dice.js';
import { fit, KINDS, LEVELS, PER_KIND } from './fair-enemies.js';
import { mixed, singles, TEAMS, withPlain } from './fair-parties.js';
import { SPELL_LISTS } from './fair-spells.js';
import { contentFor } from './fight.js';
import { tallyFight } from './tally.js';

const read = (name) => {
  const path = fileURLToPath(new URL(name, import.meta.url));
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
};
export const groups = () => read('./fair-groups.json');
/** Other groups, drawn later in the same way: whether something shows up again against them. */
export const newGroups = () => read('./fair-groups-again.json');

/** Every nth job, so that each share has some of every party, level and kind of enemy. */
export function shareOf(jobs, part = '1/1') {
  const [, which, count] = /^(\d+)\/(\d+)$/.exec(part)?.map(Number) ?? [];
  if (!(which >= 1 && which <= count)) throw new Error(`A part is written like "3/18", not "${part}".`);
  return jobs.filter((_, i) => i % count === which - 1);
}

export const LONGEST_DAY = 8;
/** How large a day's fights are beside the single ones, so that a standard party wins about four of the eight (tried out on 31 December 2026). */
const DAY_SIZE = { 3: 0.4, 5: 0.35, 11: 0.5, 17: 0.5 };

/**
 * One day: eight groups by chance, and where the Short Rests are. Every other day has one after each fight, and the
 * others have two in all. Groups led by a boss are left out, because one creature can't be made smaller.
 */
export function dayOf(all, level, day, size = DAY_SIZE[level]) {
  const { shuffled } = randomFrom(`day-${level}-${day}`);
  const fights = shuffled(all.filter((group) => group.level === level && group.kind !== 'boss')).slice(0, LONGEST_DAY)
    .map(({ id, map, enemies }) => ({ id, map, enemies: smaller(enemies, size) }));
  const rests = day % 2 ? 'each' : 'two';
  return { fights, rests, restAfter: rests === 'each' ? fights.map((_, i) => i + 1) : [2, 4] };
}

/** That share of the creatures, and at least one. Those that come in numbers make up for the ones that can't be halved. */
function smaller(enemies, size) {
  const all = Object.entries(enemies);
  const total = Math.max(1, Math.round(size * all.reduce((sum, [, count]) => sum + count, 0)));
  const kept = {};
  let left = total;
  for (const [id, count] of all) {
    const share = id === all.at(-1)[0] ? left : Math.min(count, left);
    if (share > 0) kept[id] = share;
    left -= share;
  }
  return kept;
}

/** Every job of a set. */
export function jobsOf({ set, level, only, fights = 5, from = 1, tactics = 'full', size, skip = 0, draw = 0, groups: these, without, curses, give, again = false }) {
  const levels = LEVELS.filter((at) => !level || String(level).split(',').map(Number).includes(at));
  if (set === 'enemies') return levels.flatMap((at) => KINDS.flatMap((kind) => Array.from({ length: PER_KIND }, (_, place) => ({ set, level: at, kind, place, draw: Number(draw) }))))
    .filter(({ level: at, kind, place }) => !only || only.split(',').includes(`${at}-${kind}-${place + 1}`));
  const parties = { singles, mixed, days: singles }[set]?.();
  if (!parties) throw new Error(`There is no set called "${set}". The sets are enemies, singles, mixed and days.`);
  const variants = without?.split(';') ?? [undefined];
  const wanted = parties.filter(({ id }) => !only || only.split(',').includes(id));
  if (set === 'days') {
    const sizes = size?.split(',').map(Number) ?? [undefined];
    const standard = Object.values(TEAMS).map((party) => party.join());
    return levels.flatMap((at) => Array.from({ length: Number(fights) }, (_, i) => Number(from) + i).flatMap((day) => sizes.flatMap((one) =>
      wanted.filter(({ party }) => !size || standard.includes(party.join())).flatMap(({ id, party }) => variants.map((less) => ({ set, id, party, level: at, day, size: one, tactics, without: less, curses }))))));
  }
  return (again ? newGroups() : groups()).slice(Number(skip)).filter((group) => levels.includes(group.level) && (!these || these.split(',').includes(group.id))).flatMap((group) => wanted.flatMap(({ id, party }) => variants.map((less) => ({ set, id, party, group, from: Number(from), to: Number(from) + Number(fights) - 1, tactics, without: less, curses, give }))));
}

/** The same content, where a witch's familiar has some of its actions or spells less (`familiar:Ill-Wishing`). */
export function familiarsWithout(content, names) {
  const gone = names.filter((name) => name.startsWith('familiar:')).map((name) => name.slice('familiar:'.length));
  if (!gone.length) return content;
  const kept = (action) => (action.casts ? { ...action, casts: { ...action.casts, spells: action.casts.spells.filter(({ spell }) => !gone.includes(spell)) } } : action);
  const { summons } = content.catalog;
  const changed = Object.fromEntries(Object.entries(summons).filter(([, { stat_block: block }]) => block.actions?.some(({ name }) => name === 'Ill-Wishing')).map(([id, summon]) => [id, {
    ...summon,
    stat_block: { ...summon.stat_block, actions: summon.stat_block.actions.filter(({ name }) => !gone.includes(name)).map(kept) },
  }]));
  return { ...content, catalog: { ...content.catalog, summons: { ...summons, ...changed } } };
}

/** The same content, where a witch can't cast some spell with Withering (`withering:weird`). */
export function witheringWithout(content, names) {
  const gone = names.filter((name) => name.startsWith('withering:')).map((name) => name.slice('withering:'.length));
  if (!gone.length) return content;
  const witch = structuredClone(content.catalog.classes.witch);
  const strip = (part) => {
    if (part?.casts?.withers) part.casts.spells = part.casts.spells.filter((spell) => !gone.includes(spell));
    if (part && typeof part === 'object') Object.values(part).forEach(strip);
  };
  strip(witch);
  return { ...content, catalog: { ...content.catalog, classes: { ...content.catalog.classes, witch } } };
}

/** The same content, where no subclass gives an action (`action:boil-over`). */
export function actionsWithout(content, names) {
  const gone = names.filter((name) => name.startsWith('action:')).map((name) => name.slice('action:'.length));
  if (!gone.length) return content;
  const { subclasses } = content.catalog;
  const has = ({ actions }) => actions?.some(({ id }) => gone.includes(id));
  const changed = Object.entries(subclasses).filter(([, { features }]) => Object.values(features).some(has)).map(([id, subclass]) => [id, {
    ...subclass,
    features: Object.fromEntries(Object.entries(subclass.features).map(([level, given]) => [level, has(given) ? { ...given, actions: given.actions.filter((action) => !gone.includes(action.id)) } : given])),
  }]);
  if (!changed.length) throw new Error(`No subclass gives an action called ${gone.join(' or ')}.`);
  return { ...content, catalog: { ...content.catalog, subclasses: { ...subclasses, ...Object.fromEntries(changed) } } };
}

/**
 * The same content, where the mephits of Boil Over do no damage (`mephits:damage`). The averages stay,
 * which the tactics go by, so that everyone plays with and against them as before.
 */
export function mephitsWithout(content, names) {
  if (!names.includes('mephits:damage')) return content;
  const harmless = (x) => {
    if (Array.isArray(x)) return x.map(harmless);
    if (!x || typeof x !== 'object') return x;
    return x.dice && x.type ? { ...x, bonus: -1000 } : Object.fromEntries(Object.entries(x).map(([key, value]) => [key, harmless(value)]));
  };
  const { summons } = content.catalog;
  return { ...content, catalog: { ...content.catalog, summons: Object.fromEntries(Object.entries(summons).map(([id, summon]) => [id, /^cauldron-.*-mephit$/.test(id) ? harmless(summon) : summon])) } };
}

/**
 * The same content with other witches than the rules say. Two switches bring back the witch from before 31 December
 * 2026, when Allen made two of these tests into rules for the levels below 5: her familiar needs no command
 * (`familiar-command`), and Malign Bite comes at level 2 (`late-bite`). The others make her milder, and are tests and no
 * rules: the mephits have no breath (`mephits:breath`), and below level 5 the Seer has two charm charges
 * (`third-charge`) and the familiar can't cast Inflict Wounds yet (`early-wounds`).
 */
export function milder(content, names) {
  const { classes, subclasses, summons } = content.catalog;
  const changed = { classes: { ...classes }, subclasses: { ...subclasses }, summons: { ...summons } };
  const wanted = ['familiar-command', 'mephits:breath', 'third-charge', 'late-bite', 'early-wounds'].filter((name) => names.includes(name));
  if (!wanted.length) return content;
  const at = (whole, level, change) => ({ ...whole, features: { ...whole.features, [level]: change(whole.features[level]) } });
  if (wanted.includes('familiar-command')) {
    changed.classes.witch = at(classes.witch, 1, (given) => ({ ...given, actions: given.actions.filter(({ id }) => id !== 'command-familiar') }));
  }
  if (wanted.includes('mephits:breath')) {
    for (const [id, summon] of Object.entries(summons).filter(([id]) => /^cauldron-.*-mephit$/.test(id))) {
      changed.summons[id] = { ...summon, stat_block: { ...summon.stat_block, actions: summon.stat_block.actions.filter(({ name }) => !/ Breath$/.test(name)) } };
    }
  }
  if (wanted.includes('third-charge')) {
    changed.subclasses.seer = at(subclasses.seer, 2, (given) => ({ ...given, resources: given.resources.map((x) => (x.id === 'charm-charges' ? { ...x, max: { ...x.max, value: 2 } } : x)) }));
  }
  if (wanted.includes('late-bite')) {
    const without = at(subclasses['malefic-witch'], 5, (given) => ({ ...given, rules: given.rules.filter((rule) => rule !== 'malign_bite') }));
    changed.subclasses['malefic-witch'] = at(without, 2, (given) => ({ ...given, rules: [...given.rules, 'malign_bite'] }));
  }
  if (wanted.includes('early-wounds')) {
    // The spells that come before level 5 stand in one action. Until then it has the others alone.
    const wounds = ({ spell }) => spell === 'inflict-wounds';
    const split = (action) => (!action.only && action.casts?.spells.some(wounds)
      ? [{ ...action, only: 'class_level < 5', casts: { ...action.casts, spells: action.casts.spells.filter((x) => !wounds(x)) } }, { ...action, only: 'class_level >= 5' }]
      : [action]);
    for (const [id, summon] of Object.entries(summons).filter(([, { stat_block: block }]) => block.actions?.some(({ name }) => name === 'Ill-Wishing'))) {
      changed.summons[id] = { ...summon, stat_block: { ...summon.stat_block, actions: summon.stat_block.actions.flatMap(split) } };
    }
  }
  return { ...content, catalog: { ...content.catalog, ...changed } };
}

/**
 * The same content, where Witch's Vigil, a spell of Allen's that Version 4 doesn't list, is taken from the Cauldron
 * Witch (`witchs-vigil`), or where the Cauldron Witch of Witch 2.0 isn't left without it (`no-vigil-2`).
 */
export function vigils(content, names) {
  const { subclasses } = content.catalog;
  const changed = { ...subclasses };
  const at2 = (id, change) => {
    const { features } = subclasses[id];
    changed[id] = { ...subclasses[id], features: { ...features, 2: { ...features[2], spells: change(features[2].spells ?? []) } } };
  };
  if (names.includes('witchs-vigil')) at2('cauldron-witch', (spells) => spells.filter((id) => id !== 'witchs-vigil'));
  if (names.includes('no-vigil-2')) at2('cauldron-witch-2', (spells) => [...spells, 'witchs-vigil']);
  return { ...content, catalog: { ...content.catalog, subclasses: changed } };
}

/** The same content, where the ongoing curses of both witches need Concentration (`free-curses`; Allen, 1 January 2027). */
export function cursesHeld(content, names) {
  if (!names.includes('free-curses')) return content;
  const { classes } = content.catalog;
  const held = (id) => {
    const { features } = classes[id];
    return { ...classes[id], features: { ...features, 1: { ...features[1], rules: [...(features[1].rules ?? []), 'curses_concentrate'] } } };
  };
  return { ...content, catalog: { ...content.catalog, classes: { ...classes, witch: held('witch'), 'witch-2': held('witch-2') } } };
}

/** The same content, where no witch knows a curse (`curses`) or a charm (`charms`). */
export function witchesWithout(content, names) {
  const goes = (x) => (names.includes('curses') && x?.save?.curse) || (names.includes('charms') && x?.uses === 'charm-charges');
  if (!names.includes('curses') && !names.includes('charms')) return content;
  const freed = (x) => {
    if (Array.isArray(x)) return x.filter((y) => !goes(y)).map(freed);
    return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([key, value]) => [key, freed(value)])) : x;
  };
  const { classes, subclasses } = content.catalog;
  return { ...content, catalog: { ...content.catalog, classes: { ...classes, witch: freed(classes.witch) }, subclasses: { ...subclasses, 'malefic-witch': freed(subclasses['malefic-witch']) } } };
}

/** The same plan, where nobody carries a witch's brew (`brews`), or a witch below level 5 has one less (`third-brew`). */
export function brewsGone(plan, content, names, level) {
  const { magic_items: items } = content.catalog;
  const isBrew = ([id]) => items[id]?.brew;
  // The bottles stand in the order in which she makes them, so the last one is the least useful.
  const oneLess = (carried) => {
    const last = carried.findLast(isBrew);
    return carried.map((each) => (each === last ? [each[0], each[1] - 1] : each)).filter(([, count]) => count > 0);
  };
  const less = names.includes('brews') ? (carried) => carried.filter((each) => !isBrew(each)) : names.includes('third-brew') && level < 5 ? oneLess : null;
  if (!less) return plan;
  const changed = (x) => {
    if (Array.isArray(x)) return x.map(changed);
    if (!x || typeof x !== 'object') return x;
    return Object.fromEntries(Object.entries(x).map(([key, value]) => [key, key === 'carry' && value ? Object.fromEntries(less(Object.entries(value))) : changed(value)]));
  };
  return { ...plan, parts: changed(plan.parts) };
}

/** The same content, where every curse of a witch is saved against with `ability`. */
export function cursesAgainst(content, ability) {
  if (!ability) return content;
  if (!['str', 'dex', 'con', 'int', 'wis', 'cha'].includes(ability)) throw new Error(`"${ability}" isn't an ability.`);
  const turned = (x) => {
    if (Array.isArray(x)) return x.map(turned);
    if (!x || typeof x !== 'object') return x;
    const same = Object.fromEntries(Object.entries(x).map(([key, value]) => [key, turned(value)]));
    return x.curse && x.ability ? { ...same, ability } : same;
  };
  const { classes, subclasses } = content.catalog;
  return { ...content, catalog: { ...content.catalog, classes: { ...classes, witch: turned(classes.witch) }, subclasses: { ...subclasses, 'malefic-witch': turned(subclasses['malefic-witch']) } } };
}

/** The spell lists, with more at the top of some (`wizard:mass-suggestion`) and without those of `less`. */
export function listsWith(give, less = []) {
  const more = give?.split(',').map((pair) => pair.split(':')) ?? [];
  const wrong = more.find(([who, spell]) => !SPELL_LISTS[who] || !spell);
  if (wrong) throw new Error(`Write it like "wizard:mass-suggestion", not "${wrong.join(':')}".`);
  return Object.fromEntries(Object.entries(SPELL_LISTS).map(([who, spells]) => [who, [...more.filter(([to]) => to === who).map(([, spell]) => spell), ...spells].filter((spell) => !less.includes(spell))]));
}

/** The content with everything that `--without` and `--curses` change. */
const contentWith = (all, less, curses) => [vigils, familiarsWithout, witheringWithout, actionsWithout, mephitsWithout, witchesWithout, milder, cursesHeld].reduce((content, change) => change(content, less), cursesAgainst(all, curses));

/** One party's fights with one group. The dice differ from group to group, and are the same for every party. */
function playGroup(all, { party, group: { id, level, enemies, map }, from, to, tactics, without, curses, give }) {
  const less = without?.split(',') ?? [];
  const content = contentWith(all, less, curses);
  const lists = listsWith(give, less);
  const plan = brewsGone(planOf({ name: `fair-${id}`, party, level, enemies, map, lists }, content), content, less, level);
  const own = contentFor(content, plan);
  const left = [];
  for (let fight = from; fight <= to; fight++) {
    const tally = tallyFight(playPlan(plan, own, `fair-${id}-${fight}`, tactics)[0]);
    left.push(tally.winner === 'party' ? Number(shareLeft(tally).toFixed(3)) : 0);
  }
  return left;
}

/** One day of one party: the Hit Points it had left after each fight that it won. */
function playOneDay(all, { party, level, day, size, tactics, without, curses }) {
  const less = without?.split(',') ?? [];
  const content = contentWith(all, less, curses);
  const { fights, restAfter } = dayOf(groups(), level, day, size);
  const plans = fights.map(({ id, map, enemies }, i) => brewsGone(planOf({ name: `fair-day-${i + 1}-${id}`, party, level, enemies, map, lists: listsWith(undefined, less) }, content), content, less, level));
  const parts = plans.flatMap((plan, i) => [...plan.parts, ...(restAfter.includes(i + 1) && i + 1 < plans.length ? [{ rest: 'short' }] : [])]);
  const plan = { ...plans[0], id: 'fair-day', name: 'fair-day', kind: 'day', parts, healers: healersOf(plans[0].parts[0].setup), profiles: Object.assign({}, ...plans.map(({ profiles }) => profiles)) };
  const tallies = playPlan(plan, contentFor(content, plan), `fair-day-${level}-${day}`, tactics).filter(([first]) => first?.type === 'fight').map(tallyFight);
  return tallies.filter(({ winner }) => winner === 'party').map((tally) => Number(shareLeft(tally).toFixed(3)));
}

function fitOne(content, { level, kind, place, draw }) {
  return fit(content, level, kind, place, (enemies, map, from, to) => {
    // Half of the fights each.
    const half = (to - from + 1) / 2;
    const first = (from - 1) / 2 + 1;
    try {
      return Object.values(TEAMS).reduce((sum, party) => sum + playGroup(content, { party, group: { id: `fit-${level}-${kind}-${place}`, level, enemies, map }, from: first, to: first + half - 1, tactics: 'full' }).filter(Boolean).length, 0);
    } catch (error) {
      // Too many for the map.
      if (/too small for this many creatures/.test(error.message)) return null;
      throw error;
    }
  }, draw);
}

async function main() {
  const { values } = parseArgs({ options: { set: { type: 'string' }, level: { type: 'string' }, only: { type: 'string' }, fights: { type: 'string' }, from: { type: 'string' }, part: { type: 'string' }, tactics: { type: 'string' }, size: { type: 'string' }, skip: { type: 'string' }, draw: { type: 'string' }, groups: { type: 'string' }, again: { type: 'boolean' }, without: { type: 'string' }, curses: { type: 'string' }, give: { type: 'string' } } });
  const jobs = shareOf(jobsOf(values), values.part);
  await Promise.all(Array.from({ length: availableParallelism() }, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url));
    worker.on('error', reject);
    worker.on('message', (result) => {
      if (result) console.log(`FAIR ${JSON.stringify(result)}`);
      const job = jobs.shift();
      if (job) worker.postMessage(job);
      else worker.terminate().then(resolve, reject);
    });
  })));
}

if (!isMainThread) {
  const content = withPlain(await loadContent());
  parentPort.on('message', (job) => {
    const started = performance.now();
    const what = job.set === 'enemies' ? { set: job.set, level: job.level, kind: job.kind, place: job.place }
      : job.set === 'days' ? { set: job.set, id: job.id, level: job.level, day: job.day, size: job.size, tactics: job.tactics, without: job.without, curses: job.curses } : { set: job.set, id: job.id, group: job.group.id, from: job.from, tactics: job.tactics, without: job.without, curses: job.curses, give: job.give };
    try {
      const found = job.set === 'enemies' ? fitOne(content, job) : { left: job.set === 'days' ? playOneDay(content, job) : playGroup(content, job) };
      parentPort.postMessage({ ...what, ...found, seconds: Math.round((performance.now() - started) / 100) / 10 });
    } catch (error) {
      parentPort.postMessage({ ...what, problem: error.stack });
    }
  });
  parentPort.postMessage(null);
} else if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
