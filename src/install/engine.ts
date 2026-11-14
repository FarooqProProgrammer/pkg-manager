import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { probeCaches } from '../cache/probe.js';
import { ensureNodeModules, linkPackageToNodeModules } from '../link/hardlink.js';
import {
  emptyLockfile,
  readLockfile,
  setLockPackage,
  writeLockfile,
} from '../lockfile/read-write.js';
import { collectDeps, readPackageJson } from '../package-json.js';
import { ensureDir } from '../paths.js';
import { fetchBuffer, resolvePackage } from '../resolve/registry.js';
import {
  hasPackage,
  importDirectory,
  importFromBuffer,
  importTarball,
  resolvedPackageRoot,
} from '../store/cas.js';
import type { InstallOptions, Lockfile, ResolvedPackage } from '../types.js';

export interface InstallReport {
  installed: string[];
  reused: string[];
  downloaded: string[];
  pointed: number;
  hardlinks: number;
  copies: number;
}

async function materialize(pkg: ResolvedPackage, tmpDir: string): Promise<{ source: string }> {
  if (hasPackage(pkg.integrity)) {
    return { source: 'store' };
  }

  const hit = probeCaches(pkg.name, pkg.version, pkg.integrity);
  if (hit) {
    if (hit.source === 'store') return { source: 'store' };
    if (hit.kind === 'directory') {
      await importDirectory(hit.path, pkg.integrity);
      return { source: hit.source };
    }
    await importTarball(hit.path, pkg.integrity);
    return { source: hit.source };
  }

  const buf = await fetchBuffer(pkg.resolved);
  await importFromBuffer(buf, pkg.integrity, tmpDir);
  return { source: 'download' };
}

async function resolveTree(
  rootDeps: Record<string, string>,
  lockfile: Lockfile,
): Promise<ResolvedPackage[]> {
  const resolved = new Map<string, ResolvedPackage>();
  const queue: Array<{ name: string; range: string }> = Object.entries(rootDeps).map(
    ([name, range]) => ({ name, range }),
  );

  while (queue.length) {
    const next = queue.shift()!;
    if (resolved.has(next.name)) continue;

    const locked = lockfile.packages[next.name];
    let pkg: ResolvedPackage;
    if (locked) {
      pkg = {
        name: next.name,
        version: locked.version,
        resolved: locked.resolved,
        integrity: locked.integrity,
        dependencies: locked.dependencies || {},
      };
    } else {
      pkg = await resolvePackage(next.name, next.range);
    }

    resolved.set(pkg.name, pkg);
    for (const [dep, range] of Object.entries(pkg.dependencies)) {
      if (!resolved.has(dep)) queue.push({ name: dep, range });
    }
  }

  return [...resolved.values()];
}

export async function installProject(options: InstallOptions): Promise<InstallReport> {
  const cwd = options.cwd;
  const pkgJson = readPackageJson(cwd);
  const deps = collectDeps(pkgJson, options.production);
  const lockfile = readLockfile(cwd) || emptyLockfile();

  const packages = await resolveTree(deps, lockfile);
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
  };

  try {
    // Flat hoist: every package is linked only under <project>/node_modules/<name>
    for (const pkg of packages) {
      const before = hasPackage(pkg.integrity);
      const hit = before ? null : probeCaches(pkg.name, pkg.version, pkg.integrity);
      const { source } = await materialize(pkg, tmpDir);

      if (source === 'download') report.downloaded.push(`${pkg.name}@${pkg.version}`);
      else report.reused.push(`${pkg.name}@${pkg.version} (${source}${hit ? '' : before ? '/store' : ''})`);

      const root = resolvedPackageRoot(pkg.integrity);
      const linkStats = await linkPackageToNodeModules(root, pkg.name, nodeModules);
      if (linkStats.mode === 'junction' || linkStats.mode === 'symlink') report.pointed += 1;
      report.hardlinks += linkStats.hardlinks;
      report.copies += linkStats.copies;
      report.installed.push(`${pkg.name}@${pkg.version}`);

      setLockPackage(lockfile, pkg.name, {
        version: pkg.version,
        resolved: pkg.resolved,
        integrity: pkg.integrity,
        dependencies: pkg.dependencies,
      });
    }

    writeLockfile(cwd, lockfile);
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
  let name = nameSpec;
  let range = 'latest';
  if (nameSpec.startsWith('@')) {
    const at = nameSpec.indexOf('@', 1);
    if (at > 0) {
      name = nameSpec.slice(0, at);
      range = nameSpec.slice(at + 1);
    }
  } else {
    const at = nameSpec.lastIndexOf('@');
    if (at > 0) {
      name = nameSpec.slice(0, at);
      range = nameSpec.slice(at + 1);
    }
  }

  const resolved = await resolvePackage(name, range);
  const pkgJson = readPackageJson(cwd);
  if (asDev) {
    pkgJson.devDependencies = pkgJson.devDependencies || {};
    pkgJson.devDependencies[resolved.name] = `^${resolved.version}`;
  } else {
    pkgJson.dependencies = pkgJson.dependencies || {};
    pkgJson.dependencies[resolved.name] = `^${resolved.version}`;
  }

  const { writePackageJson } = await import('../package-json.js');
  writePackageJson(cwd, pkgJson);

  const lockfile = readLockfile(cwd) || emptyLockfile();
  setLockPackage(lockfile, resolved.name, {
    version: resolved.version,
    resolved: resolved.resolved,
    integrity: resolved.integrity,
    dependencies: resolved.dependencies,
  });
  writeLockfile(cwd, lockfile);

  return installProject({ cwd });
}
