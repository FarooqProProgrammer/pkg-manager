import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeNpmCache } from '../src/cache/npm.js';
import { probeYarnCache } from '../src/cache/yarn.js';

describe('cache probes', () => {
  let tmp: string;
  const prevNpm = process.env.NPM_CONFIG_CACHE;
  const prevYarn = process.env.YARN_CACHE_FOLDER;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgm-probe-'));
  });

  afterEach(() => {
    if (prevNpm === undefined) delete process.env.NPM_CONFIG_CACHE;
    else process.env.NPM_CONFIG_CACHE = prevNpm;
    if (prevYarn === undefined) delete process.env.YARN_CACHE_FOLDER;
    else process.env.YARN_CACHE_FOLDER = prevYarn;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('finds npm cacache content by integrity', () => {
    const hash = Buffer.alloc(64, 7);
    const integrity = `sha512-${hash.toString('base64')}`;
    const hex = hash.toString('hex');
    const cache = path.join(tmp, 'npm-cache');
    const file = path.join(
      cache,
      '_cacache',
      'content-v2',
      'sha512',
      hex.slice(0, 2),
      hex.slice(2, 4),
      hex.slice(4),
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'fake-tarball');
    process.env.NPM_CONFIG_CACHE = cache;

    const hit = probeNpmCache(integrity);
    expect(hit).not.toBeNull();
    expect(hit?.source).toBe('npm');
    expect(hit?.path).toBe(file);
  });

  it('finds yarn classic tarball by name and version', () => {
    const cache = path.join(tmp, 'yarn-cache', 'v6');
    fs.mkdirSync(cache, { recursive: true });
    const file = path.join(cache, 'lodash-4.17.21.tgz');
    fs.writeFileSync(file, 'fake');
    process.env.YARN_CACHE_FOLDER = path.join(tmp, 'yarn-cache');

    const hit = probeYarnCache('lodash', '4.17.21');
    expect(hit).not.toBeNull();
    expect(hit?.source).toBe('yarn');
    expect(hit?.path).toBe(file);
  });
});
