// The formats of our own content: maps, setups and tactics profiles, as the Build Plan gives
// them. Creatures, spells and classes use the engine's formats, which check.js looks after.
//
// Each check returns a list of problems in plain words. An empty list means the data is fine.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A value as it should be shown in a message: "12", "the text "abc"", "a list". */
export function show(value) {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (typeof value === 'string') return `the text "${value}"`;
  if (Array.isArray(value)) return value.length ? `the list ${JSON.stringify(value)}` : 'an empty list';
  if (isObject(value)) return 'a group of settings';
  return String(value);
}

const orList = (words) => {
  const quoted = words.map((word) => `"${word}"`);
  return quoted.length < 2 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} or ${quoted.at(-1)}`;
};

// --- the parts a format is made of ----------------------------------------------------------
// A rule is a function (value, name, problems) that adds a line to problems for each mistake.

const simple = (isRight, wanted) => (value, name, problems) => {
  if (!isRight(value)) problems.push(`${name} should be ${wanted}, but it is ${show(value)}.`);
};

const text = simple((v) => typeof v === 'string' && v.trim() !== '', 'some text');
const yesNo = simple((v) => typeof v === 'boolean', 'true or false');
const oneOf = (...words) => simple((v) => words.includes(v), orList(words));

export const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const id = simple(
  (v) => typeof v === 'string' && ID.test(v),
  'lower-case words joined by hyphens, such as "old-barn"',
);

const itemName = simple(
  (v) => typeof v === 'string' && v.split(':').length < 4 && v.split(':').every((part) => ID.test(part)),
  'an item, such as "flame-tongue", or "ring-of-resistance:fire" for one of its kinds',
);

function number({ min = -Infinity, max = Infinity, whole = false } = {}) {
  const kind = whole ? 'a whole number' : 'a number';
  let wanted = kind;
  if (min > -Infinity && max < Infinity) wanted += ` from ${min} to ${max}`;
  else if (min > -Infinity) wanted += ` of ${min} or more`;
  return simple(
    (v) => Number.isFinite(v) && v >= min && v <= max && (!whole || Number.isInteger(v)),
    wanted,
  );
}

const listOf = (rule, { min = 0 } = {}) => (value, name, problems) => {
  if (!Array.isArray(value)) {
    problems.push(`${name} should be a list, but it is ${show(value)}.`);
    return;
  }
  if (value.length < min) problems.push(`${name} should have at least ${min} in it.`);
  value.forEach((item, i) => rule(item, `${name}, number ${i + 1},`, problems));
};

const pair = (rule) => (value, name, problems) => {
  if (!Array.isArray(value) || value.length !== 2) {
    problems.push(`${name} should be two numbers, such as [4, 2], but it is ${show(value)}.`);
    return;
  }
  rule(value[0], `The first number of ${name}`, problems);
  rule(value[1], `The second number of ${name}`, problems);
};

/** A group of named settings. Names it doesn't know are mistakes, usually in the spelling. */
const group = (required, optional = {}) => (value, name, problems) => {
  if (!isObject(value)) {
    problems.push(`${name} should be a group of settings in { }, but it is ${show(value)}.`);
    return;
  }
  const label = (key) => (name ? `"${key}" of ${name}` : `"${key}"`).replace(/,$/, '');
  for (const key in required) {
    if (value[key] === undefined) problems.push(`${label(key)} is missing.`);
    else required[key](value[key], label(key), problems);
  }
  for (const key in optional) {
    if (value[key] !== undefined) optional[key](value[key], label(key), problems);
  }
  for (const key of Object.keys(value)) {
    if (Object.hasOwn(required, key) || Object.hasOwn(optional, key)) continue;
    const known = [...Object.keys(required), ...Object.keys(optional)];
    problems.push(`${label(key)} isn't a setting used here. The settings are ${known.join(', ')}.`);
  }
};

/** Named entries that all follow one rule, such as { "H1": 5, "H2": 5 }. */
const table = (keyRule, valueRule) => (value, name, problems) => {
  if (!isObject(value)) {
    problems.push(`${name} should be a group of settings in { }, but it is ${show(value)}.`);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    keyRule(key, `A name in ${name}`, problems);
    valueRule(item, `${key} in ${name}`, problems);
  }
};

// --- squares --------------------------------------------------------------------------------

/** "C7" as { x: 2, y: 6 }. Columns go on after Z with AA, AB. Anything else gives null. */
export function squareAt(name) {
  const match = /^([A-Z]{1,2})([1-9]\d{0,2})$/.exec(name);
  if (!match) return null;
  const x = [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  return { x, y: Number(match[2]) - 1 };
}

const square = simple(
  (v) => typeof v === 'string' && squareAt(v) !== null,
  'a square, such as "C7"',
);
const squaresOrAll = (value, name, problems) => {
  if (value !== 'all') listOf(square)(value, name, problems);
};
const inside = ({ x, y }, [width, height]) => x >= 0 && y >= 0 && x < width && y < height;

// --- maps -----------------------------------------------------------------------------------

const anyNumber = number();
const point = pair(anyNumber);
const about = { source: text, rulesVersion: text };
const line = { from: point, to: point };
const feet = number({ min: 0, max: 5000 });

const PICTURE = /^[^\\/:]+\.(png|jpe?g|webp)$/i;
const MAX_SQUARES = 500;

const mapFormat = group(
  {
    id,
    name: text,
    size: pair(number({ min: 1, max: MAX_SQUARES, whole: true })),
    light: oneOf('bright', 'dim', 'dark'),
  },
  {
    ...about,
    type: oneOf('map'),
    squares: group({}, {
      wall: listOf(square),
      difficult: listOf(square),
      // Water between shin- and waist-deep: Difficult Terrain (page 181).
      shallow: listOf(square),
      // Deep enough to swim in (page 189).
      water: listOf(square),
      // The part of the water that flows, such as a river: a vampire can't bear it (page 334).
      running: listOf(square),
      // Difficult Terrain (page 181), except for those with Ice Walk.
      ice: listOf(square),
      // Lit by the sun, when only part of the map is. It counts as Bright Light.
      sunlight: listOf(square),
      // Solid rock, which most burrowers can't dig through (page 178). A wall can be marked too:
      // then it's natural rock, and those who burrow through rock can pass under it.
      rock: listOf(square),
      raised: table(square, number({ min: 1, max: 1000 })),
      obscured: table(square, oneOf('light', 'heavy')),
      cover: table(square, oneOf('half', 'three-quarters', 'total')),
      // Living trees, and ground where plants grow: "all" for the whole map. They change nothing by
      // themselves. Tree Stride, Plant Growth and Speak with Plants look for them.
      trees: listOf(square),
      plants: squaresOrAll,
    }),
    // "tall" marks what nobody can fly over, such as a tree or a window (D35).
    walls: listOf(group({ ...line, blocks: listOf(oneOf('move', 'sight'), { min: 1 }) }, { tall: yesNo })),
    // During a fight a closed door can be opened, and a locked one can't.
    doors: listOf(group({ ...line, state: oneOf('open', 'closed', 'locked') })),
    lights: listOf(group({ at: point, bright: feet, dim: feet })),
    // The whole map is in sunlight.
    sunlight: yesNo,
    // What the ground of the whole map is made of. Left out, it's earth.
    floor: oneOf('earth', 'rock'),
    picture: group({
      file: simple(
        (v) => typeof v === 'string' && PICTURE.test(v),
        'the name of a .png, .jpg or .webp file in the same folder',
      ),
      pixelsPerSquare: number({ min: 1 }),
      offset: point,
    }),
  },
);

export function checkMap(map) {
  const problems = [];
  mapFormat(map, isObject(map) ? '' : 'The map', problems);
  // The checks below compare settings with each other, so each one must be readable first.
  if (problems.length) return problems;

  const [width, height] = map.size;
  const squares = map.squares ?? {};
  for (const kind in squares) {
    if (squares[kind] === 'all') continue;
    const names = Array.isArray(squares[kind]) ? squares[kind] : Object.keys(squares[kind]);
    names.forEach((name, i) => {
      if (!inside(squareAt(name), map.size)) {
        problems.push(`${name} in "${kind}" is off the map, which is ${width} by ${height} squares.`);
      }
      if (names.indexOf(name) !== i) problems.push(`${name} is listed twice in "${kind}".`);
      if (kind === 'running' && !squares.water?.includes(name)) {
        problems.push(`${name} is in "running" but not in "water". List it in both.`);
      }
      if (kind === 'shallow' && squares.water?.includes(name)) {
        problems.push(`${name} is in "shallow" and in "water", which is deep. Keep one of them.`);
      }
      // A tree or solid rock can fill its square, so that it is a wall too.
      if (!['wall', 'trees', 'plants', 'rock'].includes(kind) && squares.wall?.includes(name)) {
        problems.push(`${name} is both a wall and in "${kind}". Nobody can be inside a wall.`);
      }
    });
  }

  const onMap = ([x, y]) => x >= 0 && y >= 0 && x <= width && y <= height;
  for (const kind of ['walls', 'doors']) {
    (map[kind] ?? []).forEach(({ from, to }, i) => {
      const name = `"${kind}", number ${i + 1},`;
      if (!onMap(from) || !onMap(to)) {
        problems.push(`${name} goes off the map, which is ${width} by ${height} squares.`);
      }
      if (from[0] === to[0] && from[1] === to[1]) problems.push(`${name} starts and ends at the same point.`);
    });
  }
  (map.lights ?? []).forEach(({ at, bright, dim }, i) => {
    const name = `"lights", number ${i + 1},`;
    if (!onMap(at)) problems.push(`${name} is off the map, which is ${width} by ${height} squares.`);
    if (dim < bright) {
      problems.push(
        `${name} has "dim" ${dim}, less than "bright" ${bright}. "dim" is the whole distance from the light.`,
      );
    }
  });
  return problems;
}

// --- setups ---------------------------------------------------------------------------------

/** A character made for this setup alone (heroes.js): what was asked for, and what came out. */
const madeCharacter = group(
  { class: id, level: number({ min: 1, max: 20, whole: true }), build: simple(isObject, 'a character build') },
  { species: id, background: id, subclass: id, wants: listOf(id), prefers: listOf(id), gear: table(itemName, number({ min: 0, max: 1000, whole: true })) },
);

const planted = group({ to: id, spell: id }, { level: number({ min: 1, max: 3, whole: true }) });

const setupFormat = group(
  {
    id,
    map: id,
    sides: listOf(
      group(
        {
          name: text,
          members: listOf(
            group(
              { use: id, at: square },
              {
                profile: id,
                carry: table(itemName, number({ min: 1, max: 1000, whole: true })),
                // Whether it is in its lair, where some creatures have more uses (SRD page 255).
                lair: yesNo,
                // Where a familiar starts, and its own tactics. One from the Find Familiar spell also
                // has a form, such as "owl", and is a Celestial, Fey (unless said) or Fiend. A witch's
                // has a form too, such as "cat". `called` is its own name.
                familiar: group({}, { at: square, profile: id, form: id, called: text, type: oneOf('celestial', 'fey', 'fiend') }),
                // For a Bard of the College of the Cant: the verses it plants and who carries them (without
                // this the computer picks, and [] is none), the spells it has lifted, and an Earworm.
                verses: listOf(planted),
                lifted: listOf(id),
                earworm: planted,
              },
            ),
            { min: 1 },
          ),
        },
        { profile: id },
      ),
      { min: 2 },
    ),
  },
  {
    ...about,
    name: text,
    type: oneOf('setup'),
    sayAs: listOf(text),
    limits: group({}, { maxRounds: number({ min: 1, max: 1000, whole: true }) }),
    options: group({}, { attackDowned: yesNo }),
    // For a fight that was made from a request (quick.js): the words, and its own characters.
    request: text,
    characters: table(id, madeCharacter),
  },
);

/** Whether a creature has more uses of its Legendary Actions or Legendary Resistance in its lair. */
export const gainsInLair = (monster) => Boolean(monster?.legendary_uses?.in_lair || monster?.legendary_resistance?.in_lair);

/** The squares on a side of a creature's space (SRD 5.2.1 p. 14, "Creature Size and Space"). */
const spaceOf = (size = '') => ({ large: 2, huge: 3, gargantuan: 4 })[size.toLowerCase()] ?? 1;

/**
 * Checks a setup. `known` holds what it may name: `maps` and `profiles` by id, `sizes` (each
 * creature's and character's size, by id) and `items` (a set of ids), `readItem`, which says
 * what is wrong with an item's kind, the `magic` ones and the `creatures` with a stat block. `readBuild`, when given,
 * throws for a character build that can't be read.
 */
export function checkSetup(setup, known) {
  const problems = [];
  setupFormat(setup, isObject(setup) ? '' : 'The setup', problems);
  if (problems.length) return problems;

  const sizes = new Map(known.sizes);
  for (const [name, { build }] of Object.entries(setup.characters ?? {})) {
    if (sizes.has(name)) problems.push(`Its character "${name}" has the same id as another character or creature.`);
    sizes.set(name, 'Medium');
    try {
      known.readBuild?.(build);
    } catch (error) {
      problems.push(`Its character "${name}" can't be read by the engine: ${error.message}`);
    }
  }

  const map = known.maps.get(setup.map);
  if (!map) problems.push(`There is no map called "${setup.map}".`);
  const profile = (name, whose) => {
    if (name !== undefined && !known.profiles.has(name)) {
      problems.push(`There is no tactics profile called "${name}", named for ${whose}.`);
    }
  };

  const taken = new Map();
  const sideNames = new Set();
  for (const side of setup.sides) {
    if (sideNames.has(side.name)) problems.push(`Two sides are called "${side.name}".`);
    sideNames.add(side.name);
    profile(side.profile, `the side "${side.name}"`);
    for (const member of side.members) {
      const who = `${member.use} at ${member.at}`;
      profile(member.profile, who);
      profile(member.familiar?.profile, `the familiar of ${who}`);
      if (member.lair && known.creatures && !gainsInLair(known.creatures[member.use])) problems.push(`${who} gets nothing more in a lair, so leave out "lair".`);
      if (!sizes.has(member.use)) {
        problems.push(`There is no creature or character called "${member.use}".`);
      }
      for (const item of Object.keys(member.carry ?? {})) {
        const [name] = item.split(':');
        const { problem } = known.items.has(name) && known.magic?.[name] ? known.readItem(item) : {};
        if (!known.items.has(name) || (item !== name && !known.magic?.[name])) problems.push(`There is no item called "${item}", carried by ${who}.`);
        else if (problem) problems.push(`${problem} It is carried by ${who}.`);
        else if (known.creatures?.[member.use] && !known.magic[name]) problems.push(`${who} can't carry "${item}". A creature has what its stat block says, and only magic items can be given to it besides.`);
      }
      const corner = squareAt(member.at);
      const space = spaceOf(sizes.get(member.use));
      for (let x = corner.x; x < corner.x + space; x++) {
        for (let y = corner.y; y < corner.y + space; y++) {
          const spot = `${x},${y}`;
          if (taken.has(spot)) problems.push(`${who} is in the same place as ${taken.get(spot)}.`);
          else taken.set(spot, who);
          if (!map) continue;
          if (!inside({ x, y }, map.size)) {
            problems.push(`${who} is off the map, which is ${map.size[0]} by ${map.size[1]} squares.`);
          }
          const isHere = (name) => squareAt(name).x === x && squareAt(name).y === y;
          if (map.squares?.wall?.some(isHere)) problems.push(`${who} is inside a wall.`);
        }
      }
    }
  }
  return [...new Set(problems)];
}

// --- days -----------------------------------------------------------------------------------

const dayFormat = group(
  {
    id,
    type: oneOf('day'),
    parts: listOf(
      (value, name, problems) => {
        if (isObject(value) && value.rest !== undefined) return group({ rest: oneOf('short') })(value, name, problems);
        return group({ fight: id }, { without: listOf(square) })(value, name, problems);
      },
      { min: 1 },
    ),
  },
  {
    ...about,
    name: text,
    sayAs: listOf(text),
    // Who casts Cure Wounds between the fights, first to last.
    healers: listOf(id),
  },
);

/** Checks a day: fights with rests between them. `known` holds `setups` and `characters` by id. */
export function checkDay(day, known) {
  const problems = [];
  dayFormat(day, isObject(day) ? '' : 'The day', problems);
  if (problems.length) return problems;
  day.parts.forEach(({ fight, without = [] }, i) => {
    if (fight === undefined) {
      if (i === 0 || i === day.parts.length - 1 || day.parts[i - 1].rest) problems.push(`Part ${i + 1} is a rest. A rest goes between two fights.`);
      return;
    }
    const setup = known.setups.get(fight);
    if (!setup) {
      problems.push(`There is no saved fight called "${fight}".`);
      return;
    }
    for (const at of without) {
      if (!setup.sides.some(({ members }) => members.some((x) => x.at === at))) problems.push(`Nobody stands at ${at} in "${fight}", so nobody can be left out there.`);
    }
  });
  for (const who of day.healers ?? []) {
    if (!known.characters.has(who)) problems.push(`There is no character called "${who}", named as a healer.`);
  }
  return problems;
}

// --- tactics profiles -----------------------------------------------------------------------

const dial = number({ min: 0, max: 1 });
const priority = number({ min: 0, max: 5 });

// What "target", "if" and "do" may say is settled in P09, with the tactics that read them.
// Until then only their spelling is checked.
const profileFormat = group(
  { id },
  {
    ...about,
    name: text,
    type: oneOf('profile'),
    sayAs: listOf(text),
    priorities: group({}, {
      control: priority,
      protect: priority,
      heal: priority,
      survive: priority,
      kill: priority,
    }),
    focusFire: dial,
    target: listOf(id),
    aggression: dial,
    preferredRange: pair(feet),
    retreat: group({}, { whenHpBelow: dial, whenLeaderFalls: yesNo }),
    spending: dial,
    teamwork: dial,
    cunning: dial,
    // Whether it attacks someone who is already down (D15).
    ruthless: yesNo,
    rules: listOf(group({ if: id, do: id, strength: oneOf('always', 'prefer'), on: yesNo })),
  },
);

/**
 * Checks a tactics profile. `known`, when given, says which words the tactics understand: each of
 * `isTarget`, `isCondition` and `isDeed` answers for one word.
 */
export function checkProfile(profile, known = null) {
  const problems = [];
  profileFormat(profile, isObject(profile) ? '' : 'The profile', problems);
  if (problems.length) return problems;
  const [near, far] = profile.preferredRange ?? [0, 0];
  if (near > far) problems.push(`"preferredRange" should have the shorter distance first, but it is [${near}, ${far}].`);
  if (known) {
    const unknown = (word, isKnown, name) => {
      if (!isKnown(word)) problems.push(`${name} is "${word}", which the tactics don't know. Look for a spelling mistake.`);
    };
    (profile.target ?? []).forEach((word, i) => unknown(word, known.isTarget, `"target", number ${i + 1},`));
    (profile.rules ?? []).forEach((rule, i) => {
      unknown(rule.if, known.isCondition, `"if" of rule ${i + 1}`);
      unknown(rule.do, known.isDeed, `"do" of rule ${i + 1}`);
    });
  }
  return problems;
}
