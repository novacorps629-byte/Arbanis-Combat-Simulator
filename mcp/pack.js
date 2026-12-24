// Makes the one-file installer for Claude desktop: an .mcpb file, which is a zip with the whole
// simulator in it and a manifest.json that says how to start it.
//
//   npm run mcp:pack                 with everything
//   npm run mcp:pack -- --srd-only   without Allen's own material, for a tool that shouldn't read it

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContent } from '../src/run/content.js';
import { createTools } from './tools.js';
import { zip } from './zip.js';

const HOME = fileURLToPath(new URL('../', import.meta.url));
/** Of a package, only what runs: no types, no source maps and no second copy for older programs. */
const RUNS = /(?:\.m?js|\.json|(?:^|\/)(?:LICENSE|LICENCE|NOTICE)[^/]*)$/i;
const PACKAGES = {
  engine: ['zod', 'yaml'],
  mcp: ['zod', '@modelcontextprotocol/server', '@modelcontextprotocol/core', '@opentelemetry/api'],
};

/**
 * Every file of the installer, by name.
 * @param {{ srdOnly?: boolean }} [what]
 * @returns {Promise<Map<string, Buffer>>}
 */
export async function installerFiles({ srdOnly = false } = {}) {
  const files = new Map();
  const take = (name, isWanted = () => true) => {
    if (!existsSync(join(HOME, name))) throw new Error(`${name} is missing. Run "npm run engine:install", "npm run engine:build" and "npm run mcp:install" first.`);
    const inside = readdirSync(join(HOME, name), { withFileTypes: true });
    for (const entry of inside) {
      const path = `${name}/${entry.name}`;
      if (entry.isDirectory()) take(path, isWanted);
      else if (entry.name !== '.gitkeep' && isWanted(path)) files.set(path, readFileSync(join(HOME, path)));
    }
  };
  const one = (name) => files.set(name, readFileSync(join(HOME, name)));

  one('package.json');
  take('src');
  ['mcp/server.js', 'mcp/tools.js', 'mcp/package.json'].forEach(one);
  take('engine/dist', (path) => /^engine\/dist\/[^/]+\.js$/.test(path));
  ['engine/dist/srd-5.2.1.json', 'engine/package.json', 'engine/LICENSE', 'engine/DATA-SOURCES.md'].forEach(one);
  for (const [folder, names] of Object.entries(PACKAGES)) {
    for (const name of names) take(`${folder}/node_modules/${name}`, (path) => RUNS.test(path));
  }
  take('content', (path) => !srdOnly || !path.startsWith('content/arbanis/'));
  take('setups', (path) => !srdOnly || sourceOf(path) === 'quick fight');
  take('profiles', (path) => !srdOnly || sourceOf(path) === 'the simulator');
  if (srdOnly) await leaveOutBroken(files);
  files.set('manifest.json', Buffer.from(`${JSON.stringify(manifest(srdOnly), null, 2)}\n`));
  return files;
}

const sourceOf = (path) => JSON.parse(readFileSync(join(HOME, path), 'utf8')).source;

/** Without Allen's material some fights have nobody to play them. The checker finds those. */
async function leaveOutBroken(files) {
  const folder = mkdtempSync(join(tmpdir(), 'arbanis-pack-'));
  try {
    for (const [name, data] of files) {
      if (!/^(?:content|setups|profiles)\//.test(name)) continue;
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), data);
    }
    // Leaving out a fight can break a day that has it, so look again until nothing is wrong.
    for (;;) {
      const { problems } = await loadContent(folder);
      if (!problems.length) return;
      for (const { file, message } of problems) {
        if (!/^(?:setups|profiles)\//.test(file)) throw new Error(`${file}: ${message}`);
        files.delete(file);
        rmSync(join(folder, file), { force: true });
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function manifest(srdOnly) {
  const { version, description } = JSON.parse(readFileSync(join(HOME, 'package.json'), 'utf8'));
  return {
    manifest_version: '0.3',
    name: 'arbanis-combat-simulator',
    display_name: `Arbanis Combat Simulator${srdOnly ? ' (SRD only)' : ''}`,
    version,
    description,
    long_description: 'Lets Claude play your saved fights, answer questions about them and compare results. Everything runs on this computer, without the internet. '
      + 'Claude sees what these tools answer: names, numbers and logs of the fights.',
    author: { name: 'Allen' },
    license: 'UNLICENSED',
    server: {
      type: 'node',
      entry_point: 'mcp/server.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/mcp/server.js'],
        // Results stay outside the extension, because an update replaces everything in it. The two kinds
        // are kept apart, so that the one without Allen's material can't read the other's results.
        env: {
          ARBANIS_RESULTS: `\${HOME}/Arbanis Simulator/results${srdOnly ? '-srd' : ''}`,
          ...(srdOnly ? {} : { ARBANIS_FOLDER: '${user_config.folder}' }),
        },
      },
    },
    tools: Object.entries(createTools().tools).map(([name, { title }]) => ({ name, description: title })),
    ...(srdOnly ? {} : {
      user_config: {
        folder: {
          type: 'directory',
          title: 'Simulator folder (optional)',
          description: 'Leave this empty to use the fights in this extension. Choose your own copy of the simulator to use its saved fights and results instead.',
          required: false,
        },
      },
    }),
    compatibility: { platforms: ['win32', 'darwin', 'linux'], runtimes: { node: '>=22' } },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const srdOnly = process.argv.includes('--srd-only');
  try {
    const files = await installerFiles({ srdOnly });
    const { version } = JSON.parse(files.get('manifest.json'));
    const folder = join(HOME, 'mcp/dist');
    const to = join(folder, `arbanis-combat-simulator${srdOnly ? '-srd-only' : ''}-${version}.mcpb`);
    mkdirSync(folder, { recursive: true });
    const packed = zip(files);
    writeFileSync(to, packed);
    console.log(`The installer is ready: ${to} (${files.size} files, ${(packed.length / 1e6).toFixed(1)} MB).`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
