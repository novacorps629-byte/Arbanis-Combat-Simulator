// The tactics of the Circle of the First Song, Allen's own Druid subclass: which verse to sing and
// where, whether an ally joins in, what the land repeats, and where a bough sets somebody down.

import { areaSquares } from '../core/area.js';
import { distance, parseSquare, spaceSquares, standBlocked } from '../core/grid.js';
import { caution, dangerAt, failChance, harm, has, price, saveOf, worth, worthOn } from './score.js';

const D6 = 3.5;
/** The verses that are still to come cost nothing more, so a song is worth more than its first one. */
const LASTS = 1;
/** What a turn without its Speed takes from somebody who fights hand to hand and has nobody beside it. */
const HELD = 0.4;
/** Attacks with Disadvantage do about this much less. */
const BLIND = 0.3;
const WAYS = [[6, 0], [-6, 0], [0, 6], [0, -6], [5, 5], [-5, 5], [5, -5], [-5, -5], [3, 0], [-3, 0], [0, 3], [0, -3]];

const songOf = ({ view, me }) => view.songs?.[me.id] ?? { dc: 10, dice: 2, left: 1, inside: [] };
const verseDice = (scene) => D6 * songOf(scene).dice;
const dcOf = (scene) => songOf(scene).dc;
const fallen = (x) => has(x, 'paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated');

function rootsWorth(scene, x) {
  const dc = dcOf(scene);
  const hurt = worthOn(scene, { roll: 'save', ability: 'str', dc, damage: { dice: verseDice(scene), flat: 0, types: ['bludgeoning'] } }, x);
  if (x.size > 2 || fallen(x)) return Math.max(0, hurt);
  const alone = scene.friends.every((y) => y.down || !y.space || distance(scene.grid, x.space, y.space) > 5);
  return Math.max(0, hurt) + (alone ? HELD * failChance(dc, saveOf(x, 'str')) * x.power * (0.5 + 0.5 * scene.profile.teamwork) : 0);
}

/** How much safer this friend is elsewhere. Whoever fights hand to hand has to stay near, unless it is about to fall. */
function saved(scene, x, spaces) {
  if (!x.space || !spaces.length) return { value: 0 };
  const now = dangerAt(scene, x, x.space);
  const best = spaces.map((space) => ({ space, danger: dangerAt(scene, x, space) })).reduce((a, b) => (b.danger < a.danger - 1e-9 ? b : a));
  const weak = x.down ? 1 : x.left < 0.35 * x.max ? 1 : x.strikes?.some(({ melee }) => melee) && x !== scene.me ? 0 : 0.35;
  const care = x === scene.me ? caution(scene) : (scene.profile.priorities.protect / 3) * (0.5 + scene.profile.teamwork);
  return { space: best.space, value: weak * Math.max(0, harm({ ...scene, me: x }, now, care) - harm({ ...scene, me: x }, best.danger, care)) };
}
const spotsAround = ({ grid }, { space }) => (space ? WAYS.map(([dx, dy]) => ({ ...space, altitude: 0, position: { x: space.position.x + dx, y: space.position.y + dy } }))
  .filter(({ position, size }) => position.x >= 0 && position.y >= 0 && !standBlocked(grid, position, size, 0)) : []);
const boughWorth = (scene, x) => saved(scene, x, spotsAround(scene, x)).value;

/** Who can't see whom any more: the enemies' blows get worse, and so do its friends'. */
function thicketWorth(scene, inside) {
  const { friends, standing, grid } = scene;
  const isIn = ({ id }) => inside.has(id);
  const apart = (x, y) => isIn(x) !== isIn(y) && x.space && y.space && distance(grid, x.space, y.space) > 5;
  const up = friends.filter((x) => !x.down);
  const share = (x, others) => others.filter((y) => apart(x, y)).length / Math.max(1, others.length);
  const gained = standing.reduce((sum, x) => sum + (fallen(x) ? 0 : x.power * share(x, up)), 0);
  const lost = up.reduce((sum, x) => sum + x.power * share(x, standing), 0);
  return BLIND * (gained - 1.2 * lost);
}

const shelters = new WeakMap();
/** What it is worth to its druid to be in this space, in a thicket that stands: nobody outside sees it there. */
export function shelterAt(scene, space) {
  const { thicket, inside } = songOf(scene);
  if (!thicket || !spaceSquares(space).some(({ x, y }) => thicket.has(`${x},${y}`))) return 0;
  if (!shelters.has(scene)) {
    const others = inside.filter((id) => id !== scene.me.id);
    shelters.set(scene, Math.max(0, thicketWorth(scene, new Set([...others, scene.me.id])) - thicketWorth(scene, new Set(others))));
  }
  return shelters.get(scene);
}

function verseWorth(scene, { verse, foes, friends }, target) {
  const { standing } = scene;
  if (verse === 'thicket') return thicketWorth(scene, new Set([...foes, ...friends]));
  if (verse === 'roots') {
    const x = standing.find(({ id }) => id === target);
    return x ? rootsWorth(scene, x) : 0;
  }
  if (verse === 'bough') {
    const x = scene.friends.find(({ id }) => id === target);
    return x ? boughWorth(scene, x) : 0;
  }
  const does = { roll: 'save', ability: 'dex', dc: dcOf(scene), half: true, damage: { dice: verseDice(scene), flat: 0, types: ['bludgeoning'] } };
  const hits = standing.filter(({ id }) => foes.includes(id)).reduce((sum, x) => sum + worthOn(scene, does, x), 0);
  const healed = scene.friends.find(({ id }) => id === target);
  const heals = healed ? worthOn(scene, { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, heal: verseDice(scene) }, healed) : 0;
  return hits + Math.max(0, heals);
}

/** The Grove is at its widest with the third verse, which can also be the last. */
const WIDEST = 3;
/** What a verse is worth for the ones after it: until the third one, each makes the Grove grow. */
const growth = (scene, sung) => (sung > WIDEST ? 0 : 0.05 * nextWorth(scene));
/** What The Roots Wake would do to the best of the enemies near it. */
const nextWorth = (scene) => Math.max(0, ...scene.standing.filter((x) => x.near <= 60).map((x) => rootsWorth(scene, x)));

/** Whoever will be in the Grove: its druid isn't when it is about to walk out. */
function staysIn(scene, { point, sung, friends }, space) {
  const { me, grid } = scene;
  if (!point || !space || space === me.space) return friends;
  const squares = areaSquares(grid, { shape: 'cylinder', size: 5 * Math.min(WIDEST, sung), height: 20 }, null, { point });
  const isIn = spaceSquares(space).some(({ x, y }) => squares.has(`${x},${y}`));
  return [...friends.filter((id) => id !== me.id), ...(isIn ? [me.id] : [])];
}

/** A verse as a Bonus Action. `best` is where it wants to be at the end of its turn. */
export function firstSongSteps(scene, { options, best }) {
  const { standing } = scene;
  const verses = options.filter(({ song }) => song);
  if (!verses.length || !standing.length) return [];
  const { left } = songOf(scene);
  const steps = [];
  const next = nextWorth(scene);
  for (const option of verses) {
    const { song, target, action } = option;
    const there = song.verse === 'thicket' ? { ...song, friends: staysIn(scene, song, best?.place.space) } : song;
    let value = verseWorth(scene, there, target ?? action.target);
    // A thicket around nobody is a waste of a Wild Shape.
    if (song.verse === 'thicket' && song.starts && value <= 0) continue;
    // Any verse makes it grow, and the last one gives up those that could still follow.
    if (song.starts) value += LASTS * next - price(scene, { limited: true, share: 1 / Math.max(1, left) });
    else if (song.verse === 'wild') value -= 0.6 * next;
    // Nobody is carried off for that alone.
    else if (song.verse !== 'bough' || value > 0) value += growth(scene, song.sung);
    if (value > 0) steps.push({ value, option, why: song.starts ? 'to wake the wild' : 'for the song' });
  }
  return steps;
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function firstSongAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice') return undefined;
  const { feature } = asked;
  if (feature === 'A Tree Bends') {
    const x = [scene.me, ...scene.friends].find(({ id }) => id === asked.target);
    if (!x?.space) return ways[0];
    const spaces = ways.map((option) => ({ ...x.space, position: parseSquare(option.to), altitude: 0, option }));
    return saved(scene, x, spaces).space?.option ?? ways[0];
  }
  if (feature === 'Voices Join In: whose') {
    // Whoever has the least use for its Reaction.
    const able = ways.map((option) => ({ option, x: scene.friends.find(({ id }) => option.id === `use:${id}`) })).filter(({ x }) => x);
    return able.length ? able.reduce((a, b) => (worth(b.x) < worth(a.x) ? b : a)).option : ways[0];
  }
  if (feature !== 'Voices Join In' && feature !== 'The Land Sings Back') return undefined;
  const inside = new Set(songOf(scene).inside);
  // What the land repeats is free, and makes the Grove grow like any other verse. It would be a waste
  // to say no to it, and then to pay a Bonus Action for the same verse.
  const more = feature === 'The Land Sings Back' ? growth(scene, songOf(scene).sung + 1) : 0;
  const valued = ways.map((option) => {
    const [, verse, target] = /^use:(roots|bough|thicket)(?::(.*))?$/.exec(option.id) ?? [];
    const value = verse ? verseWorth(scene, { verse, foes: [...inside], friends: [] }, target) : 0;
    return { option, value: verse && (verse !== 'bough' || value > 0) ? value + more : value };
  });
  const best = valued.reduce((a, b) => (b.value > a.value ? b : a));
  return best.value > 0 ? best.option : null;
}
