import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { installProject } from '../src/install/engine.js';
import { applyAdd, planAdd } from '../src/install/plan-add.js';
import { buildPreview, renderPreview } from '../src/install/preview.js';
import { fetchAdvisories } from '../src/resolve/advisories.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

const CLI = path.resolve('dist/cli.js');
const published = '2020-01-01T00:00:00.000Z';
const one = (manifest: Record<string, unknown> = {}) => ({ '1.0.0': { published, manifest } });

describe('add preview: review findings', () => {
  let box: ReturnType<typeof createSandbox>;
  let servers: http.Server[];

  async function serve(
    packages: Parameters<typeof startRegistry>[1],
    options: Parameters<typeof startRegistry>[2] = {},
  ): Promise<void> {
    const registry = await startRegistry(box.tmp, packages, options);
    servers.push(registry.server);
    process.env.npm_config_registry = registry.url;
  }

  beforeEach(() => {
    box = createSandbox();
    servers = [];
  });

  afterEach(() => {
    servers.forEach((server) => server.close());
    box.dispose();
  });

  const file = (name: string) => path.join(box.project, name);
  const setPackage = (json: object) => fs.writeFileSync(file('package.json'), JSON.stringify(json));
  const packageJson = () => JSON.parse(fs.readFileSync(file('package.json'), 'utf8'));
  const installed = (name: string) =>
    JSON.parse(fs.readFileSync(file(`node_modules/${name}/package.json`), 'utf8')).version;
  const preview = async (spec: string) => buildPreview(await planAdd(box.project, [spec]));

  const advisory = (vulnerable_versions: string) => ({
    advisories: { x: [{ severity: 'critical', title: 't', url: 'u', vulnerable_versions }] },
  });

  it('matches advisories against prereleases', async () => {
    await serve({}, advisory('<2.0.0'));
    expect(await fetchAdvisories({ x: ['1.0.0-beta.1'] })).toHaveLength(1);
  });

  it('cannot check a range it cannot read', async () => {
    await serve({}, advisory('garbage'));
    expect(await fetchAdvisories({ x: ['1.0.0'] })).toBeNull();
  });

  it('counts dependencies that are not locked yet as new', async () => {
    await serve({ old: one({ scripts: { postinstall: 'x' } }), app: one() });
    setPackage({ dependencies: { old: '^1.0.0' } });
    const report = await preview('app');
    expect(report.newPackages).toBe(2);
    expect(report.installScripts).toHaveLength(1);
  });

  it('does not count locked dependencies as new', async () => {
    await serve({ old: one(), app: one() });
    setPackage({ dependencies: { old: '^1.0.0' } });
    await installProject({ cwd: box.project });
    expect((await preview('app')).newPackages).toBe(1);
  });

  it('does not install a skipped optional package that comes back', async () => {
    const e = one({ optionalDependencies: { opt: '1.0.0' } });
    await serve({ e });
    const plan = await planAdd(box.project, ['e']);
    expect(renderPreview(await buildPreview(plan))).toContain('Metadata: could not check 1 package');
    await serve({ e, opt: one() });
    await applyAdd(plan);
    expect(fs.existsSync(file('node_modules/.pkgm/opt@1.0.0'))).toBe(false);
  });

  it('moves a package out of the other dependency fields', async () => {
    await serve({ foo: { '1.0.0': { published }, '2.0.0': { published } } });
    setPackage({ devDependencies: { foo: '^1.0.0' } });
    const plan = await planAdd(box.project, ['foo@2.0.0']);
    expect((await buildPreview(plan)).newPackages).toBe(1);
    await applyAdd(plan);
    expect(installed('foo')).toBe('2.0.0');
    expect(packageJson().dependencies).toEqual({ foo: '^2.0.0' });
    expect(packageJson().devDependencies).toEqual({});
  });

  it('can replace a range that no version satisfies', async () => {
    await serve({ fix: one() });
    setPackage({ dependencies: { fix: '^99.0.0' } });
    await applyAdd(await planAdd(box.project, ['fix@1.0.0']));
    expect(installed('fix')).toBe('1.0.0');
  });

  it('handles a dependency named like an object property', async () => {
    await serve({ constructor: one() });
    expect((await preview('constructor')).newPackages).toBe(1);
  });

  it('ignores a size that is not a number', async () => {
    await serve({ s: { '1.0.0': { published, unpackedSize: '5' as unknown as number } } });
    expect(await preview('s')).toMatchObject({ unpackedBytes: 0, sizeUnknown: 1 });
  });

  (fs.existsSync(CLI) ? it : it.skip)('keeps control characters out of errors', async () => {
    await serve({ bad: one({ dependencies: { bad: '\u001b[2J\u202eevil' } }) });
    const run = promisify(execFile)(process.execPath, [CLI, 'add', 'bad', '--preview'], {
      cwd: box.project,
      env: { ...process.env }, // jest keeps its own copy; the child must see it
    });
    const { stderr } = await run.then(
      () => ({ stderr: 'did not fail' }),
      (err: { stderr: string }) => err,
    );
    expect(stderr).toContain('[2Jevil');
    expect(stderr).not.toMatch(/[\u001b\u202e]/);
  });
});
