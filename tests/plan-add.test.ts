import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { applyAdd, planAdd } from '../src/install/plan-add.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

const app = { manifest: { dependencies: { leaf: '^1.0.0' } } };
const REGISTRY = { app: { '1.0.0': app }, leaf: { '1.0.0': {} }, base: { '1.0.0': {} } };

describe('planning an add', () => {
  let box: ReturnType<typeof createSandbox>;
  let servers: http.Server[];

  async function serve(packages: Parameters<typeof startRegistry>[1]): Promise<void> {
    const registry = await startRegistry(box.tmp, packages);
    servers.push(registry.server);
    process.env.npm_config_registry = registry.url;
  }

  beforeEach(async () => {
    box = createSandbox();
    servers = [];
    await serve(REGISTRY);
  });

  afterEach(() => {
    servers.forEach((server) => server.close());
    box.dispose();
  });

  const file = (name: string) => path.join(box.project, name);
  const read = (name: string) => fs.readFileSync(file(name), 'utf8');

  it('planning writes nothing', async () => {
    const before = read('package.json');
    await planAdd(box.project, ['app']);
    expect(read('package.json')).toBe(before);
    expect(fs.existsSync(file('pkgm-lock.json'))).toBe(false);
    expect(fs.existsSync(file('node_modules'))).toBe(false);
    expect(fs.existsSync(path.join(process.env.PKGM_HOME!, 'store'))).toBe(false);
  });

  it('applies the planned versions after a newer one is published', async () => {
    const plan = await planAdd(box.project, ['app']);
    await serve({
      app: { '1.0.0': app, '1.1.0': app },
      leaf: { '1.0.0': {}, '1.1.0': {} },
    });
    await applyAdd(plan);
    const packages = Object.keys(JSON.parse(read('pkgm-lock.json')).packages).sort();
    expect(packages).toEqual(['app@1.0.0', 'leaf@1.0.0']);
  });

  it('does not count existing dependencies as new', async () => {
    fs.writeFileSync(file('package.json'), '{"dependencies":{"base":"1.0.0"}}');
    const plan = await planAdd(box.project, ['app']);
    const had = new Set(plan.before.packages.map((p) => p.name));
    const added = plan.after.packages.map((p) => p.name).filter((n) => !had.has(n));
    expect(added.sort()).toEqual(['app', 'leaf']);
  });

  it('stops on an unreadable lockfile', async () => {
    fs.writeFileSync(file('pkgm-lock.json'), '{');
    await expect(planAdd(box.project, ['app'])).rejects.toThrow('Cannot read pkgm-lock.json');
  });

  it('keeps an edit made while waiting', async () => {
    const plan = await planAdd(box.project, ['app']);
    fs.writeFileSync(file('package.json'), '{"name":"edited"}');
    await expect(applyAdd(plan)).rejects.toThrow('package.json changed');
    expect(read('package.json')).toBe('{"name":"edited"}');
  });
});
