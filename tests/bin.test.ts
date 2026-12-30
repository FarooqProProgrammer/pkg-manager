import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { runRemove } from '../src/commands/remove.js';
import { installProject } from '../src/install/engine.js';
import { windowsShims } from '../src/link/bin.js';
import { matchesPlatform } from '../src/platform.js';
import { startRegistry, type FakeVersion } from './helpers/registry.js';

const run = promisify(execFile);
const ENV = ['PKGM_HOME', 'YARN_CACHE_FOLDER', 'NPM_CONFIG_CACHE', 'npm_config_registry'] as const;
const unix = process.platform === 'win32' ? it.skip : it;

const script = (body: string) => `#!/usr/bin/env node\n${body}\n`;
const other = process.platform === 'linux' ? 'darwin' : 'linux';

const REGISTRY: Record<string, Record<string, FakeVersion>> = {
  compiler: {
    '1.0.0': {
      manifest: { bin: { cc: 'bin/cc.js', ccserver: './bin/cc.js' } },
      files: { 'bin/cc.js': script("console.log('cc ran ' + process.argv.slice(2).join(' '))") },
    },
  },
  '@s/tool': {
    '1.0.0': { manifest: { bin: 'cli.js' }, files: { 'cli.js': script("console.log('tool ran')") } },
  },
  clash: {
    '1.0.0': { manifest: { bin: { cc: 'x.js' } }, files: { 'x.js': script("console.log('clash')") } },
  },
  evil: {
    '1.0.0': {
      manifest: { bin: { '../escaped': 'x.js', out: '../../../../package.json', ok: 'x.js' } },
      files: { 'x.js': script('') },
    },
  },
  bundler: {
    '1.0.0': {
      manifest: {
        bin: { bundle: 'cli.js' },
        dependencies: { 'native-here': '1.0.0' },
        optionalDependencies: { 'native-here': '1.0.0', 'native-other': '1.0.0', gone: '1.0.0' },
      },
      files: { 'cli.js': script("console.log(require('native-here'))") },
    },
  },
  'native-here': {
    '1.0.0': {
      manifest: { os: [process.platform], cpu: [process.arch] },
      files: { 'index.js': "module.exports = 'native ok';" },
    },
  },
  'native-other': { '1.0.0': { manifest: { os: [other] } } },
};

describe('commands in node_modules/.bin', () => {
  const previous = ENV.map((key) => process.env[key]);
  let tmp: string;
  let project: string;
  let server: http.Server;
  let requests: string[];

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgm-bin-'));
    for (const key of ENV) {
      process.env[key] = path.join(tmp, key);
      fs.mkdirSync(path.join(tmp, key));
    }
    project = path.join(tmp, 'project');
    fs.mkdirSync(project);
    const registry = await startRegistry(tmp, REGISTRY);
    ({ server, requests } = registry);
    process.env.npm_config_registry = registry.url;
  });

  afterEach(() => {
    server.close();
    ENV.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function install(...names: string[]): Promise<void> {
    const dependencies = Object.fromEntries(names.map((name) => [name, '1.0.0']));
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ dependencies }));
    await installProject({ cwd: project });
  }

  const binDir = () => path.join(project, 'node_modules', '.bin');
  const commands = () => fs.readdirSync(binDir()).sort();
  const exec = async (name: string, ...args: string[]) =>
    (await run(path.join(binDir(), name), args, { cwd: project })).stdout.trim();

  unix('runs object and string bins', async () => {
    await install('compiler', '@s/tool');
    expect(commands()).toEqual(['cc', 'ccserver', 'tool']);
    expect(await exec('cc', '--version')).toBe('cc ran --version');
    expect(await exec('tool')).toBe('tool ran');
  });

  unix('prefers the package named like the command, else the first by name', async () => {
    await install('compiler', 'clash');
    expect(await exec('cc')).toBe('clash');
  });

  unix('drops commands of removed packages but keeps other files', async () => {
    await install('compiler', '@s/tool');
    fs.writeFileSync(path.join(binDir(), 'mine'), 'keep');
    await runRemove(project, ['compiler']);
    expect(commands()).toEqual(['mine', 'tool']);
  });

  unix('ignores names and targets that leave their folder', async () => {
    await install('evil');
    expect(commands()).toEqual(['ok']);
    expect(fs.existsSync(path.join(project, 'node_modules', 'escaped'))).toBe(false);
  });

  unix('installs only the optional binaries for this platform', async () => {
    await install('bundler');
    expect(await exec('bundle')).toBe('native ok');
    expect(requests).not.toContain('t/native-other-1.0.0.tgz');
    const lock = JSON.parse(fs.readFileSync(path.join(project, 'pkgm-lock.json'), 'utf8'));
    expect(Object.keys(lock.packages)).toContain('native-other@1.0.0');
  });

  unix('refreshes a lockfile entry that has no optional dependencies recorded', async () => {
    await install('bundler');
    const file = path.join(project, 'pkgm-lock.json');
    const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entry = lock.packages['bundler@1.0.0'];
    delete entry.optionalDependencies;
    entry.dependencies = {};
    fs.writeFileSync(file, JSON.stringify(lock));
    fs.rmSync(path.join(project, 'node_modules'), { recursive: true });
    await installProject({ cwd: project });
    expect(await exec('bundle')).toBe('native ok');
  });

  it('matches os, cpu and libc lists', () => {
    const linux = { platform: 'linux', arch: 'x64', libc: 'glibc' };
    expect(matchesPlatform({}, linux)).toBe(true);
    expect(matchesPlatform({ os: ['linux'], cpu: ['x64'], libc: ['glibc'] }, linux)).toBe(true);
    expect(matchesPlatform({ os: ['darwin'] }, linux)).toBe(false);
    expect(matchesPlatform({ os: ['!win32'] }, linux)).toBe(true);
    expect(matchesPlatform({ cpu: ['!x64'] }, linux)).toBe(false);
    expect(matchesPlatform({ libc: ['musl'] }, linux)).toBe(false);
    expect(matchesPlatform({ libc: ['musl'] }, { platform: 'win32', arch: 'x64' })).toBe(true);
  });

  it('writes Windows shims and refuses paths that would break out of them', () => {
    const shims = windowsShims('..\\tsc\\bin\\tsc', '#!/usr/bin/env node');
    expect(shims!.cmd).toContain('"node" "%~dp0\\..\\tsc\\bin\\tsc" %*');
    expect(shims!.sh).toContain('exec "node" "$basedir/../tsc/bin/tsc" "$@"');
    expect(windowsShims('..\\a"b', '#!/usr/bin/env node')).toBeNull();
    expect(windowsShims('..\\$(x)', '#!/usr/bin/env node')).toBeNull();
    expect(windowsShims('..\\x', '#!/bin/a&b')!.cmd).not.toContain('a&b');
  });
});
