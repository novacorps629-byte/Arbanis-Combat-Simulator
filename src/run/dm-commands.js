// How the commands of "sim dm" are written. It is apart from dm.js, which needs the rules engine.

const text = { type: 'string' };
const flag = { type: 'boolean' };
const many = { type: 'string', multiple: true };
/** Every part of "sim dm": how it is written, and the options it knows. dm.js has what they do. */
export const DM_PARTS = {
  character: { usage: 'sim dm character sheet.json', words: [1, 1], options: {} },
  monster: { usage: 'sim dm monster creature.txt --name "Bog Hag"', words: [1, 1], options: { name: text } },
  map: { usage: 'sim dm map drawing.txt', words: [1, 1], options: {} },
  start: { usage: 'sim dm start fight.json', words: [1, 1], options: {} },
  status: { usage: 'sim dm status', words: [0, 0], options: { fight: text } },
  options: { usage: 'sim dm options', words: [0, 0], options: { fight: text } },
  do: { usage: 'sim dm do "move next to Troll 1" "longsword at Troll 1" "end turn"', words: [1, 40], options: { fight: text, sure: flag, always: flag, level: text, targets: many, at: text, to: text, up: text, amount: text, spare: many, set: many } },
  back: { usage: 'sim dm back', words: [0, 0], options: { fight: text } },
  rule: { usage: 'sim dm rule "Troll 1" --damage 7 --type fire --why "the lamp falls on the troll"', words: [1, 1], options: { fight: text, damage: text, type: text, heal: text, temp: text, condition: text, end: text, to: text, why: text } },
  auto: { usage: 'sim dm auto --rounds 1', words: [0, 0], options: { fight: text, rounds: text } },
  hand: { usage: 'sim dm hand Odo simulator', words: [2, 2], options: { fight: text } },
  ask: { usage: 'sim dm ask', words: [0, 0], options: { fight: text } },
  picture: { usage: 'sim dm picture', words: [0, 0], options: { fight: text, out: text } },
  finish: { usage: 'sim dm finish --why "the bandits surrender"', words: [0, 0], options: { fight: text, why: text } },
  list: { usage: 'sim dm list', words: [0, 0], options: {} },
};
/** Every option of every part, for parseArgs. */
export const DM_OPTIONS = { game: text, ...Object.assign({}, ...Object.values(DM_PARTS).map(({ options }) => options)) };
