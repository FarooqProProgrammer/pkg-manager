import type http from 'node:http';
import { buildPreview, renderPreview } from '../src/install/preview.js';
import { applyAdd, planAdd } from '../src/install/plan-add.js';
import { createUi } from '../src/ui/terminal.js';
import { importDirectory } from '../src/store/cas.js';
import { startRegistry, type FakeVersion } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';
import fs from 'node:fs';
import path from 'node:path';

const OLD = '2020-01-01T00:00:00.000Z';
const version = (extra: FakeVersion = {}): Record<string, FakeVersion> => ({
  '1.0.0': { published: OLD, unpackedSize: 10, ...extra },
});
const app = (extra: FakeVersion = {}) =>
  version({
    unpackedSize: 100,
    ...extra,
    manifest: { dependencies: { leaf: '1.0.0' }, ...extra.manifest },
  });
const PACKAGES = { app: app(), leaf: version({ unpackedSize: 50 }) };

describe('add preview', () => {
  let box: ReturnType<typeof createSandbox>;
  let server: http.Server;
  let requests: string[];

  beforeEach(() => {
    box = createSandbox();
  });

  afterEach(() => {
    server.close();
    box.dispose();
  });

  async function preview(
    packages: Parameters<typeof startRegistry>[1] = PACKAGES,
    options: Parameters<typeof startRegistry>[2] = {},
    now?: Date,
  ) {
    if (!server?.listening) {
      const registry = await startRegistry(box.tmp, packages, options);
      ({ server, requests } = registry);
      process.env.npm_config_registry = registry.url;
    }
    const report = await buildPreview(await planAdd(box.project, ['app']), now);
    return { report, text: renderPreview(report) };
  }

  it('reports new packages, sizes and what is already stored', async () => {
    const first = await preview();
    const lockfile = (await planAdd(box.project, ['app'])).after.lockfile;
    const dir = path.join(box.tmp, 'stored');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    await importDirectory(dir, lockfile.packages['leaf@1.0.0'].integrity);

    const { report } = await preview();
    expect(first.report.bytesNotInStore).toBe(150);
    expect(report).toMatchObject({ newPackages: 2, unpackedBytes: 150, bytesNotInStore: 100 });
  });

  it('gives the path to a vulnerable package', async () => {
    const advisory = { severity: 'high', title: 'Bad', url: 'https://a', vulnerable_versions: '*' };
    const { report, text } = await preview(PACKAGES, { advisories: { leaf: [advisory] } });
    expect(report.vulnerabilities).toEqual([expect.objectContaining({ path: ['app', 'leaf'] })]);
    expect(text).toContain('1 vulnerability');
    expect(text).toContain('via app > leaf');
  });

  it('lists install scripts, deprecated and recent versions', async () => {
    const { report, text } = await preview(
      {
        app: app({
          published: '2026-03-08T00:00:00.000Z',
          manifest: { deprecated: 'use new' },
        }),
        leaf: version({
          published: '2026-03-03T00:00:00.000Z',
          manifest: { scripts: { postinstall: 'node build.js' } },
        }),
      },
      {},
      new Date('2026-03-10T00:00:00Z'),
    );
    expect(report.recent).toEqual([{ id: 'app@1.0.0', ageDays: 2 }]);
    expect(report.installScripts).toEqual([
      { id: 'leaf@1.0.0', script: 'postinstall', command: 'node build.js' },
    ]);
    expect(text).toContain('pkgm does not run these');
    expect(text).toContain('published recently');
  });

  it('adding what is already there adds 0 packages', async () => {
    await preview();
    await applyAdd(await planAdd(box.project, ['app']));
    const { report, text } = await preview();
    expect(report.newPackages).toBe(0);
    expect(text).toContain('would add 0 packages');
  });

  it('says none only when the checks ran', async () => {
    const { text } = await preview();
    expect(text).toContain('✔ No known vulnerabilities');
    expect(text).toContain('✔ No install scripts\n');
    expect(text).toContain('✔ Nothing else to note');
  });

  it('says could not check, never none', async () => {
    const { text } = await preview(PACKAGES, { advisoryStatus: 500 });
    expect(text).toContain('Vulnerabilities: could not check');
    expect(text).not.toContain('No known vulnerabilities');
  });

  it('does not claim none when metadata is missing', async () => {
    const { text } = await preview({ app: app({ published: undefined }), leaf: version() });
    expect(text).toContain('Metadata: could not check 1 package');
    expect(text).toContain('? No install scripts found');
    expect(text).toContain('? Nothing else found');
  });

  it('shows the first five vulnerabilities in a terminal, all of them otherwise', async () => {
    const advisory = { severity: 'low', title: 'T', url: 'u', vulnerable_versions: '*' };
    const { report, text } = await preview(PACKAGES, {
      advisories: { leaf: Array.from({ length: 7 }, () => advisory) },
    });
    expect(text.match(/via app > leaf/g)).toHaveLength(7);
    const terminal = renderPreview(report, createUi({ isTTY: true }, { NO_COLOR: '1' }));
    expect(terminal.match(/via app > leaf/g)).toHaveLength(5);
    expect(terminal).toContain('2 more');
  });

  it('downloads no tarballs', async () => {
    await preview();
    expect(requests.filter((r) => r.startsWith('t/'))).toEqual([]);
  });

  it('removes control characters', async () => {
    const { text } = await preview({
      app: app({ manifest: { deprecated: 'a\u001b[2Jb\u202ec\nd' } }),
      leaf: version(),
    });
    expect(text).toContain('a[2Jbcd');
    expect(text).not.toMatch(/[\u001b\u202e]/);
  });
});
