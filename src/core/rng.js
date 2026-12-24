// The seeded random number generator.
//
// A generator is a plain object of four whole numbers, so it can sit inside the
// fight's state and be saved as JSON. Drawing a number changes that object.
// Only 32-bit whole-number arithmetic is used, so every computer and browser
// gives the same rolls.

const UINT32_RANGE = 0x100000000;

/**
 * Makes one generator. The same seed and stream name always give the same rolls,
 * and different stream names give unrelated rolls.
 * @param {number|string} seed a whole number, or text. 7 and "7" are the same seed.
 * @param {string} stream what the rolls are for, such as "fight"
 */
export function createRng(seed, stream) {
  if (typeof seed === 'number' ? !Number.isSafeInteger(seed) : typeof seed !== 'string' || seed === '') {
    throw new TypeError(`A seed must be a whole number or some text, but got ${JSON.stringify(seed)}.`);
  }
  if (typeof stream !== 'string' || stream === '') {
    throw new TypeError('A random stream needs a name.');
  }

  const [a, b, c, d] = hashText(JSON.stringify([stream, String(seed)]));
  const rng = { a, b, c, d };
  // The first few outputs still resemble the seed, so throw them away.
  for (let i = 0; i < 20; i++) nextUint32(rng);
  return rng;
}

/**
 * The two generators a fight needs. The tactics code only ever draws from
 * "tactics", so thinking harder never changes the dice of the real fight.
 */
export function createStreams(seed) {
  return {
    fight: createRng(seed, 'fight'),
    tactics: createRng(seed, 'tactics'),
  };
}

/** Draws a whole number from 0 to 4294967295, using the sfc32 algorithm. */
export function nextUint32(rng) {
  const result = (((rng.a + rng.b) | 0) + rng.d) | 0;
  rng.d = (rng.d + 1) >>> 0;
  rng.a = (rng.b ^ (rng.b >>> 9)) >>> 0;
  rng.b = (rng.c + (rng.c << 3)) >>> 0;
  rng.c = (((rng.c << 21) | (rng.c >>> 11)) + result) >>> 0;
  return result >>> 0;
}

/** Rolls one die: a whole number from 1 to `sides`, each equally likely. */
export function rollDie(rng, sides) {
  if (!Number.isInteger(sides) || sides < 1 || sides > UINT32_RANGE) {
    throw new RangeError(`A die needs a whole number of sides, but got ${sides}.`);
  }
  // Redraw from the uneven tail of the range, which would favour low rolls.
  const limit = UINT32_RANGE - (UINT32_RANGE % sides);
  let draw;
  do draw = nextUint32(rng);
  while (draw >= limit);
  return (draw % sides) + 1;
}

/** Turns text into four well-mixed 32-bit numbers. */
function hashText(text) {
  const words = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0xdeadbeef];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    for (let w = 0; w < 4; w++) {
      words[w] = Math.imul(words[w] ^ code, 0x01000193 + 2 * w);
      words[w] ^= words[w] >>> 15;
    }
  }
  return words.map((word) => {
    word = Math.imul(word ^ (word >>> 16), 0x85ebca6b);
    word = Math.imul(word ^ (word >>> 13), 0xc2b2ae35);
    return (word ^ (word >>> 16)) >>> 0;
  });
}
