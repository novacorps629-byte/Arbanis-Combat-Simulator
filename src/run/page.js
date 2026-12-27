// The replay page: one HTML file with everything in it, so that it opens from a folder without the
// internet. web/replay.html is the page itself, and web/frames.js works out the map from the log.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readableRest, tellEach } from '../log/readable.js';
import { listing } from './names.js';
import { changesOf, count, percent } from './report.js';
import { readFights } from './results.js';
import { joinTallies, tallyFight } from './tally.js';

const HOME = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** What tells whether a fight played again is the one that was watched. */
export const fingerprint = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

/** The kinds of fight worth watching, and which of the played ones to take for each. */
const KINDS = {
  typical: { title: 'A typical fight', choose: typical },
  close: { title: 'A close one', choose: close },
  loss: { title: ({ draw }) => (draw ? 'A draw' : 'A loss'), choose: lostOne },
  star: { title: 'One where it was mostly', choose: (all) => best(all, (x) => x.star) },
};
export const kindsOfFight = Object.keys(KINDS);

const best = (all, score) => all.reduce((a, b) => (!a || score(b) > score(a) ? b : a), null);
const middle = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

/** The one nearest the middle in rounds and Hit Points left, among those that ended the usual way. */
function typical(all) {
  const won = all.filter((x) => x.won);
  const usual = won.length * 2 >= all.length ? won : all.filter((x) => !x.won);
  const [rounds, hp] = ['rounds', 'hp'].map((key) => middle(usual.map((x) => x[key])));
  return best(usual, (x) => -Math.abs(x.rounds - rounds) / Math.max(1, rounds) - Math.abs(x.hp - hp));
}
/** A typical loss, or a typical draw when no fight was lost. */
function lostOne(all) {
  const lost = all.filter(({ won, draw }) => !won && !draw);
  return typical(lost.length ? lost : all.filter(({ draw }) => draw));
}
/** The win with the most of the party down, and then the fewest Hit Points left. */
function close(all) {
  return best(all.filter(({ won }) => won), (x) => x.fell - x.hp);
}

/**
 * The fights of a result to watch: some by number, or one of each kind.
 * @param {object} result from findResult
 * @param {object} how
 * @param {number[]} [how.numbers]
 * @param {string[]} [how.kinds] of kindsOfFight
 * @param {string} [how.star] who should have mattered most, by id
 * @returns {Promise<{ found: { fight, title, about, parts }[], missing: string[] }>}
 */
export async function chooseFights(result, { numbers = [], kinds = [], star }) {
  const { summary } = result;
  const creatures = summary.totals.creatures;
  if (kinds.includes('star') && creatures[star]?.side !== summary.side) {
    throw new Error(`"${star}" isn't in the party of ${result.name}. Use --who with one of ${listing(Object.keys(creatures).filter((id) => creatures[id].side === summary.side))}.`);
  }
  const all = [];
  for await (const { fight, parts } of readFights(result)) all.push(lookAt(fight, parts, summary.side, star));
  const missing = [];
  const chosen = new Map();
  const choose = (x, title) => {
    if (chosen.has(x.fight)) chosen.get(x.fight).title += `, and ${title[0].toLowerCase()}${title.slice(1)}`;
    else chosen.set(x.fight, { ...x, title });
  };
  for (const number of numbers) {
    const x = all.find(({ fight }) => fight === number);
    if (!x) throw new Error(`${result.name} has ${count(all.length, 'fight')}, so there is no number ${number}.`);
    choose(x, `${summary.plan.name}, number ${number}`);
  }
  for (const kind of kinds) {
    const x = all.length ? KINDS[kind].choose(all) : null;
    if (!x || (kind === 'star' && !x.star)) missing.push(kind);
    else {
      const { title } = KINDS[kind];
      choose(x, kind === 'star' ? `One where ${creatures[star].name} mattered most` : typeof title === 'function' ? title(x) : title);
    }
  }
  return { found: [...chosen.values()].map((x) => ({ fight: x.fight, title: x.title, about: aboutOf(x, creatures[star]?.name), parts: x.parts })), missing };
}

/** What choosing needs to know of one fight. */
function lookAt(fight, parts, side, star) {
  const tallies = parts.map(tallyFight);
  const tally = tallies.length === 1 ? tallies[0] : joinTallies(tallies);
  const own = Object.entries(tally.creatures).filter(([, c]) => c.side === side && !c.owner);
  const theirs = new Set([star, ...Object.entries(tally.creatures).filter(([, c]) => c.owner === star).map(([id]) => id)]);
  const uses = tally.uses.filter(({ who, changed, kind }) => theirs.has(who) && changed === true && kind === 'ability');
  const turns = (tally.lost ?? []).filter(({ by }) => theirs.has(by)).length;
  const [hp, max] = ['hp', 'max'].map((key) => own.reduce((sum, [, c]) => sum + c[key], 0));
  return {
    fight, parts, won: tally.winner === side, draw: tally.winner === null, rounds: tally.rounds,
    hp: hp / max, fell: own.filter(([, c]) => c.dropped).length, fallen: own.filter(([, c]) => c.dropped).map(([, c]) => c.name),
    // A lost enemy turn counts as three other changed results: a whole turn is several rolls.
    star: uses.length + 2 * turns, changed: uses.length, turns,
  };
}

function aboutOf(x, starName) {
  const end = x.won ? 'The party won' : x.draw ? 'Nobody won' : 'The party lost';
  const fallen = x.fallen.length ? `${listing(x.fallen)} fell to 0 Hit Points` : 'nobody in the party fell';
  const star = starName && x.changed ? ` ${starName} changed the result ${x.changed === 1 ? 'once' : `${x.changed} times`} and cost enemies ${count(x.turns, 'whole turn')}.` : '';
  return `${end} in ${count(x.rounds, 'round')} with ${percent(x.hp, 1)} of its Hit Points left, and ${fallen}.${star}`;
}

/** What it takes to play a fight again: marks carry this, and never the fight itself. */
export const referenceOf = ({ summary }, fight, parts) => ({
  id: summary.plan.id, kind: summary.kind, changes: summary.plan.changes.map(({ change }) => change),
  seed: summary.seed, fight, tactics: summary.tactics.used, simulator: summary.simulator, rules: summary.rules, events: fingerprint(parts),
});

/**
 * @param {{ result: object, fight: number, title: string, about: string, parts: object[][] }[]} chosen
 * @param {Map<string, object>} maps from loadContent
 * @param {string} [root] where the pictures of the maps are read from
 * @returns {string} the whole page
 */
export function makePage(chosen, maps, root = HOME) {
  const used = {};
  const fights = chosen.map(({ result, fight, title, about, parts }) => {
    const names = new Map(parts.flat().flatMap((e) => (e.type === 'fight' ? e.creatures : e.type === 'arrives' ? [e.creature] : [])).map(({ id, name }) => [id, name]));
    let rest = null;
    const shown = [];
    parts.forEach((events, i) => {
      if (events[0].type === 'rest') {
        rest = readableRest(events, names).split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2));
        return;
      }
      const { map } = events[0];
      used[map] ??= mapFor(maps.get(map), map, root);
      const words = tellEach(events);
      shown.push({ part: i + 1, map, before: rest, events: events.map((event, n) => (words[n] === null ? event : { ...event, say: words[n] })) });
      rest = null;
    });
    const { summary } = result;
    return { title, about, name: `${summary.plan.name}${changesOf(summary.plan)}`, side: summary.side, reference: referenceOf(result, fight, parts), parts: shown };
  });
  const data = { id: createHash('sha256').update(JSON.stringify(fights.map(({ reference }) => reference))).digest('hex').slice(0, 12), maps: used, fights };
  // The data can't end the script it is in. A function, because "$&" means something in a replacement.
  return pageText('replay.html')
    .replace('"DATA"', () => JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029'));
}

/** A page of the web folder with the code that several pages share copied in. */
export function pageText(name) {
  const read = (file) => readFileSync(join(HOME, 'web', file), 'utf8');
  return read(name).replace('/* SHARED */', () => ['frames.js', 'ground.js'].map((file) => read(file).replace(/^import .*\n/gm, '').replace(/^export /gm, '')).join('\n'));
}

/** The picture of a map, and what kind it is. */
export function pictureOf(map, root = HOME) {
  const file = join(root, 'content/maps', map.picture.file);
  if (!existsSync(file)) throw new Error(`The picture "${map.picture.file}" of the map "${map.id}" isn't in content/maps.`);
  return { type: TYPES[extname(file).toLowerCase()], data: readFileSync(file) };
}

/** A map with its picture inside it. */
function mapFor(map, id, root) {
  if (!map) throw new Error(`The map "${id}" isn't in content/maps any more, so its fights can't be shown.`);
  if (!map.picture) return map;
  const { type, data } = pictureOf(map, root);
  return { ...map, picture: { ...map.picture, data: `data:${type};base64,${data.toString('base64')}` } };
}
