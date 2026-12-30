import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { runRemove } from '../src/commands/remove.js';
import { addPackage, installProject } from '../src/install/engine.js';
import { startRegistry } from './helpers/registry.js';

const run = promisify(execFile);
const ENV = ['PKGM_HOME', 'YARN_CACHE_FOLDER', 'NPM_CONFIG_CACHE', 'npm_config_registry'] as const;

// Every package exports its own id followed by what each dependency exports.
const REGISTRY: Record<string, Record<string, Record<string, string>>> = {
  leaf: { '1.0.0': {}, '2.0.0': {} },
  'app-a': { '1.0.0': { leaf: '^1.0.0' } },
  'app-b': { '1.0.0': { leaf: '^2.0.0' } },
  '@s/top': { '1.0.0': { '@s/low': '1.0.0' } },
  '@s/low': { '1.0.0': {} },
  ping: { '1.0.0': { pong: '1.0.0' } },
  pong: { '1.0.0': { ping: '1.0.0' } },
};

describe('isolated node_modules', () => {
  const previous = ENV.map((key) => process.env[key]);
  let tmp: string;
  let project: string;
  let server: http.Server;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgm-layout-'));
    for (const key of ENV) {
      process.env[key] = path.join(tmp, key);
      fs.mkdirSync(path.join(tmp, key));
    }
    project = path.join(tmp, 'project');
    fs.mkdirSync(project);

    const packages = Object.fromEntries(
      Object.entries(REGISTRY).map(([name, versions]) => [
        name,
        Object.fromEntries(
          Object.entries(versions).map(([version, dependencies]) => {
            const required = Object.keys(dependencies).map((dep) => `require('${dep}').id`);
            const index =
              `exports.id = '${name}@${version}';\n` +
              `exports.deps = () => [${required.join(',')}];\n`;
            return [version, { manifest: { dependencies }, files: { 'index.js': index } }];
          }),
        ),
      ]),
    );
    const registry = await startRegistry(tmp, packages);
    server = registry.server;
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

  function setDeps(dependencies: object, devDependencies: object = {}): void {
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({ dependencies, devDependencies }),
    );
  }

  async function node(expression: string): Promise<unknown> {
    const code = `process.stdout.write(JSON.stringify(${expression}))`;
    const { stdout } = await run(process.execPath, ['-e', code], { cwd: project });
    return JSON.parse(stdout);
  }

  const lock = () => JSON.parse(fs.readFileSync(path.join(project, 'pkgm-lock.json'), 'utf8'));
  const rootEntries = () => fs.readdirSync(path.join(project, 'node_modules')).sort();

  it('lets a package load its dependency, and links only direct ones at the root', async () => {
    setDeps({ 'app-a': '^1.0.0' });
    await installProject({ cwd: project });
    expect(await node("require('app-a').deps()")).toEqual(['leaf@1.0.0']);
    expect(rootEntries()).toEqual(['.pkgm', 'app-a']);
  });

  it('gives each dependent its own version', async () => {
    setDeps({ 'app-a': '1.0.0', 'app-b': '1.0.0' });
    await installProject({ cwd: project });
    expect(await node("[require('app-a').deps(), require('app-b').deps()]")).toEqual([
      ['leaf@1.0.0'],
      ['leaf@2.0.0'],
    ]);
  });

  it('handles scoped packages and cycles', async () => {
    setDeps({ '@s/top': '1.0.0', ping: '1.0.0' });
    await installProject({ cwd: project });
    expect(await node("[require('@s/top').deps(), require('ping').deps()]")).toEqual([
      ['@s/low@1.0.0'],
      ['pong@1.0.0'],
    ]);
  });

  it('follows a changed range in package.json', async () => {
    setDeps({ leaf: '^1.0.0' });
    await installProject({ cwd: project });
    setDeps({ leaf: '^2.0.0' });
    await installProject({ cwd: project });
    expect(await node("require('leaf').id")).toBe('leaf@2.0.0');
    expect(Object.keys(lock().packages)).toEqual(['leaf@2.0.0']);
  });

  it('reinstalls from the lockfile and store without the registry', async () => {
    setDeps({ 'app-a': '^1.0.0' });
    await installProject({ cwd: project });
    server.close();
    fs.rmSync(path.join(project, 'node_modules'), { recursive: true });
    await installProject({ cwd: project });
    expect(await node("require('app-a').deps()")).toEqual(['leaf@1.0.0']);
  });

  it('keeps the versions of a v1 lockfile', async () => {
    setDeps({ leaf: '*' });
    await installProject({ cwd: project });
    const newest = lock().packages['leaf@2.0.0'];
    setDeps({ leaf: '1.0.0' });
    await installProject({ cwd: project });
    const oldest = lock().packages['leaf@1.0.0'];
    expect(newest).toBeDefined();
    fs.writeFileSync(
      path.join(project, 'pkgm-lock.json'),
      JSON.stringify({ lockfileVersion: 1, packages: { leaf: oldest } }),
    );
    setDeps({ leaf: '*' });
    await installProject({ cwd: project });
    expect(await node("require('leaf').id")).toBe('leaf@1.0.0');
    expect(lock().lockfileVersion).toBe(2);
  });

  it('installs the exact version given to add', async () => {
    setDeps({});
    await addPackage(project, 'leaf@1.0.0');
    expect(await node("require('leaf').id")).toBe('leaf@1.0.0');
  });

  it('removes links left by the old flat layout but nothing else', async () => {
    const nm = path.join(project, 'node_modules');
    const stored = path.join(process.env.PKGM_HOME!, 'store', 'old');
    fs.mkdirSync(stored, { recursive: true });
    fs.mkdirSync(path.join(nm, 'own-folder'), { recursive: true });
    fs.symlinkSync(stored, path.join(nm, 'stale'), 'junction');
    fs.symlinkSync(tmp, path.join(nm, 'linked-by-user'), 'junction');
    setDeps({ leaf: '1.0.0' });
    await installProject({ cwd: project });
    expect(rootEntries()).toEqual(['.pkgm', 'leaf', 'linked-by-user', 'own-folder']);
  });

  it('remove keeps a package that another one still needs', async () => {
    setDeps({ 'app-a': '1.0.0', leaf: '^1.0.0' });
    await installProject({ cwd: project });
    await runRemove(project, ['leaf']);
    expect(await node("require('app-a').deps()")).toEqual(['leaf@1.0.0']);
    expect(Object.keys(lock().packages).sort()).toEqual(['app-a@1.0.0', 'leaf@1.0.0']);
    expect(rootEntries()).toEqual(['.pkgm', 'app-a']);
  });

  it('keeps dev entries in the lockfile on a production install', async () => {
    setDeps({ 'app-a': '1.0.0' }, { 'app-b': '1.0.0' });
    await installProject({ cwd: project });
    await installProject({ cwd: project, production: true });
    expect(Object.keys(lock().packages)).toContain('app-b@1.0.0');
    expect(rootEntries()).toEqual(['.pkgm', 'app-a']);
  });

  it('rejects a lockfile version that is not a version', async () => {
    setDeps({ leaf: '1.0.0' });
    fs.writeFileSync(
      path.join(project, 'pkgm-lock.json'),
      JSON.stringify({
        lockfileVersion: 2,
        specifiers: { 'leaf@1.0.0': 'leaf@../../..' },
        packages: { 'leaf@../../..': { version: '../../..', resolved: '', integrity: 'sha512-x' } },
      }),
    );
    await expect(installProject({ cwd: project })).rejects.toThrow('Invalid version');
  });
});
