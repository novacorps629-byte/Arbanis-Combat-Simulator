// Finding a saved fight, day, profile or result by what someone calls it, spoken or typed.

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** "The Crowd!", "the-crowd" and "crowd" all become "crowd", and "Fight 1" becomes "fight one". */
export const plainly = (text) =>
  String(text)
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^the /, '')
    .split(' ')
    .map((word) => NUMBERS[word] ?? word)
    .join(' ');

/** An id from words: "Hunter's Mark" becomes "hunters-mark". */
export const slug = (text) => String(text).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** "a, b and c" */
export const listing = (items, last = 'and') => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`);

/**
 * The one entry someone means. Its id wins, then its name, then the words in its "sayAs".
 * @param {Map<string, object>} entries by id
 * @param {string} said
 * @param {string} kind what to call it in a message, such as "saved fight"
 */
export function findNamed(entries, said, kind) {
  if (entries.has(said)) return entries.get(said);
  const wanted = plainly(said);
  const names = ({ id, name, sayAs = [] }) => [id, name ?? id, ...sayAs].map(plainly);
  const found = [...entries.values()].filter((entry) => names(entry).includes(wanted));
  if (found.length === 1) return found[0];
  if (found.length > 1) throw new Error(`"${said}" could be ${listing(found.map(({ id }) => id), 'or')}. Say which.`);
  const words = new Set(wanted.split(' '));
  const close = [...entries.values()].filter((entry) => names(entry).some((name) => name.split(' ').some((word) => word.length > 3 && words.has(word))));
  const hint = close.length ? ` Did you mean ${listing(close.map(({ id }) => id), 'or')}?` : ` There are ${listing([...entries.keys()])}.`;
  throw new Error(`There is no ${kind} called "${said}".${hint}`);
}

/**
 * The classes of a character, in the order it took them: "Fighter (Battle Master)" for one of them,
 * and "Fighter 3 (Battle Master) / Rogue 2" for more.
 */
export function classesOf(build, { classes, subclasses }) {
  const levels = new Map();
  for (const id of [build.class_id, ...(build.levels ?? []).map((level) => level.class_id)]) if (id) levels.set(id, (levels.get(id) ?? 0) + 1);
  const chosen = new Set(Object.values(build.choices ?? {}).flat());
  return [...levels].map(([id, level]) => {
    const own = Object.values(subclasses).find((x) => x.class === id && chosen.has(x.id));
    return `${classes[id]?.name ?? id}${levels.size > 1 ? ` ${level}` : ''}${own ? ` (${own.name})` : ''}`;
  }).join(' / ');
}
