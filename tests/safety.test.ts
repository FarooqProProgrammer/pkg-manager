import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';
import { probeCaches } from '../src/cache/probe.js';
import { probeYarnCache } from '../src/cache/yarn.js';
import { runRemove } from '../src/commands/remove.js';
import { installProject } from '../src/install/engine.js';
import { linkRoot } from '../src/link/hardlink.js';
import { hasPackage, importTarball } from '../src/store/cas.js';

const ENV = ['PKGM_HOME', 'YARN_CACHE_FOLDER', 'NPM_CONFIG_CACHE', 'PNPM_STORE_PATH', 'npm_config_registry'] as const;

describe('safety', () => {
  const previous = ENV.map((key) => process.env[key]);
  let tmp: string;
  let project: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgm-safety-'));
    for (const key of ENV) {
      process.env[key] = path.join(tmp, key);
      fs.mkdirSync(path.join(tmp, key));
    }
    project = path.join(tmp, 'project');
    fs.mkdirSync(path.join(project, 'node_modules', 'kept'), { recursive: true });
    fs.writeFileSync(path.join(project, 'package.json'), '{"dependencies":{"kept":"1.0.0"}}');
  });

  afterEach(() => {
    ENV.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function makeTarball(name: string): Promise<{ file: string; integrity: string }> {
    const root = fs.mkdtempSync(path.join(tmp, 'src-'));
    fs.mkdirSync(path.join(root, 'package'));
    fs.writeFileSync(
      path.join(root, 'package', 'package.json'),
      JSON.stringify({ name, version: '1.0.0' }),
    );
    const file = path.join(root, 'pkg.tgz');
    await tar.c({ gzip: true, file, cwd: root }, ['package']);
    const hash = crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
    return { file, integrity: `sha512-${hash}` };
  }

  it.each(['..', '.', '', '../x', 'a/b', '@scope', '@scope/..', '.bin', 'a\\..\\..'])(
    'remove rejects %j and changes nothing',
    async (name) => {
      const before = fs.readFileSync(path.join(project, 'package.json'), 'utf8');
      await expect(runRemove(project, ['kept', name])).rejects.toThrow('Invalid package name');
      expect(fs.readFileSync(path.join(project, 'package.json'), 'utf8')).toBe(before);
      expect(fs.existsSync(path.join(project, 'node_modules', 'kept'))).toBe(true);
    },
  );

  it('link rejects a name that leaves node_modules', async () => {
    const nm = path.join(project, 'node_modules');
    await expect(linkRoot(nm, '..', 'kept@1.0.0')).rejects.toThrow('Invalid package name');
    expect(fs.existsSync(path.join(project, 'package.json'))).toBe(true);
  });

  it('does not store a tarball that fails its integrity check', async () => {
    const wanted = await makeTarball('react');
    const other = await makeTarball('react-dom');
    await expect(importTarball(other.file, wanted.integrity)).rejects.toThrow('Integrity mismatch');
    expect(hasPackage(wanted.integrity)).toBe(false);
  });

  it('matches yarn cache files by exact name only', () => {
    fs.writeFileSync(path.join(process.env.YARN_CACHE_FOLDER!, 'react-dom-1.0.0.tgz'), 'x');
    expect(probeYarnCache('react', '1.0.0')).toBeNull();
  });

  it('ignores extracted pnpm directories, which cannot be verified', () => {
    const dir = path.join(process.env.PNPM_STORE_PATH!, 'react@1.0.0', 'node_modules', 'react');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    expect(probeCaches('react', '1.0.0', 'sha512-none')).toBeNull();
  });

  it('downloads the package when the cached file is wrong', async () => {
    const wanted = await makeTarball('react');
    const other = await makeTarball('react-dom');
    fs.writeFileSync(path.join(project, 'package.json'), '{"dependencies":{"react":"1.0.0"}}');
    // Right file name, wrong content. The download comes from a local server.
    fs.copyFileSync(other.file, path.join(process.env.YARN_CACHE_FOLDER!, 'react-1.0.0.tgz'));
    const server = http.createServer((_req, res) => res.end(fs.readFileSync(wanted.file)));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    process.env.npm_config_registry = `http://127.0.0.1:${port}`;
    fs.writeFileSync(
      path.join(project, 'pkgm-lock.json'),
      JSON.stringify({
        lockfileVersion: 1,
        packages: {
          react: {
            version: '1.0.0',
            resolved: `http://127.0.0.1:${port}/react.tgz`,
            integrity: wanted.integrity,
          },
        },
      }),
    );

    try {
      const report = await installProject({ cwd: project });
      expect(report.downloaded).toEqual(['react@1.0.0']);
      const installed = path.join(project, 'node_modules', 'react', 'package.json');
      expect(JSON.parse(fs.readFileSync(installed, 'utf8')).name).toBe('react');
    } finally {
      server.close();
    }
  });
});
