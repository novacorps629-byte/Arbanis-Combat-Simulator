// Choices by chance that come out the same every time, for the fairer subclass tests.

import { createHash } from 'node:crypto';

export function randomFrom(seed) {
  let count = 0;
  const next = () => createHash('sha256').update(`${seed}:${count++}`).digest().readUIntBE(0, 6) / 2 ** 48;
  const pick = (list) => list[Math.floor(next() * list.length)];
  const shuffled = (list) => list.map((item) => [next(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
  return { next, pick, shuffled };
}
