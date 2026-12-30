import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';
import {
  hashFile,
  hasPackage,
  importDirectory,
  importTarball,
  packageStorePath,
  resolvedPackageRoot,
} from '../src/store/cas.js';
import { addToVirtualStore } from '../src/link/hardlink.js';

describe('CAS store', () => {
  const prevHome = process.env.PKGM_HOME;
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgm-test-'));
    process.env.PKGM_HOME = path.join(tmp, 'home');
  });

  afterEach(() => {
    if (prevHome === undefined) delete process.env.PKGM_HOME;
    else process.env.PKGM_HOME = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('imports a directory once and reuses it', async () => {
    const integrity = 'sha512-testhashdirectory0001';
    const src = path.join(tmp, 'pkg-src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(
      path.join(src, 'package.json'),
      JSON.stringify({ name: 'demo', version: '1.0.0' }),
    );
    fs.writeFileSync(path.join(src, 'index.js'), 'module.exports = 1;\n');

    const root1 = await importDirectory(src, integrity);
    expect(hasPackage(integrity)).toBe(true);
    expect(fs.existsSync(path.join(root1, 'package.json'))).toBe(true);

    const root2 = await importDirectory(src, integrity);
    expect(root2).toBe(root1);
    expect(packageStorePath(integrity)).toContain(path.join('store'));
  });

  it('imports a tarball and hardlinks into the virtual store', async () => {
    const pkgDir = path.join(tmp, 'package');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, 'package.json'),
      JSON.stringify({ name: 'tarball-demo', version: '2.0.0' }),
    );
    fs.writeFileSync(path.join(pkgDir, 'index.js'), 'module.exports = 2;\n');

    const tarball = path.join(tmp, 'demo.tgz');
    await tar.c({ gzip: true, file: tarball, cwd: tmp }, ['package']);

    const integrity = await hashFile(tarball);
    await importTarball(tarball, integrity);
    const root = resolvedPackageRoot(integrity);
    const nm = path.join(tmp, 'project', 'node_modules');
    fs.mkdirSync(nm, { recursive: true });

    const stats = await addToVirtualStore(root, 'tarball-demo', '2.0.0', nm);
    const installed = path.join(nm, '.pkgm', 'tarball-demo@2.0.0', 'node_modules', 'tarball-demo');
    expect(fs.existsSync(path.join(installed, 'package.json'))).toBe(true);
    expect(stats.hardlinks + stats.copies).toBe(2);
  });
});
