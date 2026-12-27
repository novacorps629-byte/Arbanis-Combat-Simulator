// Reads what a hit or a failed save does besides its damage, from a pasted stat block's own words
// (src/rules/stat-block.js): conditions and how they end, pushes, pulls and grapples.
//
// A condition whose end isn't understood would last for the whole fight, so it is never kept.
// Whatever isn't understood comes back word for word in `left`, for the creature's list of
// unfinished abilities. The words of the data are explained at MonsterEffectSchema in the engine.

const ABILITY = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const ABILITY_NAMES = Object.keys(ABILITY).join('|');
const CONDITION = 'blinded|charmed|deafened|frightened|grappled|incapacitated|invisible|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious';
const KINDS = 'aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead';
const SIZE = 'tiny|small|medium|large|huge';
const COUNTS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const LENGTHS = { '1 minute': 'minute', '10 minutes': 'ten_minutes', '1 hour': 'hour', '24 hours': 'day' };

const TARGET = '(?:the target|it|the creature|that creature|a target|the poisoned target)';
const HAS = `(?:${TARGET} )?(?:also )?has the `;
/** "Grappled", "Prone and Restrained" */
const LIST = `(${CONDITION})(?:(?:,? and|,) (${CONDITION}))? conditions?`;
/** The monster: "the assassin's", "the giant spider's" */
const MINE = "the [a-z][a-z '-]*?'s?";
/** A clause ends here: nothing else belongs to it. */
const END = '(?=\\s*(?:[.,;]|$| and\\b))';
const REPEATS = "repeats? the (?:save|saving throw) at the end of each of (?:its|their) turns(?:, ending the effect on (?:itself|themselves) on a success)?";

const at = (source) => new RegExp(`^${source}`, 'i');
const RULES = {
  gap: /^(?:\s|[.,;]|and\b(?=\s))+/i,
  // Words that say nothing by themselves.
  empty: at('(?:if the target is a creature, )?(?:it|the target) (?:is subjected to the following effect|must make the following saving throw)' + END),
  notTypes: at('if the target is (?:a non-([a-z]+) creature|a creature that isn\'t an? ([a-z]+)(?: or ([a-z]+))?), (?:it|the target) (?:is subjected to the following effect|(?=must|has|is))'),
  isCreature: at('if the target is a creature, (?=(?:it|the target) (?:must|has|is))'),
  save: at(`(${ABILITY_NAMES}) saving throw: dc (\\d+)\\b(?!,)`),
  oldSave: at(`(?:(?:the target|it|the creature|that creature) )?must (?:succeed on|make) a dc (\\d+) (${ABILITY_NAMES}) saving throw or (?=has the |is pushed)`),
  failure: at('(?:first )?fail(?:ure|ed save): ?'),
  second: at('(?:second fail(?:ure|ed save)): ?'),
  success: at('success: ?'),
  half: at(`half damage(?: only)?${END}`),
  immune: at(`(?:success: )?(?:the target|the creature) is immune to (?:this|the) [a-z][a-z '-]*? for (?:the next )?24 hours${END}`),
  size: at(`if the target is an? (${SIZE}) or smaller creature(?: and the [a-z' -]+? moved (\\d+)\\+ feet straight toward it immediately before the hit)?, `),
  extra: at('the target takes an extra \\d+ \\(\\d+d\\d+\\) \\w+ damage'),
  conditions: at(HAS + LIST),
  escape: at(' ?\\(escape dc (\\d+)\\)'),
  holds: at(` from (?:(both|all [a-z]+)(?: of the [a-z' -]+?)? [a-z]+(?: [a-z]+)?|one of (${Object.keys(COUNTS).join('|')}) [a-z]+)`),
  untilTurn: at(` until the (start|end) of (?:(its|their)|(${MINE})) next turn`),
  lasts: at(` for (${Object.keys(LENGTHS).join('|')})(?! or\\b)`),
  asks: at('(?:, at which point it repeats the save|, when it repeats the save)' + END),
  repeats: at(`(?:(?:the target|it|a creature|the creature|a target|a frightened target|a frightened creature) )?(?:can )?${REPEATS}${END}`),
  repeatsNext: at(`(?:(?:the target|it) )?repeats the save at the end of its next turn if it is still [a-z]+, ending the effect on itself on a success${END}`),
  minute: at(`after 1 minute, it succeeds automatically${END}`),
  grapple: at(`(?:it|the target) has the (${CONDITION}) condition until (?:the|this) grapple ends${END}`),
  oldGrapple: at(`until (?:the|this) grapple ends, (?:the target|the creature) has the (${CONDITION}) condition${END}`),
  also: at(`while (${CONDITION}), the (?:target|creature)(?: also)? has the (${CONDITION}) condition${END}`),
  wakes: at(`this effect ends for (?:the target|the creature|a creature) if (?:it|the target|the creature) takes damage or (?:a creature within 5 feet of it takes|someone uses|another creature uses) an action to (?:shake or slap )?wake (?:it|the target)${END}`),
  push: at(`(?:(?:the target|it) )?is pushed (?:up to )?(\\d+) feet (?:straight )?away(?: from the [a-z' -]+?)?${END}`),
  pushes: at(`the [a-z' -]+? pushes the target up to (\\d+) feet straight away from itself${END}`),
  pull: at(`(?:the [a-z' -]+? pulls the target up to (\\d+) feet straight toward (?:it|her|him)self|(?:(?:the target|it) )?is pulled (?:up to )?(\\d+) feet (?:straight )?toward (?:it|the [a-z' -]+?))${END}`),
};

/** Text with plain dashes and apostrophes, on one line, without its marks for bold and italics. */
export const plainWords = (text) => String(text ?? '')
  .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[*_]/g, '').replace(/\s+/g, ' ').trim();

/** Puts the 2014 rules' wording for conditions into the 2024 rules' wording. */
export function newWording(text) {
  const lists = `(${CONDITION})(?: and (${CONDITION}))?(?![a-z])`;
  return plainWords(text)
    .replace(new RegExp(`\\b(?:be |is |are )?(?:knocked|falls?|lands?) prone\\b`, 'gi'), 'has the Prone condition')
    .replace(new RegExp(`\\b(?:be|is|becomes?|falls?) (?!the\\b)${lists}(?! by\\b)`, 'gi'), (_, one, two) => `has the ${one}${two ? ` and ${two}` : ''} condition`)
    .replace(/\bbe (?=pushed\b|pulled\b)/gi, 'is ')
    .replace(new RegExp(`\\bcondition,? instead(?: of the (?:${CONDITION}) condition)?(?:,(?= for\\b))?`, 'gi'), 'condition')
    .replace(/\bA (?:frightened |poisoned |paralyzed |restrained |stunned )?(?:creature|target) can repeat\b/gi, 'The target can repeat')
    .replace(/\bif a creature's saving throw is successful or the effect ends for it, the creature is immune\b/gi, 'the creature is immune');
}

/**
 * @param {string} words what is left of an attack's or a failed save's text after its damage
 * @param {{ onHit?: boolean }} [how] whether it follows a hit, so that it can have a save of its own
 * @returns {{ effects: object[], left: string }}
 */
export function readEffects(words, { onHit = false } = {}) {
  let rest = newWording(words);
  const effects = [];
  const left = [];
  let current = null; // the effect that "While Grappled" and "It repeats the save" speak of
  let guard = {}; // "If the target is a Large or smaller creature", up to the end of the sentence
  let spares = null; // the kinds of creature that none of it works on
  let save = null;
  let second = null;
  let found;
  const take = (rule) => {
    found = RULES[rule].exec(rest);
    if (found) rest = rest.slice(found[0].length);
    return found;
  };
  const make = (more) => {
    const effect = { ...guard, ...(spares ? { not_types: spares } : {}), ...(save ? { save } : {}), ...more };
    effects.push(effect);
    return effect;
  };
  /** An effect that a push or pull can join: one that asks for the same things. */
  const joins = () => current && effects.at(-1) === current && !current.second && current.max_size === guard.max_size && current.charge === guard.charge;
  const skip = () => {
    // Up to the end of the sentence. "ft." and the like don't end one.
    const [sentence] = /^.*?[.](?=\s+[A-Z]|$)|^.*$/.exec(rest);
    left.push(sentence.trim());
    rest = rest.slice(sentence.length);
    guard = {};
    // What comes after "Failure by 5 or More", or after a condition that wasn't kept, isn't about the one before.
    if (/\bfail|\bconditions?\b/i.test(sentence)) current = null;
  };

  const readConditions = () => {
    const before = rest;
    const [said, one, two] = found;
    const given = [one, two].filter(Boolean).map((x) => x.toLowerCase());
    // "the Blinded and Deafened conditions": neither depends on the other.
    const effect = { conditions: given, ...(given.length > 1 ? { apart: true } : {}) };
    let tail = null;
    for (let more = true; more;) {
      more = false;
      if (take('escape')) more = effect.escape_dc = Number(found[1]);
      else if (effect.escape_dc && take('holds')) {
        more = true;
        effect.holds = found[1] ? 1 : COUNTS[found[2].toLowerCase()];
      } else if (!effect.until && take('untilTurn')) {
        more = true;
        effect.until = `${found[1].toLowerCase()}_of_${found[2] ? 'its' : 'mine'}`;
      } else if (!effect.until && take('lasts')) {
        more = true;
        effect.until = LENGTHS[found[1].toLowerCase()];
      } else if (effect.until === 'end_of_its' && take('asks')) tail = 'second';
    }
    if (!new RegExp(`^${END}`).test(rest)) {
      // "until it finishes a Long Rest": nothing here knows when that is.
      rest = said + before;
      current = null;
      return skip();
    }
    if (second) {
      Object.assign(second, { conditions: given, ...(effect.until ? { until: effect.until } : {}) });
      current = second;
      second = null;
      return undefined;
    }
    if (tail) delete effect.until;
    // "is pushed up to 60 feet straight away and has the Prone condition": one effect.
    if (given.every((x) => x === 'prone') && current && !current.conditions && joins()) current.conditions = given;
    else current = make(effect);
    if (tail) current.asked = true;
    return undefined;
  };

  while (true) {
    const [gap = ''] = RULES.gap.exec(rest) ?? [];
    rest = rest.slice(gap.length);
    if (/[.;]/.test(gap)) guard = {};
    if (!rest) break;
    if (take('immune')) {
      if (effects.length) effects[0].immune = true;
      else left.push(found[0]);
    } else if (take('notTypes')) spares = found.slice(1).filter(Boolean).map((x) => x.toLowerCase());
    else if (take('empty') || take('failure') || take('half') || take('extra') || take('isCreature')) continue;
    else if (take('success')) {
      // More than "Half damage" on a success is nothing that a failure brings.
      if (!take('half') || /^(?:,| and\b)/.test(rest)) skip();
    } else if (onHit && take('save')) save = { ability: ABILITY[found[1].toLowerCase()], dc: Number(found[2]) };
    else if (onHit && take('oldSave')) save = { ability: ABILITY[found[2].toLowerCase()], dc: Number(found[1]) };
    else if (take('second')) {
      if (current && !current.second) {
        second = current.second = {};
      } else skip();
    } else if (take('size')) guard = { max_size: found[1].toLowerCase(), ...(found[2] ? { charge: Number(found[2]) } : {}) };
    else if (current?.escape_dc && (take('grapple') || take('oldGrapple'))) current.conditions.push(found[1].toLowerCase());
    else if (take('conditions')) readConditions();
    else if (current && take('repeatsNext')) current.asked = true;
    else if (current && take('repeats')) current.repeats = 'turn';
    else if (current?.repeats && take('minute')) current.until = 'minute';
    else if (current?.conditions?.includes(RULES.also.exec(rest)?.[1].toLowerCase()) && take('also')) current.conditions.push(found[2].toLowerCase());
    else if (current && take('wakes')) Object.assign(current, { ends_on: ['damage'], wakes: true });
    else if (take('push') || take('pushes') || take('pull')) {
      const [said, ...numbers] = found;
      const feet = numbers.find(Boolean);
      if (!joins()) current = make({});
      current[/pull/i.test(said) ? 'pull' : 'push'] = Number(feet);
    } else skip();
  }

  const kept = [];
  for (const { asked, ...effect } of effects) {
    const { conditions = [], second: then } = effect;
    if (then?.repeats) then.repeats = true;
    const ends = effect.until || effect.escape_dc || (effect.repeats && (!onHit || effect.save)) || effect.ends_on || (then?.conditions && asked);
    const lasting = conditions.filter((x) => x !== 'prone');
    if (then && !then.conditions) delete effect.second;
    if ((lasting.length && !ends) || (asked && !then?.conditions) || (conditions.includes('grappled') && !effect.escape_dc)) {
      left.push(`${conditions.map((x) => x[0].toUpperCase() + x.slice(1)).join(' and ')} condition, without an end that could be read`);
      if (effect.push || effect.pull) kept.push(only(effect, ['max_size', 'charge', 'not_types', 'save', 'push', 'pull']));
      else if (conditions.includes('prone')) kept.push({ ...only(effect, ['max_size', 'charge', 'not_types', 'save']), conditions: ['prone'] });
      continue;
    }
    kept.push(effect);
  }
  return { effects: kept, left: left.filter(Boolean).join(' ') };
}

const only = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => keys.includes(key)));

/**
 * Whom a saving throw is for, from the words before "Failure:" or before "must": "one Large or
 * smaller creature the behir can see within 5 feet".
 * @returns {{ targets?: object, within: number | null, each: boolean, left: string }} `within`: feet
 *   from the monster itself, and `each`: everyone there, not one of them
 */
export function readTargets(words) {
  const targets = {};
  let within = null;
  let rest = ` ${plainWords(words)} `;
  const cut = (pattern, then = () => {}) => {
    rest = rest.replace(new RegExp(pattern, 'i'), (...found) => {
      then(...found);
      return ' ';
    }).replace(/ +/g, ' ');
  };
  const each = /\b(?:each|every|any|all)\b/i.test(rest);
  // How many it has room for, and what is said about the monster's own reflection.
  cut(`\\((?:it|the [a-z' -]+?) can have (?:only|up to) (${Object.keys(COUNTS).join('|')}) creatures? swallowed at a time\\)`, (_, count) => { targets.holds = COUNTS[count.toLowerCase()]; });
  cut(` (${SIZE}) or smaller`, (_, size) => { targets.max_size = size.toLowerCase(); });
  cut(' \\d+-foot(?:-radius| radius|-long)?,?(?: \\d+-foot[- ](?:wide|high))? (?:cone|cube|cylinder|emanation|line|sphere)');
  cut(" in a \\d+-foot[- ]radius (?:of|around) (?:it|itself|the [a-z' -]+?)(?=[,. ]*$)");
  cut(' centered on itself');
  cut(" (?:centered on|originating from|at) (?:that point|a point (?:(?:it|that the [a-z' -]+?|the [a-z' -]+?) can see )?within \\d+ feet(?: of (?:it|itself|the [a-z' -]+?))?(?=[,. ]*$))");
  cut(" originating from (?:it|itself|the [a-z' -]+?)(?= that\\b| and\\b| at\\b|[,. ]*$)");
  cut(" of (?:its|the [a-z' -]+?) choice\\b", () => { if (each) targets.enemies = true; });
  cut(" (?:that is )?within (\\d+) feet(?: of (?:it|itself|the [a-z' -]+?)(?= and\\b| that\\b|[,. ]*$))?", (_, feet) => { within = Number(feet); });
  cut(" (?:that )?(?:it|the [a-z' -]+?) can see(?= )", () => { targets.seen = true; });
  cut(" that can see (?:it|the [a-z' -]+?)(?= and\\b|[,. ]*$)", () => { targets.sees = true; });
  cut(" (?:and |that )?can hear (?:it|her|him|the [a-z' -]+?)(?=[,. ]*$)", () => { targets.hears = true; });
  cut(" (?:and |that is )?aware of (?:it|its presence|the [a-z' -]+?)(?=[,. ]*$)");
  cut(" that (?:isn't|aren't) attuned(?=[,. ]*$)", () => { targets.lacks = 'attuned'; });
  cut(' that isn\'t currently affected by this [a-z]+', () => { targets.unaffected = true; });
  cut(` (?:and |that )?isn't an? (${KINDS})(?: or (${KINDS}))?(?=(?: in an?)?[,. ]*$)`, (_, one, two) => { targets.not_types = [one, two].filter(Boolean).map((x) => x.toLowerCase()); });
  cut(` that has the (${CONDITION}) condition`, (_, one) => { targets.conditions = [one.toLowerCase()]; });
  cut(` (?:that is )?(${CONDITION})(?: or (${CONDITION}))? by the [a-z' -]+?(?=[,. ]*$)`, (_, one, two) => {
    Object.assign(targets, { conditions: [one, two].filter(Boolean).map((x) => x.toLowerCase()), mine: true, ...(each ? { each: true } : {}) });
  });
  cut(` (?:one|a) (${CONDITION}) creature\\b`, (_, one) => { targets.conditions = [one.toLowerCase()]; });
  cut(" in the [a-z' -]+?'s? space(?=[,. ]*$)");
  cut(' (?:each|any|every) enemy\\b', () => { targets.enemies = true; });
  cut(` (?:each|every|any|one|a|an) (${KINDS})(?: (?:or|and) (${KINDS}))?\\b`, (_, one, two) => { targets.types = [one, two].filter(Boolean).map((x) => x.toLowerCase()); });
  cut(' (?:each|every|any|one|a|the|that)(?: other)? (?:creature|target)\\b');
  cut(' (?:in|within) (?:that|the|a|an) (?:area|cone|line)\\b');
  cut(' in (?:a|an|the)?(?=[,. ]*$)');
  rest = rest.replace(/[\s.,;]+/g, ' ').replace(/^ (?:and|in|a|an) (?=$)/i, '').trim();
  return { ...(Object.keys(targets).length ? { targets } : {}), within, each, left: rest };
}

/** "or half as much damage on a successful one", in the 2024 and the 2014 rules' wording. */
export const HALF_ON_SUCCESS = /Success: Half damage|\bhalf (?:as much|the|of the|this|that)? ?damage (?:on|with) a success|\bhalf as much (?:on|with) a success|\bOn a (?:success(?:ful (?:save|saving throw))?|save), [^.]*?\btakes? half/i;

/**
 * The area a text gives: "a 30-foot Cone", "a 20-foot radius", "a line that is 60 feet long and 5 feet
 * wide", or null. An Emanation given as "each creature within 10 feet" is read with readTargets.
 */
export function readArea(words) {
  const text = plainWords(words);
  const [, feet, other, way, shape] = /(\d+)-foot(?:-radius| radius|-long)?,?(?: (\d+)-foot[- ](wide|high),?)? (cone|cube|cylinder|emanation|line|sphere)\b/i.exec(text) ?? [];
  const [, long, across] = /\bline (?:that is )?(\d+) feet long(?: and (\d+) feet wide)?/i.exec(text) ?? [];
  if (long) return { shape: 'line', size: Number(long), width: Number(across ?? 5) };
  // "in a 20-foot radius of it", "a 20-foot-radius sphere centered on itself": around the creature.
  const [, around, itself] = /(\d+)-foot[- ]radius(?: sphere)?( (?:of|around|centered on) (?:it|itself|the (?!point)[a-z' -]+?)(?= must\b|[,. ]|$))?/i.exec(text) ?? [];
  if (itself) return { shape: 'emanation', size: Number(around), width: 5 };
  if (!shape) return around ? { shape: 'sphere', size: Number(around), width: 5 } : null;
  const [, wide] = /\bline that is (\d+) feet wide\b/i.exec(text) ?? [];
  const [, high] = /\bcylinder that is (\d+) feet (?:high|tall)\b/i.exec(text) ?? [];
  const height = way?.toLowerCase() === 'high' ? other : high;
  return {
    shape: shape.toLowerCase(), size: Number(feet),
    width: Number(way?.toLowerCase() === 'wide' ? other : wide ?? 5), ...(height ? { height: Number(height) } : {}),
  };
}
