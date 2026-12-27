// Battle maps that a dungeon master makes during a game (P44, part b): it draws a place as text, and
// gets a map to fight on, a picture of it and a text drawing of how the fight stands.
//
// THE FORMAT. test/run/dm/cellar.txt is an example, and cellar.json is exactly what comes out of it.
// First come lines of "name: value", then "map:" and the drawing, one sign for each square of 5 feet.
// An empty line or the end of the text ends the drawing, and more lines may follow it.
//
//   name: Flooded cellar      needed
//   light: dark               bright (as when left out), dim or dark
//   sunlight: yes             the whole map is in sunlight
//   floor: rock               earth or rock. Left out, the map doesn't say
//   size: 20x12               needed without a drawing, for open ground. With one, it has to agree
//   at C4-E5: shallow, fog    more about a square or a block of squares, beside its sign
//   light at C4: 20/40        a light in the middle of C4: bright to 20 feet, and dim to 40 from it
//
// The signs, and what each becomes in the map (formats.js, checkMap):
//
//   .  floor                                  #  wall
//   %  wall of natural rock: wall and rock    ,  Difficult Terrain
//   ;  undergrowth: difficult and plants      t  trees: difficult, trees and Half Cover
//   -  shallow water                          ~  deep water
//   r  deep running water: water and running  ^  ice
//   n  low things, such as a table or crates: difficult and Half Cover
//   m  what is seen past but not walked through, such as a pillar or boulder: four walls round the
//      square that block only "move", and Three-Quarters Cover
//   o  a window or arrow slit: the same, and its walls are "tall"
//   +  closed door    =  locked door    /  open door
//   f  thick fog or smoke: obscured, heavy    s  haze: obscured, light
//   *  a torch: a light at its middle, bright 20 and dim 40
//   1 to 9  raised ground, 5 feet for each
//   A to Z  a mark on plain floor, for where creatures stand. A letter may be used many times
//
// A door's square is floor, and the door is a line on one edge of it. With something solid to its
// left and right (#, %, o, m or the edge of the map) it is the top edge, and with that above and
// below it, the left edge. The same door signs side by side make one wide door. Both ways or neither
// is a problem to report.
//
// The words for "at" lines: difficult, shallow, water, running water, ice, undergrowth, trees, fog,
// haze, sunlight, half cover, three-quarters cover, total cover, and raised with a number of feet.
//
// This file only works on text and data. It doesn't read files, print or use the clock.

const later = () => {
  throw new Error('Battle maps from a drawing are not built yet.');
};

/**
 * Reads a drawing.
 * @param {string} text
 * @param {{ id?: string }} [options] the map's id. Left out, it comes from the name (slug in names.js)
 * @returns {{ map: object|null, marks: Object<string, string[]>, problems: string[] }} `map` passes
 *   checkMap and has the source "the dungeon master". It is null when there are problems, which say
 *   in plain words what is wrong and where ("Row 3 has 13 squares, and the others have 14."), all of
 *   them at once. `marks` has the squares of each letter, in reading order
 */
export function readScene(text, options = {}) {
  return later(text, options);
}

/**
 * The map in plain sentences, so that the dungeon master can check that it is what it meant: its
 * size in feet, the light, the doors and where they are (doorName in core/doors.js), the water,
 * height, cover, fog and lights, and the marks.
 * @returns {string[]}
 */
export function tellScene({ map, marks = {} }) {
  return later(map, marks);
}

/**
 * How the fight stands. Everything here may be shown to the players, so whoever calls it leaves out
 * those they can't see, and the drawing never has Hit Points or Armor Class in it.
 * @typedef {object} Standing
 * @property {object} map in the format of checkMap
 * @property {Object<number, string>} [doors] doors that have changed, by their place in the map's list
 * @property {{ squares: string[] }[]} [clouds] smoke, fog and Darkness from spells. Unlike everywhere
 *   else, these squares are "x,y" counted from 0, as the fight's state keeps them
 * @property {{ id: string, name: string, at: string, size: number, isOurs: boolean, isDown?: boolean, isTurn?: boolean }[]} creatures
 *   `at` is the top left square, and `size` how many squares wide it is
 */

/**
 * The picture: one SVG that needs nothing else, readable on a phone, with the names of the rows and
 * columns, everyone's token and a list of who is who. Use boardOf and the rest of web/ground.js.
 * @param {Standing} standing
 * @returns {string}
 */
export function drawFight(standing) {
  return later(standing);
}

/**
 * The same as lines of text, with the signs above and the names of the rows and columns. Each creature
 * is one letter, in all of its squares: capitals for our side, small letters for the others. The lines
 * under it say who each letter is, and then what the signs on this map mean.
 * @param {Standing} standing
 * @returns {string[]}
 */
export function textFight(standing) {
  return later(standing);
}
