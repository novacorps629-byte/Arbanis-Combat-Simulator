// The log as the players may hear it, for a dungeon master who keeps the numbers to itself: no Hit
// Points, Armor Class, DCs or dice, and nothing that an enemy does where nobody can see it.

const words = (id) => id.split('-').join(' ');
const listing = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const UNSEEN = 'someone unseen';
const STATUS = { dead: 'dies', 'knocked-out': 'is knocked out, and lives', down: 'goes down', stable: 'is no longer dying', up: 'is conscious again' };
const BODY = {
  splits: 'splits in two', head_dies: 'loses a head', heads_grow: 'grows new heads', loses_limb: 'loses a limb', suffocates: 'is suffocating',
  turns: 'turns into a monster', escapes: 'turns to mist and gets away', roots: 'takes root again',
  wound: 'has a wound that turns gray',
};

/**
 * @param {{ events: object[], hiddenBefore: string[], hiddenAfter: string[], inView?: { id: string, at: string }[] }[]} steps what happened,
 *   with the enemies that our side couldn't see before and after each step, and in `inView` those who
 *   came into view without moving
 * @param {{ id: string, name: string, side: string, max: number, hp: number }[]} creatures everyone in the
 *   fight, from its "fight" event and those who came later
 * @param {string} ours the players' side
 * @returns {string[]} one line for each thing
 */
export function tellPlayers(steps, creatures, ours) {
  const known = new Map(creatures.map((c) => [c.id, c]));
  const lines = [];
  let round = null;
  const say = (text) => lines.push(`${text[0].toUpperCase()}${text.slice(1)}.`);
  for (const { events, hiddenBefore, hiddenAfter, inView = [] } of steps) {
    const isOurs = (id) => known.get(id)?.side === ours;
    const before = new Set(hiddenBefore);
    const after = new Set(hiddenAfter);
    /** Out of sight the whole time. */
    const isHidden = (id) => before.has(id) && after.has(id);
    const name = (id) => (isHidden(id) ? UNSEEN : known.get(id)?.name ?? words(String(id)));
    const tell = {
      turn: (e) => (round !== null && e.round > round ? `Round ${e.round} begins` : null),
      order: (e) => `The order is ${listing(e.order.filter((id) => !after.has(id)).map(name))}`,
      move: (e) => {
        if (isHidden(e.who)) return null;
        if (after.has(e.who)) return `${name(e.who)} moves out of sight`;
        if (before.has(e.who)) return `${name(e.who)} comes into view at ${e.to}`;
        if (e.cause === 'Falling') return `${name(e.who)} falls`;
        return e.cause ? `${name(e.who)} is moved to ${e.to}` : `${name(e.who)} ${e.jumps ? 'jumps' : 'moves'} to ${e.to}`;
      },
      left: (e) => (isHidden(e.who) ? null : `${name(e.who)} leaves the fight`),
      joins: (e) => (after.has(e.who) ? null : `${name(e.who)} appears at ${e.at}`),
      arrives: ({ creature }) => (after.has(creature.id) ? null : `${creature.name} appears at ${creature.at}`),
      action: (e) => {
        if (isHidden(e.who)) return null;
        const at = [...new Set([e.target, ...(e.targets ?? [])])].filter((id) => id && id !== e.who && !isHidden(id)).map(name);
        return `${name(e.who)} uses ${e.does.replace(/ \([^)]*\)/g, '')}${at.length ? ` on ${listing(at)}` : ''}`;
      },
      attack: (e) => {
        if (isHidden(e.who) && isHidden(e.target)) return null;
        const how = e.decoy ? 'hits only an image' : e.critical ? 'lands a mighty hit' : e.hit ? 'hits' : 'misses';
        return `${name(e.who)} attacks ${name(e.target)} with ${e.with} and ${how}`;
      },
      hp: (e) => {
        const c = known.get(e.who);
        if (isHidden(e.who) || !c) return null;
        if (e.to > e.from) return `${name(e.who)} is healed`;
        if (e.to === e.from || e.to === 0) return null;
        if (e.change === 'paid') return `${name(e.who)} pays for it in blood`;
        const max = e.max ?? c.max;
        const types = [...new Set((e.parts ?? []).filter(({ type, taken }) => type && taken !== 0).map(({ type }) => type))];
        return `${name(e.who)} takes ${types.length ? `${listing(types)} ` : ''}damage${max && e.from > max / 2 && e.to <= max / 2 ? ' and is now badly hurt' : ''}`;
      },
      save: (e) => (isHidden(e.who) ? null : `${name(e.who)} ${e.success ? 'resists' : "doesn't resist"}${e.cause ? ` ${e.cause}` : ''}`),
      'death-save': (e) => (isOurs(e.who) ? `${name(e.who)} fights for life` : null),
      // Being Invisible from hiding would give away that it hides.
      condition: (e) => (isHidden(e.who) || (after.has(e.who) && !isOurs(e.who)) ? null : `${name(e.who)} is ${e.gained ? 'now' : 'no longer'} ${words(e.condition)}`),
      effect: (e) => (isOurs(e.who) ? `${name(e.who)} is ${e.gained ? 'now' : 'no longer'} under ${e.effect}` : null),
      status: (e) => (isHidden(e.who) ? null : `${name(e.who)} ${STATUS[e.status]}`),
      concentration: (e) => (isOurs(e.who) && !e.on ? `${name(e.who)} stops concentrating on ${e.ended}` : null),
      reaction: (e) => (e.used === null || isHidden(e.who) || !e.label || ['legendary_goes_on'].includes(e.moment) ? null : `${name(e.who)} reacts: ${e.label}`),
      door: (e) => (isHidden(e.who) ? `A door opens ${e.where}` : `${name(e.who)} opens the door ${e.where}`),
      drops: (e) => (isHidden(e.who) ? null : `${name(e.who)} drops what it holds`),
      shape: (e) => (isHidden(e.who) ? null : e.form ? `${name(e.who)} takes the form of a ${e.form}` : `${name(e.who)} has its own form again`),
      'spell-stopped': (e) => (isHidden(e.who) ? null : `${name(e.who)}'s spell fails`),
      song: (e) => (e.repeat ? `The land sings ${e.verse}` : `${isHidden(e.who) ? 'Someone' : name(e.who)} sings ${e.verse}`),
      'aims-at': (e) => (isHidden(e.who) ? null : `${name(e.who)} aims at ${name(e.target)} instead`),
      away: (e) => (e.gone ? `${name(e.who)} is gone` : `${name(e.who)} is back`),
      body: (e) => (isHidden(e.who) || !BODY[e.what] ? null : `${name(e.who)} ${BODY[e.what]}`),
      // Whoever fights a Mirage Walker isn't told which of the two is the image.
      'zone-added': (e) => (e.label !== 'Afterimage' ? `${e.label} appears` : isOurs(e.by) ? `An image of ${name(e.by)} appears` : null),
      ruling: (e) => e.why,
      end: () => 'The fight is over',
    };
    for (const event of events) {
      if (event.type === 'arrives') known.set(event.creature.id, event.creature);
      const text = Object.hasOwn(tell, event.type) ? tell[event.type](event) : null;
      if (text) say(text);
      ({ round = round } = event);
    }
    for (const { id, at } of inView) say(`${known.get(id)?.name ?? id} is in view at ${at}`);
  }
  return lines;
}
