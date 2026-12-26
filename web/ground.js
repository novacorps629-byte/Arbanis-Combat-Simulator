// How a map is drawn: the replay page and the fight screen both have this copied in, after frames.js.

import { columnName, placeOf } from './frames.js';

export const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const SIZE = 40; // one square, in the drawing's own units
export const EDGE = 22; // room for the names of rows and columns

export const box = (square, attributes) => {
  const { x, y } = placeOf(square);
  return `<rect x="${x * SIZE}" y="${y * SIZE}" width="${SIZE}" height="${SIZE}" ${attributes}/>`;
};
const COVER = { half: '½', 'three-quarters': '¾', total: '■' };

const line = ({ from, to }, attributes) => `<path d="M${from[0] * SIZE} ${from[1] * SIZE}L${to[0] * SIZE} ${to[1] * SIZE}" fill="none" stroke-linecap="round" ${attributes}/>`;

/** The doors: an open one is dotted, and a locked one has a dark line through it. `now` is those that have opened. */
export function doorsOf(map, now = {}) {
  return (map.doors ?? []).map((x, i) => {
    const state = now[i] ?? x.state;
    return line(x, `stroke="var(--good)" stroke-width="5"${state === 'open' ? ' stroke-dasharray="4 9"' : ''}`)
      + (state === 'locked' ? line(x, 'stroke="var(--ink)" stroke-width="2"') : '');
  }).join('');
}

/** What never changes during a fight, but for its doors. */
export function ground(map) {
  const [w, h] = map.size;
  const { wall = [], difficult = [], raised = {}, obscured = {}, cover = {}, water = [], shallow = [] } = map.squares ?? {};
  let out = `<rect width="${w * SIZE}" height="${h * SIZE}" fill="var(--ground)"/>`;
  if (map.picture) {
    // The picture is drawn at its own size: so many of its pixels go in a square.
    const { data: href, pixelsPerSquare: pixels, offset = [0, 0] } = map.picture;
    out += `<image id="picture" href="${esc(href)}" data-pixels="${Number(pixels)}" x="${-offset[0] / pixels * SIZE}" y="${-offset[1] / pixels * SIZE}" width="${w * SIZE}" height="${h * SIZE}" preserveAspectRatio="none"/>`;
  }
  out += difficult.map((s) => box(s, 'fill="url(#rough)"')).join('');
  out += shallow.map((s) => box(s, 'fill="var(--ours)" fill-opacity=".12"')).join('');
  out += water.map((s) => box(s, 'fill="var(--ours)" fill-opacity=".3"')).join('');
  out += Object.entries(raised).map(([s, feet]) => box(s, `fill="var(--rough)" fill-opacity="${Math.min(.5, .14 + feet / 60)}"`)).join('');
  out += Object.entries(obscured).map(([s, how]) => box(s, `fill="var(--soft)" fill-opacity="${how === 'heavy' ? .5 : .25}"`)).join('');
  for (let x = 0; x <= w; x++) out += `<path d="M${x * SIZE} 0V${h * SIZE}" stroke="var(--grid)"/>`;
  for (let y = 0; y <= h; y++) out += `<path d="M0 ${y * SIZE}H${w * SIZE}" stroke="var(--grid)"/>`;
  out += wall.map((s) => box(s, 'fill="var(--ink)"')).join('');
  const small = (s, text, dy) => { const { x, y } = placeOf(s); return `<text x="${(x + 1) * SIZE - 3}" y="${y * SIZE + dy}" text-anchor="end" font-size="10" fill="var(--soft)">${text}</text>`; };
  out += Object.entries(cover).map(([s, how]) => small(s, COVER[how] ?? '', 10)).join('');
  out += Object.entries(raised).map(([s, feet]) => small(s, `+${Number(feet)}`, SIZE - 3)).join('');
  // A wall that can be seen past, such as a tree or a window, is thinner.
  out += (map.walls ?? []).map((x) => line(x, x.blocks?.includes('sight') === false ? 'stroke="var(--rough)" stroke-width="3"' : 'stroke="var(--ink)" stroke-width="5"')).join('');
  out += `<g id="doors">${doorsOf(map)}</g>`;
  return out;
}

/** Two or three signs for a token: "HA", "T1". */
export const shortName = (name) => {
  const [, word, number] = /^(.*?)(?: (\d+))?$/.exec(name);
  const initials = word.split(' ').length > 1 ? word.split(' ').map((w) => w[0]).join('').slice(0, 2) : word.slice(0, number ? 1 : 2);
  return initials + (number ?? '');
};

/** The whole drawing, with an empty group "live" on top for what moves. */
export function boardOf(map) {
  const [w, h] = map.size;
  const names = [...Array(w).keys()].map((x) => `<text x="${(x + .5) * SIZE}" y="-7" text-anchor="middle">${columnName(x)}</text>`).join('')
    + [...Array(h).keys()].map((y) => `<text x="-6" y="${(y + .5) * SIZE + 4}" text-anchor="end">${y + 1}</text>`).join('');
  // On a small screen a large map keeps squares big enough to read, and scrolls.
  return `<svg viewBox="${-EDGE} ${-EDGE} ${w * SIZE + EDGE + 4} ${h * SIZE + EDGE + 4}" style="min-width:${w * 21}px" role="img" aria-label="The map">
      <defs><pattern id="rough" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M2 7l3 -4l3 4" fill="none" stroke="var(--rough)" stroke-opacity=".55"/></pattern>
      <marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8z" fill="var(--ink)"/></marker>
      <clipPath id="edge"><rect width="${w * SIZE}" height="${h * SIZE}"/></clipPath></defs>
      <g font-size="12" fill="var(--soft)">${names}</g><g clip-path="url(#edge)">${ground(map)}</g><g id="live"></g></svg>`;
}

/** Gives the picture on the board its true size, which is only known once it is loaded. */
export function fitPicture(map, shown) {
  if (!map.picture) return;
  const picture = new Image();
  picture.onload = () => {
    shown?.setAttribute('width', picture.naturalWidth / shown.dataset.pixels * SIZE);
    shown?.setAttribute('height', picture.naturalHeight / shown.dataset.pixels * SIZE);
  };
  picture.src = map.picture.data;
}
