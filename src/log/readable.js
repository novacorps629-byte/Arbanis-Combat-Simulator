// The log as people read it, made from the events alone. Each turn is one line, in the style of
// the Test Combat files, with every die in it:
//
//   ## Round 1
//   - Bandit 2 (C4): Light Crossbow at Bandit 4, 17 + 3 = 20 against AC 12, hits, 1d8 (5) + 1 = 6
//     piercing (Bandit 4 5/11).

import { squareName } from '../core/grid.js';

const ABILITIES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const STATUS = {
  dead: 'is dead',
  down: 'drops to 0 HP',
  'knocked-out': 'is knocked out, and lives',
  stable: 'is Stable',
  up: 'is conscious again',
  treated: 'has the wound treated',
};
const BODY = {
  splits: () => 'splits in two',
  head_dies: (left) => `loses a head (${left} left)`,
  heads_grow: (now) => `grows new heads (${now} now)`,
  loses_limb: () => 'loses a limb',
  suffocates: (count) => `is suffocating, and now has ${count} Exhaustion level${count === 1 ? '' : 's'}`,
  turns: () => 'turns into a monster',
  escapes: () => 'turns to mist and gets away',
  roots: () => 'takes root again',
  wound: (_, name) => `has a ${name}, and regains no Hit Points from rests until it is treated`,
  stores: (_, spell) => `has ${spell} stored in it`,
  carries: (_, spell) => `now carries ${spell} in a planted verse`,
};
/** What an image of a Mirage Walker is called among the areas. */
const IMAGE = 'Afterimage';
const COVER = { half: 'Half Cover', three_quarters: 'Three-Quarters Cover' };
/** The name of a condition: "hag-ridden" reads "Hag Ridden". */
const words = (id) => id.split('-').map((x) => x[0].toUpperCase() + x.slice(1)).join(' ');
const listing = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** " + 3 (Scimitar)", " - 1 (dex)": what is added to a roll. */
const added = (mods, named = true) =>
  mods
    .map(({ source, value, dice }) => {
      const from = dice?.length ? `${source}, rolled ${dice.join(', ')}` : source;
      return ` ${value < 0 ? '-' : '+'} ${Math.abs(value)}${named ? ` (${from})` : ''}`;
    })
    .join('');

/** " (5 + 2 from Wisdom + 7 from Monk level)": what a number was made of, when that is more than one die. */
const madeOf = (parts) => (parts?.length ? ` (${parts.map(({ source, value }, i) => `${i ? `${value < 0 ? '-' : '+'} ` : ''}${i ? Math.abs(value) : value}${source ? ` from ${source}` : ''}`).join(' ')})` : '');

/** "attacks Archmage with Shortbow", "casts Fireball", "uses Cutting Words". */
const doing = ({ does, how, target }, name) => {
  if (how === 'attack') return `attacks ${target ? `${name(target)} ` : ''}with ${does}`;
  return `${how === 'cast' ? 'casts' : 'uses'} ${does}${target ? ` on ${name(target)}` : ''}`;
};

/** What ends on somebody because it has died, or after that, isn't worth telling. */
function endedByDeath(events) {
  const moot = new Set();
  const dead = new Set();
  const isEnd = (e) => ['condition', 'effect'].includes(e.type) && !e.gained;
  events.forEach((event, i) => {
    if (event.type === 'status') {
      if (['dead', 'knocked-out'].includes(event.status)) dead.add(event.who);
      else dead.delete(event.who);
      if (event.status !== 'dead') return;
      for (let j = i - 1; j >= 0 && events[j].type !== 'turn' && events[j].type !== 'decision'; j--) {
        if (isEnd(events[j]) && events[j].who === event.who) moot.add(events[j]);
        if (events[j].type === 'hp' && events[j].who === event.who) break;
      }
    } else if (isEnd(event) && dead.has(event.who)) moot.add(event);
  });
  return moot;
}

/** The d20s and what they add up to: "17 and 4 with Advantage, 17 + 3 = 20". */
function test({ dice, mode, why, d20, mods = [], total = d20, heroic, reroll, replaced }, quiet = []) {
  let text = replaced ? `${replaced} makes the d20 ${d20}, ` : '';
  const first = dice.slice(0, dice.length - (heroic ? 1 : 0) - (reroll ? 1 : 0));
  if (first.length > 1) {
    const how = mode === 'advantage' ? 'Advantage' : 'Disadvantage';
    text += `rolls ${listing(first)} with ${how}${why ? ` (${why.join('; ')})` : ''}, `;
  } else if (why) text += `rolls one die, because Advantage and Disadvantage cancel out (${why.join('; ')}), `;
  if (heroic) text += `Heroic Inspiration rolls the ${heroic.from} again, ${heroic.again}, `;
  if (reroll) text += `${reroll.cause} makes it roll again, ${reroll.from} then ${reroll.again}, `;
  const named = mods.some(({ source, dice: extra }) => extra || !quiet.includes(source));
  return `${text}${d20}${added(mods, named)}${mods.length ? ` = ${total}` : ''}`;
}

/** How each kind of event is told. It follows Hit Points and places, so tell every event, in order. */
function teller(events) {
  const fight = events.find(({ type }) => type === 'fight');
  if (!fight) throw new Error('A log starts with the "fight" event, which names the creatures.');
  const creatures = new Map(fight.creatures.map((c) => [c.id, { ...c }]));
  const escaped = new Set();
  /** Where each image of a Mirage Walker is. */
  const images = new Map(events.filter(({ type, label }) => type === 'zone-added' && label === IMAGE).map((e) => [e.zone, e.squares?.[0]]));
  const name = (id) => creatures.get(id)?.name ?? id;
  /** What every area is called, for when it ends. */
  const areas = new Map(events.filter(({ type }) => type === 'zone-added').map((e) => [e.zone, e]));
  const moot = endedByDeath(events);
  /** What gave each creature the move of its own that comes next. */
  const goes = new Map();
  /** What was picked: a creature, or a curse to pass on to one (Passed Down). */
  const answered = (use) => {
    const [, curse, to] = /^pass:(.+)@(.+)$/.exec(use) ?? [];
    if (curse) return `${words(curse)} for ${name(to)}`;
    // The Inquisitor: which Arcane Interference, and on whom.
    const [, kind, whom] = /^(broken|weakened|unstable):(.+)$/.exec(use) ?? [];
    if (kind) return `${{ broken: 'Broken Focus', weakened: 'Weakened Casting', unstable: 'Unstable Casting' }[kind]} on ${name(whom)}`;
    // The Spellwise: Interrupting Strike, whom it warns, and where someone gets away to.
    const [, what, on] = /^(strike|warn|out|to):(.+)$/.exec(use) ?? [];
    if (what === 'strike') return `Interrupting Strike, ${on}`;
    if (what === 'warn') return `a warning for ${name(on)}`;
    const [x, y] = what ? on.split(',').map(Number) : [];
    // The Inked Debt: how many marks, and whose Goats.
    const [, goes, atX, atY, count, who] = /^(?:(go):(\d+),(\d+)|marks-(\d+)|goats:(.+))$/.exec(use) ?? [];
    const [, hitDice] = /^dice-(\d+)$/.exec(use) ?? [];
    if (hitDice) return `${hitDice} Hit Point ${hitDice === '1' ? 'Die' : 'Dice'}`;
    if (goes) return `a move to ${squareName({ x: Number(atX), y: Number(atY) })}`;
    if (count) return `${count} ${count === '1' ? 'mark' : 'marks'}`;
    if (who) return `Goats for ${name(who)}`;
    // The Wild Night: where a blow that backfires lands, and the slot for the snow.
    const [, victim, level] = /^(?:friend:(.+)|slot-(\d))$/.exec(use) ?? [];
    if (victim) return `Into a Friend, ${name(victim)}`;
    if (level) return `a level ${level} spell slot`;
    if (use === 'ground') return 'Into the Ground';
    if (use === 'snow') return 'the snow';
    const [, imageX, imageY] = /^image:(?:here|(\d+),(\d+))$/.exec(use) ?? [];
    if (use === 'image:here') return 'an image in its own space';
    if (imageX) return `an image at ${squareName({ x: Number(imageX), y: Number(imageY) })}`;
    if (images.has(use)) return `the image at ${images.get(use)}`;
    return what ? `Evade to ${squareName({ x, y })}` : name(use);
  };
  /** The damage rolled last, and who has made a save against it: a creature can take half of it. */
  let rolled = null;
  const savers = new Map();
  /** What half of the roll came to for someone who saved, such as "14", or null. */
  const halfOf = ({ who, cause, parts = [] }) => {
    if (!rolled || rolled.cause !== cause || savers.get(who) !== cause) return null;
    const byType = (list, key, each = (x) => x) => list.reduce((all, x) => ({ ...all, [x.type]: (all[x.type] ?? 0) + each(x[key]) }), {});
    const [whole, halves, taken] = [byType(rolled.parts, 'total'), byType(rolled.parts, 'total', (x) => Math.floor(x / 2)), byType(parts, 'amount')];
    const types = Object.keys(taken);
    const isHalf = types.length > 0 && types.every((type) => taken[type] < whole[type] && [halves[type], Math.floor(whole[type] / 2)].includes(taken[type]));
    return isHalf ? listing(types.map((type) => (types.length > 1 ? `${taken[type]} ${type}` : `${taken[type]}`))) : null;
  };
  const hpOf = (id) => `${creatures.get(id).hp}/${creatures.get(id).max}`;

  for (const { who: id, ...e } of events) if (e.type === 'joins') creatures.set(id, { id, ...e });

  const tell = {
    initiative: (e) => `${name(e.who)} ${test(e, ['Initiative'])}`,
    move: (e) => {
      creatures.get(e.who).at = e.to;
      const up = (feet) => (e.toUp === undefined ? '' : feet ? `, ${Math.abs(feet)} feet ${feet < 0 ? 'under the ground' : 'up'},` : ' on the ground');
      const way = `${e.from}${up(e.fromUp)} to ${e.to}${up(e.toUp)}`.replace(/,$/, '');
      if (e.cause === 'Falling') return `${name(e.who)} falls from ${way}`;
      // Being pushed uses none of its movement, so there are no feet to give.
      return e.cause ? `${e.cause} moves ${name(e.who)} ${way}` : `${e.legendary ? `${name(e.who)} ` : ''}${e.jumps ? 'jumps' : 'moves'} ${way} (${e.free ? 'free, without provoking' : `${e.feet} feet${e.readied ? ` of ${goes.get(e.who) ?? 'a readied move'}` : ''}`})${e.drags ? `, dragging ${listing(e.drags.map(name))}` : ''}`;
    },
    joins: (e) => `${name(e.who)} appears at ${e.at} (AC ${e.ac}, ${e.hp}/${e.max} HP)`,
    arrives: ({ creature: c }) => {
      creatures.set(c.id, { ...c });
      return `${c.name} appears at ${c.at} (AC ${c.ac}, ${c.hp}/${c.max} HP)`;
    },
    left: (e) => `${name(e.who)} leaves the map${e.from ? ` from ${e.from}` : ''}`,
    stopped: (e) => `${name(e.who)} stops at ${e.at} on the way to ${e.short}`,
    action: (e, turn) => {
      const at = [...new Set([e.target, ...(e.targets ?? [])])].filter((id) => id && id !== e.who).map(name);
      return `${e.who === turn ? '' : `${name(e.who)}: `}${e.does}${e.using ? ` from the ${e.using}` : ''}${e.choice ? ` (${e.choice})` : ''}${at.length ? ` at ${listing(at)}` : ''}${e.level ? ` (level ${e.level})` : ''}${e.until ? `, ${e.until}` : ''}`;
    },
    attack: (e, turn) => {
      const cover = e.cover ? ` with ${COVER[e.cover.degree]}${e.cover.by ? ` from ${e.cover.by}` : ''}` : '';
      const result = e.decoy ? `hits, but only a duplicate (${e.decoy.cause}, rolls ${listing(e.decoy.dice)})`
        : e.critical ? 'Critical Hit' : e.hit ? 'hits' : e.late ? `comes too late for ${name(e.target)}` : e.automaticMiss ? 'natural 1, misses' : e.thwarted ? `misses because of ${e.thwarted}` : 'misses';
      const who = e.who === turn ? '' : `${name(e.who)}: `;
      return `${who}${e.with} at ${name(e.target)}, ${test(e, [e.with])} against AC ${e.ac}${e.parry ? ` (${e.parry.ac} from ${e.parry.cause})` : ''}${e.ignored ? ` (${e.ignored.cause} ignores ${e.ignored.ac} from spells)` : ''}${cover}, ${result}`;
    },
    damage: (e) => {
      rolled = e;
      // What it rolls can also heal, or take something off the damage (Deflect Attacks).
      const kind = (type) => (type === 'healing' ? 'Hit Points' : type === 'none' ? 'off the damage' : type);
      const parts = e.parts.map(({ type, formula, dice, mods, total, because, from }) => {
        const rolled = dice.length ? `${doubled(formula, e.critical)} (${dice.join(', ')})${added(mods, false)} = ` : '';
        return `${rolled}${total} ${kind(type)}${from ? ` from ${from}` : ''}${because ? ` because ${because}` : ''}`;
      });
      const hurts = e.parts.some(({ type }) => !['healing', 'none'].includes(type));
      const unused = e.unused ? ` (Savage Attacker didn't use ${listing(e.unused)})` : '';
      const less = e.less ? `, less ${listing(e.less.map(({ source, value }) => `${-value} from ${source}`))}` : '';
      const whole = !hurts ? '' : parts.length > 1 || less || e.parts[0].from ? `, ${e.total} damage` : ' damage';
      return `${parts.join(' plus ')}${less}${whole}${unused}${e.spared ? ', and nobody takes it' : ''}`;
    },
    hp: (e) => {
      const c = creatures.get(e.who);
      c.hp = e.to;
      const notes = [];
      const half = e.change === 'damage' && halfOf(e);
      if (half) notes.push(`halved to ${half}`);
      if (e.graze) notes.push(`Graze deals ${e.parts.reduce((sum, { amount }) => sum + amount, 0)} damage`);
      for (const part of e.parts ?? []) {
        if (part.because) notes.push(`${part.because} makes ${part.amount} ${part.type ?? ''} into ${part.taken}`.replace('  ', ' '));
      }
      if (e.temporary) notes.push(`${e.temporary} from Temporary HP`);
      const healed = e.change === 'healing' ? ` heals ${e.to - e.from},` : '';
      return `(${[...notes, `${c.name}${healed} ${hpOf(e.who)}`].join('; ')})`;
    },
    'temporary-hp': (e) => `${name(e.who)} has ${e.to} Temporary HP`,
    save: (e) => {
      savers.set(e.who, e.cause);
      const about = `${name(e.who)} ${ABILITIES[e.ability]} save${e.cause ? ` for ${e.cause}` : ''}`;
      const result = e.success ? 'succeeds' : 'fails';
      if (e.d20 === undefined) return `${about} ${result} automatically (${e.automatic})`;
      return `${about}, ${test(e, [`${e.ability} save`])} against DC ${e.dc}, ${result}${e.legendaryResistance ? ' with Legendary Resistance' : ''}${e.turned ? ` because of ${e.turned}` : ''}`;
    },
    check: (e) => {
      const what = e.skill ? `${ABILITIES[e.ability]} (${e.skill})` : ABILITIES[e.ability];
      const against = e.dc === undefined ? '' : ` against DC ${e.dc}, ${e.success ? 'succeeds' : 'fails'}`;
      return `${name(e.who)} ${what} check, ${test(e, [e.skill, `${e.ability} check`])}${against}`;
    },
    'death-save': (e) => {
      const result = e.d20 === 20 ? 'natural 20' : e.d20 === 1 ? 'natural 1, two failures' : e.success ? 'success' : 'failure';
      return `Death Saving Throw, ${e.mods ? test(e) : listing(e.dice)}, ${result}`;
    },
    recharge: (e) => `${e.ability} recharge, rolls ${e.total}`,
    roll: (e) => {
      const whole = e.total === undefined ? null : Math.abs(e.total);
      const made = e.parts?.length > 1 ? `, ${whole}${madeOf(e.parts)}` : whole === null || (e.dice.length === 1 && e.dice[0] === whole) ? '' : `, ${e.total}`;
      return `${e.cause}, rolls ${listing(e.dice)}${made}`;
    },
    uses: (e) => `${name(e.who)} uses ${e.feature}${e.target ? ` on ${name(e.target)}` : ''}${e.means ? ` (${e.means})` : ''}`,
    condition: (e) => moot.has(e) ? null : `${name(e.who)} ${e.gained ? 'is now' : 'is no longer'} ${e.condition}`,
    effect: (e) => moot.has(e) ? null : `${e.effect} ${e.gained ? 'now affects' : 'no longer affects'} ${name(e.who)}${e.means ? ` (${e.means})` : ''}`,
    // A vampire that has turned to mist isn't dead (Misty Escape).
    status: (e) => `${name(e.who)} ${e.status === 'dead' && escaped.has(e.who) ? 'is out of the fight' : STATUS[e.status]}`,
    concentration: (e) => `${name(e.who)} ${e.on ? `concentrates on ${e.on}` : `stops concentrating on ${e.ended}`}`,
    // The choice often comes in the middle of something that is only told once it is done.
    choice: (e) => {
      const own = `${name(e.who)}: `;
      const asks = e.question.startsWith(own) ? e.question.slice(own.length) : e.question;
      return `${e.during ? `as ${e.during.who ? `${name(e.during.who)} ${doing(e.during, name)}` : 'Initiative is rolled'}, ` : ''}${name(e.who)} has a choice: ${asks}`;
    },
    answer: (e) => `${name(e.who)} says ${typeof e.use === 'string' && e.use !== 'yes' ? `yes, with ${e.with ?? answered(e.use)}` : e.use ? 'yes' : 'no'}`,
    reaction: (e) => {
      if (e.moment === 'turn_over') return e.used === null ? `${name(e.who)} takes no Legendary Action` : `${name(e.who)} takes a Legendary Action: ${e.label}`;
      // The attack or the move that comes next says it all.
      if (e.moment === 'legendary_goes_on') return null;
      if (e.feature) {
        goes.set(e.who, e.feature);
        return e.used === null ? `${name(e.who)} doesn't move with ${e.feature}` : `${name(e.who)} uses ${e.feature}: ${e.label}`;
      }
      goes.delete(e.who);
      return e.used === null ? `${name(e.who)} doesn't react` : `${name(e.who)} reacts: ${e.label}`;
    },
    door: (e, turn) => e.broken ? `the door ${e.where} falls to pieces` : `${e.who === turn ? '' : `${name(e.who)} `}opens the door ${e.where}`,
    drops: (e) => `${name(e.who)} drops what it holds`,
    marks: (e) => e.gained < 0 ? `${name(e.who)} spends ${-e.gained} ${e.gained === -1 ? 'mark' : 'marks'} on ${e.cause}, ${e.marks} of ${e.most} left` : `${name(e.who)} gains ${e.gained} ${e.gained === 1 ? 'mark' : 'marks'}, ${e.marks} of ${e.most} now (${e.cause})`,
    image: (e) => `${name(e.who)} can't get to the image, so ${e.cause} fails`,
    lamp: (e) => {
      const what = e.second ? 'the flame' : 'the lamp';
      const whose = `${name(e.who)}'s ${e.second ? 'second flame' : 'lamp'}`;
      switch (e.does) {
        case 'kindled': return `${name(e.who)} kindles the lamp, which lights 20 feet around it`;
        case 'passed': return `${name(e.who)} lights a second flame for ${name(e.target)}, which lights 10 feet around it`;
        case 'set': return e.from ? `${name(e.who)} throws ${what} from ${e.from} to ${e.at}` : `${name(e.who)} sets ${what} down at ${e.at}`;
        case 'drops': return `${name(e.who)} drops ${what} at ${e.at}, and it burns on`;
        case 'taken': return `${name(e.who)} picks up ${what}`;
        case 'clings': return `The light clings to ${name(e.target)}`;
        case 'out': return `${whose} ${e.second ? 'goes out' : "isn't kindled any more"} (${e.cause})`;
        default: return `${name(e.who)} ${e.does === 'shut' ? 'shutters' : 'opens'} the lamp`;
      }
    },
    shape: (e) => (e.form ? `${name(e.who)} takes the form of a ${e.form}` : `${name(e.who)} has its own form again`),
    item: (e) => `${name(e.who)}'s ${e.item} ${e.does}`,
    ledger: (e) => `${name(e.who)} ${e.does}`,
    tells: (e) => `${name(e.who)} ${e.does}`,
    'spell-stopped': (e) => `${name(e.who)}'s spell fails because of ${e.cause}`,
    song: (e) => `${e.repeat ? `The land repeats ${name(e.who)}'s verse` : `${name(e.who)} sings`} ${e.verse}${e.target ? ` on ${name(e.target)}` : ''} (the Grove reaches ${e.feet} feet)`,
    'aims-at': (e) => `${e.cause} makes ${name(e.who)} aim at ${name(e.target)} instead`,
    away: (e) => (e.gone ? `${name(e.who)} is gone${e.forever ? ' for good' : ''} (${e.cause})` : `${name(e.who)} is back at ${e.at} (${e.cause})`),
    'attack-wall': (e) => `${e.with} at the ${e.label === IMAGE ? 'image' : e.label}${e.target ? ` on ${name(e.target)}` : ''}, ${test(e, ['other effects'])} against AC ${e.ac}, ${e.critical ? 'Critical Hit' : e.hit ? 'hits' : 'misses'}`,
    body: (e) => {
      if (e.what === 'escapes') escaped.add(e.who);
      // Each half of a pudding has a Hit Point maximum of its own.
      if (e.max) Object.assign(creatures.get(e.who), { hp: e.hp, max: e.max });
      return `${name(e.who)} ${BODY[e.what](e.count, e.label)}`;
    },
    'wall-damage': (e) => (e.target ? `(the ${e.label} on ${name(e.target)} ${e.left ? `has ${e.left} HP left` : 'is destroyed'})` : e.left ? `(that section of the ${e.label} has ${e.left} HP left)` : `(that section of the ${e.label} breaks)`),
    'zone-added': (e) => (e.label === IMAGE ? `An image of ${name(e.by)} appears${e.squares?.length ? ` at ${e.squares[0]}` : ''}` : `${e.label} appears`),
    'zone-moved': (e) => {
      if (e.label !== IMAGE) return null;
      images.set(e.zone, e.squares?.[0]);
      return `the image is at ${e.squares?.[0]} now`;
    },
    'zone-ended': (e) => (e.label === IMAGE ? 'the image vanishes' : `${e.label ?? areas.get(e.zone)?.label ?? 'an area'} ends`),
    ruling: (e) => `the dungeon master decides: ${e.why}`,
    'unexplained-dice': (e) => `also rolled ${listing(e.dice)}, and the engine didn't say why`,
  };
  return { fight, creatures, name, tell };
}

/** The words of the log for each event of a fight, or null for one that the log leaves out. */
export function tellEach(events) {
  const { tell } = teller(events);
  return events.map((event) => tell[event.type]?.(event, event.turn) ?? null);
}

/** @param {object[]} events a whole fight's events, from the first */
export function readableLog(events) {
  const { fight, creatures, name, tell } = teller(events);
  const lines = [`# ${fight.setup ?? 'Fight'}`, '', `Map ${fight.map}, seed ${fight.seed}.`, '', '## Setup', ''];
  for (const side of new Set(fight.creatures.map((c) => c.side))) {
    const members = fight.creatures.filter((c) => c.side === side);
    lines.push(`- ${side}: ${members.map((c) => `${c.name} (${c.at}, AC ${c.ac}, ${c.hp}/${c.max} HP)`).join(', ')}.`);
  }

  // Whoever is called in the middle of a fight rolls later, in its round.
  const starts = events.filter(({ type, round }) => type === 'initiative' && !round);
  if (starts.length) lines.push(`- Initiative: ${starts.map((e) => tell.initiative(e)).join('; ')}.`);
  const early = events.filter(({ type, round: when }) => when === 0 && ['action', 'body'].includes(type));
  if (early.length) lines.push(`- Before the fight: ${early.map((e) => tell[e.type](e, null)).join('; ')}.`);
  // Whom a Spellwise studies for free when it rolls Initiative.
  const studies = events.filter(({ type, round: when, use }, i) => type === 'answer' && !when && use && events[i - 1]?.question?.includes('Study Opponent'));
  if (studies.length) lines.push(`- Study Opponent: ${studies.map(({ who, use }) => `${name(who)} studies ${name(use)}`).join('; ')}.`);
  // What a Stillhand and its file do before the first turn (First Sign).
  const before = events.filter(({ round: when }) => !when);
  const hides = before.flatMap(({ type, use, who }, i) => (type === 'answer' && use === 'hide' && before[i - 1]?.question?.includes('First Sign') ? [`${name(who)} tries to hide`] : []));
  const signs = [...before.filter(({ type, cause }) => type === 'move' && cause === 'First Sign').map((e) => tell.move(e)), ...hides];
  const checks = hides.length ? before.filter(({ type, cause }) => type === 'check' || (type === 'condition' && cause === 'Hidden')) : [];
  if (signs.length) lines.push(`- First Sign: ${[...signs, ...checks.map((e) => tell[e.type](e, null))].join('; ')}.`);
  const order = events.find(({ type }) => type === 'order');
  if (order) lines.push(`- Order: ${order.order.map(name).join(', ')}.`);

  let round = 0;
  let turn = null;
  let told = [];
  const finish = () => {
    if (turn) lines.push(`- ${turn.name} (${turn.at}): ${told.length ? told.join('; ').replaceAll('; (', ' (') : 'nothing'}.`);
    told = [];
    turn = null;
  };
  for (const event of events) {
    if (event.type === 'turn') {
      finish();
      if (event.round !== round) {
        round = event.round;
        lines.push('', `## Round ${round}`, '');
      }
      turn = { ...creatures.get(event.who) };
    } else if (event.type === 'end') {
      finish();
      const rounds = `${event.rounds} round${event.rounds === 1 ? '' : 's'}`;
      const how = event.reason === 'fled' ? `, and the others have fled` : '';
      lines.push('', '## Result', '', event.reason === 'stopped' ? `Stopped after ${rounds}.` : event.winner ? `${event.winner} wins after ${rounds}${how}.` : `A draw after ${rounds}.`);
      for (const c of creatures.values()) lines.push(`- ${c.name}: ${c.hp}/${c.max} HP.`);
    } else if (turn && tell[event.type]) {
      const words = tell[event.type](event, event.turn);
      if (words !== null) told.push(words);
    }
  }
  finish();
  return `${lines.join('\n')}\n`;
}

/**
 * What happened between two fights of a day, one line for each thing.
 * @param {object[]} events from shortRest
 * @param {Map<string, string>} names of the creatures, by id
 */
export function readableRest(events, names) {
  const name = (id) => names.get(id) ?? id;
  const tell = {
    action: (e) => `${name(e.who)}: ${e.does}${e.target || e.targets ? ` on ${listing([...new Set([e.target, ...(e.targets ?? [])])].filter(Boolean).map(name))}` : ''}${e.level ? ` (level ${e.level})` : ''}`,
    roll: (e) => `${e.cause}, rolls ${listing(e.dice)}${added(e.mods, false)} = ${e.total}`,
    hp: (e) => `${name(e.who)} heals ${e.to - e.from}, ${e.to}/${e.max} (${e.cause})`,
    status: (e) => `${name(e.who)} ${STATUS[e.status]}`,
    check: (e) => `${name(e.who)} ${ABILITIES[e.ability]} (${e.skill}) check, ${test(e, [e.skill])} against DC ${e.dc}, ${e.success ? 'succeeds' : 'fails'}`,
    'death-save': (e) => `${name(e.who)}: Death Saving Throw, ${e.d20}, ${e.success ? 'success' : 'failure'}`,
    wait: (e) => `${name(e.who)} comes round after ${e.hours} hour${e.hours === 1 ? '' : 's'}`,
    'hit-dice': (e) => `${name(e.who)} spends ${e.dice.length} Hit Di${e.dice.length === 1 ? 'e' : 'ce'}, d${e.sides} (${e.dice.join(', ')})${e.each ? ` with ${e.each} added to each` : ''}${e.times ? ', which counts twice' : ''}`,
    resource: (e) => `${name(e.who)} gets back ${e.from - e.to} of ${e.resource.replace(/^spell_slot:(.*)/, 'level $1 spell slots').replace(/^.*:/, '').replaceAll('-', ' ').replaceAll('_', ' ')}`,
  };
  const lines = events.filter(({ type }) => tell[type]).map((e) => `- ${tell[e.type](e)}.`);
  return `${['# Short Rest', '', ...(lines.length ? lines : ['- Nobody needed anything.'])].join('\n')}\n`;
}

/** A Critical Hit's dice: "1d8" was rolled as "2d8" (page 16). */
const doubled = (formula, critical) => (critical ? formula.replace(/^\d+/, (n) => 2 * n) : formula);
