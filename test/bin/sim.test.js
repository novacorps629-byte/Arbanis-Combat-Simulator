import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const simPath = fileURLToPath(new URL('../../bin/sim.js', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const sim = (...args) => spawnSync(process.execPath, [simPath, ...args], { encoding: 'utf8' });

test('sim --version prints the version from package.json', () => {
  const { status, stdout } = sim('--version');
  assert.equal(status, 0);
  assert.equal(stdout.trim(), version);
});

test('sim with no command prints the help', () => {
  const { status, stdout } = sim();
  assert.equal(status, 0);
  assert.match(stdout, /--help/);
});

test('an unknown command fails and says so', () => {
  const { status, stderr } = sim('juggle');
  assert.equal(status, 1);
  assert.match(stderr, /no "juggle" command/);
});

test('import-map brings in a map from the marking page, and only replaces one when told to', () => {
  const root = mkdtempSync(join(tmpdir(), 'sim-marked-'));
  try {
    // A copy, because import-map writes in its own folder.
    for (const name of ['bin', 'src', 'package.json']) cpSync(fileURLToPath(new URL(`../../${name}`, import.meta.url)), join(root, name), { recursive: true });
    symlinkSync(fileURLToPath(new URL('../../engine', import.meta.url)), join(root, 'engine'), 'junction');
    const maps = join(root, 'content/maps');
    mkdirSync(maps, { recursive: true });
    const bring = (light, ...more) => {
      const file = join(root, 'old-barn (1).json');
      writeFileSync(file, JSON.stringify({
        id: 'old-barn', name: 'Old Barn', type: 'map', size: [4, 4], light,
        picture: { file: 'old-barn.jpg', pixelsPerSquare: 50, offset: [0, 0], data: 'data:image/jpeg;base64,/9j/' },
      }));
      return spawnSync(process.execPath, [join(root, 'bin/sim.js'), 'import-map', file, ...more], { encoding: 'utf8' });
    };
    const saved = () => JSON.parse(readFileSync(join(maps, 'old-barn.json'), 'utf8'));
    assert.equal(bring('bright').status, 0);
    assert.deepEqual(saved().picture, { file: 'old-barn.jpg', pixelsPerSquare: 50, offset: [0, 0] });
    assert.ok(existsSync(join(maps, 'old-barn.jpg')));
    const again = bring('dim');
    assert.equal(again.status, 1);
    assert.match(again.stderr, /--replace/);
    assert.equal(saved().light, 'bright');
    assert.equal(bring('dim', '--replace').status, 0);
    assert.equal(saved().light, 'dim');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
