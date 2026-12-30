// The start page: a small server that only this computer can reach. The page (web/start.html) asks it
// for the saved fights, has one played, and shows the replay. It runs the same commands as bin/sim.js.
// The fight screen (web/fight.html) makes and changes fights and tactics through builder.js, and the
// paste screen (web/creature.html) reads and saves creatures through creature-screen.js. The map page
// (web/mark.html) also works as a file of its own. Here it opens and saves maps through map-screen.js.

import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from './commands.js';
import { pageText, pictureOf } from './page.js';
import { headline } from './report.js';
import { listResults, RESULTS } from './results.js';

const HOME = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const { version } = JSON.parse(readFileSync(join(HOME, 'package.json'), 'utf8'));
/** The first port to try, and how many after it. It stays the same, because a browser keeps the marks of a replay by address. */
const PORT = 47120;
const PORTS = 10;
const ADDRESS = '127.0.0.1';
const MOST_FIGHTS = 10000;
const RESULTS_SHOWN = 8;
/** A fight with 60 made characters stays well under this. */
const LONGEST = 4_000_000;
/** A map comes with its picture inside it. */
const LONGEST_MAP = 200_000_000;

/** The numbers of a run, without the hints for the command line. */
const withoutCommands = (lines) => lines.filter((line) => !/^Read a \w+ with: /.test(line)).map((line) => line.replace(/ Ask more with: sim .*$/, ''));

const JSON_TYPE = 'application/json; charset=utf-8';

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {{ results?: string, contentRoot?: string }} [how] the folder for results, and the one with the content and
 *   saved fights when it isn't this one
 * @returns {import('node:http').Server} not listening yet
 */
export function createStartServer({ results = RESULTS, contentRoot } = {}) {
  let job = null; // The run that is going on, or the last one.
  let kept = null; // The content, from the first time it is needed.
  const load = async () => {
    const { keepContent } = await import('./content.js');
    kept ??= keepContent(contentRoot);
    return kept();
  };

  async function startRun({ setup, fights = 20, seed = '1' }) {
    if (job?.state === 'running') throw new Refused(409, `${job.name} is still being played. Stop it first, or wait until it is done.`);
    if (!Number.isInteger(fights) || fights < 1 || fights > MOST_FIGHTS) throw new Refused(400, `The number of fights has to be a whole number from 1 to ${MOST_FIGHTS}.`);
    if (!/^\d{1,15}$/.test(seed)) throw new Refused(400, 'The seed has to be a whole number.');
    const own = { state: 'running', setup, name: setup, seed, done: 0, all: fights };
    const stopping = new AbortController();
    Object.defineProperty(own, 'stop', { value: () => stopping.abort(new Error('Stopped.')) }); // Kept out of the JSON.
    job = own;
    try {
      const found = (await savedFights()).find(({ id }) => id === setup);
      if (!found) throw new Refused(404, 'There is no such saved fight.');
      own.name = found.name;
    } catch (error) {
      job = null;
      throw error;
    }
    runCommand('run', [setup, '--fights', String(fights), '--seed', seed], { root: results, contentRoot, signal: stopping.signal, onProgress: (done) => { own.done = done; } })
      .then(({ sentence, lines, data }) => Object.assign(own, {
        state: 'done', sentence, result: data.result, lines: withoutCommands(lines),
      }))
      .catch((error) => Object.assign(own, stopping.signal.aborted ? { state: 'stopped' } : { state: 'failed', problem: error.message }));
    return own;
  }

  const savedFights = async () => (await runCommand('list', ['setups'], { contentRoot, load })).data.entries;

  async function replayOf(name) {
    const result = listResults(results).find((x) => x.name === name);
    if (!result) throw new Refused(404, 'That result is not in the results folder any more.');
    // The page is one file that needs nothing else, so it is kept beside the result.
    const file = join(result.folder, 'replay.html');
    await runCommand('page', [name, '--out', file], { root: results, contentRoot, load });
    return readFileSync(file);
  }

  /** Does something with the content as it is on disk now, and with the fight screen's own code. */
  async function build(act) {
    const [builder, content] = await Promise.all([import('./builder.js'), load()]);
    if (content.problems.length) {
      const [{ file, message }] = content.problems;
      throw new Refused(500, `Some content has problems, so nothing can be made or saved. The first is in ${file}: ${message}`);
    }
    try {
      return await act(builder, content);
    } catch (error) {
      // What the rules or the map don't allow is told in the same plain words as on the command line.
      throw error instanceof Refused || error.status || error instanceof TypeError || error instanceof RangeError || error instanceof ReferenceError || error.code ? error : new Refused(400, error.message);
    }
  }
  const character = (act) => build(async (_, content) => act(await import('./character-screen.js'), content));
  const creature = (act) => build(async (_, content) => act(await import('./creature-screen.js'), content));
  const map = (act) => build(async (_, content) => act(await import('./map-screen.js'), content));
  const picture = (id) => build((_, { maps }) => {
    const map = maps.get(id);
    if (!map?.picture) throw new Refused(404, 'There is no such picture.');
    return { file: pictureOf(map, contentRoot) };
  });

  const answers = {
    'GET /': () => ({ html: readFileSync(join(HOME, 'web/start.html')) }),
    // Browsers ask for this by themselves for a page that names no icon, such as a replay.
    'GET /favicon.ico': () => ({ file: { type: 'image/x-icon', data: '' } }),
    'GET /api/about': () => ({ program: 'arbanis-combat-simulator', home: HOME }),
    'GET /api/start': async () => ({
      version,
      setups: await savedFights(),
      results: listResults(results).slice(0, RESULTS_SHOWN).map(({ name, summary }) => ({ name, sentence: headline(summary) })),
      job,
    }),
    'GET /fight': () => ({ html: pageText('fight.html') }),
    'GET /character': () => ({ html: readFileSync(join(HOME, 'web/character.html')) }),
    'GET /api/parts': () => build((builder, content) => builder.partsOf(content)),
    'GET /api/fight': () => build((builder, content) => builder.changeFight(builder.newFight(), null, content)),
    'POST /api/fight': ({ setup, step }) => build((builder, content) => builder.changeFight(setup, step, content)),
    'POST /api/fight/save': (sent) => build((builder, content) => builder.saveFight(sent, content, contentRoot)),
    'POST /api/strategy/save': (sent) => build((builder, content) => builder.saveStrategy(sent, content, contentRoot)),
    'GET /api/character-parts': () => character((screen, content) => screen.partsOfCharacter(content)),
    'GET /api/character': () => character((screen, content) => screen.viewCharacter(screen.newCharacter(), {}, content)),
    'POST /api/character': ({ build: raw, carry, step }) => character((screen, content) => screen.changeCharacter(raw, carry, step, content)),
    'POST /api/character/save': (sent) => character((screen, content) => screen.saveCharacter(sent, content, contentRoot)),
    'GET /creature': () => ({ html: readFileSync(join(HOME, 'web/creature.html')) }),
    'GET /api/creature/templates': () => creature((screen, content) => screen.templatesFor(content)),
    'POST /api/creature': (sent) => creature((screen, content) => screen.readCreature(sent, content, contentRoot)),
    'POST /api/creature/fill': (sent) => creature((screen) => screen.fillIn(sent)),
    'POST /api/creature/save': (sent) => creature((screen, content) => screen.saveCreature(sent, content, contentRoot)),
    'GET /mark': () => ({ html: readFileSync(join(HOME, 'web/mark.html')) }),
    'GET /api/maps': () => map((screen, content) => screen.mapsToOpen(content)),
    'POST /api/map/save': (sent) => map((screen, content) => screen.saveMap(sent, content, contentRoot)),
    'GET /api/run': () => job ?? { state: 'none' },
    'POST /api/run': startRun,
    'POST /api/stop': () => {
      if (job?.state === 'running') job.stop();
      return {};
    },
  };

  /** Pages and data with a name at the end of the address. */
  const named = {
    replay: async (name) => ({ html: await replayOf(name) }),
    'api/fight': (id) => build((builder, content) => builder.openFight(id, content)),
    'api/character': (id) => character((screen, content) => screen.openCharacter(id, content)),
    'api/map': (id) => map((screen, content) => screen.openMap(id, content)),
    'map-picture': picture,
  };

  return createServer(async (request, response) => {
    const send = (status, type, body) => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(body);
    };
    try {
      refuseOthers(request);
      const { pathname } = new URL(request.url, `http://${ADDRESS}`);
      const [, kind, name] = (request.method === 'GET' && /^\/(replay|api\/fight|api\/character|api\/map|map-picture)\/([a-z0-9-]+)$/.exec(pathname)) || [];
      const act = kind ? () => named[kind](name) : answers[`${request.method} ${pathname}`];
      if (!act) throw new Refused(404, 'There is no such page.');
      const answer = await act(request.method === 'POST' ? await readBody(request, pathname === '/api/map/save' ? LONGEST_MAP : LONGEST) : undefined);
      if (answer.html) send(200, 'text/html; charset=utf-8', answer.html);
      else if (answer.file) send(200, answer.file.type, answer.file.data);
      else send(200, JSON_TYPE, JSON.stringify(answer));
    } catch (error) {
      send(error.status ?? 500, JSON_TYPE, JSON.stringify({ problem: error.message }));
    }
  });
}

/** Other websites that are open in the same browser can't use this server. */
function refuseOthers({ method, headers, socket }) {
  const own = [ADDRESS, 'localhost'].map((name) => `${name}:${socket.localPort}`);
  if (!own.includes(headers.host)) throw new Refused(403, 'This page is only for this computer.');
  if (method === 'GET') return;
  if (headers.origin && !own.some((name) => headers.origin === `http://${name}`)) throw new Refused(403, 'Another website asked for this.');
  if (headers['content-type'] !== 'application/json') throw new Refused(415, 'This has to be JSON.');
}

async function readBody(request, longest) {
  let text = '';
  for await (const part of request.setEncoding('utf8')) {
    text += part;
    if (text.length > longest) throw new Refused(413, 'That is too long.');
  }
  try {
    return Object(JSON.parse(text));
  } catch {
    throw new Refused(400, 'This has to be JSON.');
  }
}

/**
 * Starts the server, unless the same copy of the simulator is running already.
 * @param {{ results?: string, contentRoot?: string, port?: number }} [how]
 * @returns {Promise<{ url: string, server: import('node:http').Server | null }>} no server when it was running already
 */
export async function serve({ results = RESULTS, contentRoot, port = PORT } = {}) {
  mkdirSync(results, { recursive: true });
  const server = createStartServer({ results, contentRoot });
  for (const next of [...Array.from({ length: PORTS }, (_, i) => port + i), 0]) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(next, ADDRESS, () => {
          server.off('error', reject);
          resolve();
        });
      });
      return { url: `http://${ADDRESS}:${server.address().port}/`, server };
    } catch (error) {
      // Windows keeps some ports for itself, and says EACCES then.
      if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
      const url = `http://${ADDRESS}:${next}/`;
      if (await isSameCopy(url)) return { url, server: null };
    }
  }
  throw new Error('No free port was found.');
}

async function isSameCopy(url) {
  try {
    const about = await (await fetch(`${url}api/about`, { signal: AbortSignal.timeout(2000) })).json();
    return about.program === 'arbanis-combat-simulator' && about.home === HOME;
  } catch {
    return false;
  }
}
