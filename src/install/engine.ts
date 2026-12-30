import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { probeCaches } from '../cache/probe.js';
import {
  addToVirtualStore,
  ensureNodeModules,
  linkDependency,
  linkRoot,
  removeStaleLinks,
} from '../link/hardlink.js';
import { linkBins } from '../link/bin.js';
import {
  emptyLockfile,
  readLockfile,
  writeLockfile,
} from '../lockfile/read-write.js';
import { collectDeps, readPackageJson } from '../package-json.js';
import { ensureDir } from '../paths.js';
import { fetchBuffer } from '../resolve/registry.js';
import { applyAdd, planAdd } from './plan-add.js';
import { resolveTree, type Tree } from './resolve-tree.js';
import {
  hasPackage,
  importFromBuffer,
  importTarball,
  IntegrityError,
  resolvedPackageRoot,
} from '../store/cas.js';
import type { InstallOptions, Lockfile, OnProgress, ResolvedPackage } from '../types.js';

export interface InstallReport {
  installed: string[];
  reused: string[];
  downloaded: string[];
  pointed: number;
  hardlinks: number;
  copies: number;
  /** optional packages that could not be resolved, as `name@range` */
  skipped: string[];
}

async function materialize(pkg: ResolvedPackage, tmpDir: string): Promise<{ source: string }> {
  if (hasPackage(pkg.integrity)) {
    return { source: 'store' };
  }

  const hit = probeCaches(pkg.name, pkg.version, pkg.integrity);
  if (hit) {
    try {
      await importTarball(hit.path, pkg.integrity);
      return { source: hit.source };
    } catch (err) {
      // A stale or corrupt cache file: download a good copy instead.
      if (!(err instanceof IntegrityError)) throw err;
    }
  }

  const buf = await fetchBuffer(pkg.resolved);
  await importFromBuffer(buf, pkg.integrity, tmpDir);
  return { source: 'download' };
}

export async function installProject(options: InstallOptions): Promise<InstallReport> {
  const cwd = options.cwd;
  const pkgJson = readPackageJson(cwd);
  const deps = collectDeps(pkgJson, options.production);
  const previous = readLockfile(cwd) || emptyLockfile();

  const optional = Object.keys(pkgJson.optionalDependencies || {});
  const tree = await resolveTree(deps, previous, optional, options.onProgress);
  return installTree(cwd, tree, options.production ? previous : undefined, options.onProgress);
}

/**
 * Install a resolved tree as it is. A production install passes `keep`, the lockfile
 * whose devDependency entries must survive.
 */
export async function installTree(
  cwd: string,
  tree: Tree,
  keep?: Lockfile,
  onProgress?: OnProgress,
): Promise<InstallReport> {
  const nodeModules = ensureNodeModules(cwd);
  const tmpDir = path.join(os.tmpdir(), `pkgm-${process.pid}`);
  ensureDir(tmpDir);

  const report: InstallReport = {
    installed: [],
    reused: [],
    downloaded: [],
    pointed: 0,
    hardlinks: 0,
    copies: 0,
    skipped: tree.skipped,
  };

  try {
    // Every package gets its own folder first, then they are linked to each other.
    for (const pkg of tree.packages) {
      const progress = { phase: 'fetch' as const, total: tree.packages.length, name: pkg.name };
      onProgress?.({ ...progress, done: report.installed.length });
      const { source } = await materialize(pkg, tmpDir);
      if (source === 'download') report.downloaded.push(`${pkg.name}@${pkg.version}`);
      else report.reused.push(`${pkg.name}@${pkg.version} (${source})`);

      const root = resolvedPackageRoot(pkg.integrity);
      const stats = await addToVirtualStore(root, pkg.name, pkg.version, nodeModules);
      report.hardlinks += stats.hardlinks;
      report.copies += stats.copies;
      report.installed.push(`${pkg.name}@${pkg.version}`);
      onProgress?.({ ...progress, done: report.installed.length });
    }

    for (const pkg of tree.packages) {
      for (const [dep, key] of Object.entries(pkg.links)) {
        await linkDependency(nodeModules, pkg, dep, key);
        report.pointed += 1;
      }
    }

    for (const [name, key] of Object.entries(tree.roots)) {
      await linkRoot(nodeModules, name, key);
      report.pointed += 1;
    }
    await removeStaleLinks(nodeModules, Object.keys(tree.roots));
    await linkBins(nodeModules, Object.keys(tree.roots));

    // A production install does not see devDependencies, so it must not drop their entries.
    writeLockfile(
      cwd,
      keep
        ? {
            lockfileVersion: 2,
            specifiers: { ...keep.specifiers, ...tree.lockfile.specifiers },
            packages: { ...keep.packages, ...tree.lockfile.packages },
          }
        : tree.lockfile,
    );
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }

  return report;
}

export async function addPackage(
  cwd: string,
  nameSpec: string,
  asDev = false,
): Promise<InstallReport> {
  return applyAdd(await planAdd(cwd, [nameSpec], asDev));
}
