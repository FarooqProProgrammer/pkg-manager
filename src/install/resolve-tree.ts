import semver from 'semver';
import { emptyLockfile, keyName, lockEntry, packageKey } from '../lockfile/read-write.js';
import { assertPackageName } from '../package-name.js';
import { matchesPlatform } from '../platform.js';
import { resolvePackage } from '../resolve/registry.js';
import type { Lockfile, OnProgress, ResolvedPackage } from '../types.js';

export interface TreePackage extends ResolvedPackage {
  /** dependency name -> `name@version` */
  links: Record<string, string>;
}

export interface Tree {
  /** direct dependency name -> `name@version`, for this platform */
  roots: Record<string, string>;
  /** the packages to install on this platform */
  packages: TreePackage[];
  /** every platform */
  lockfile: Lockfile;
  /** optional `name@range` that could not be resolved */
  skipped: string[];
}

async function fromLockfile(
  name: string,
  range: string,
  locked: Lockfile,
): Promise<ResolvedPackage | null> {
  let key: string | undefined = locked.specifiers[packageKey(name, range)];
  if (!key && semver.validRange(range)) {
    const versions = Object.keys(locked.packages)
      .filter((k) => keyName(k) === name)
      .map((k) => locked.packages[k].version);
    const best = semver.maxSatisfying(versions, range);
    if (best) key = packageKey(name, best);
  }
  const entry = key ? locked.packages[key] : undefined;
  if (!entry) return null;

  const pkg = { ...entry, name, dependencies: entry.dependencies || {} };
  if (entry.optionalDependencies) return pkg;

  // Written by an older pkgm: fetch the missing metadata, keeping what was locked.
  try {
    const fresh = await resolvePackage(name, entry.version);
    const { dependencies, optionalDependencies, os, cpu, libc } = fresh;
    return { ...pkg, dependencies, optionalDependencies, os, cpu, libc };
  } catch {
    return pkg;
  }
}

export async function resolveTree(
  rootDeps: Record<string, string>,
  locked: Lockfile,
  optionalRoots: string[] = [],
  onProgress?: OnProgress,
): Promise<Tree> {
  const lockfile = emptyLockfile();
  const all = new Map<string, TreePackage>();
  const roots: Record<string, string> = {};
  const skipped: string[] = [];
  const queue = Object.entries(rootDeps).map(([name, range]) => ({
    name,
    range,
    into: roots,
    optional: optionalRoots.includes(name),
  }));

  while (queue.length) {
    const { name, range, into, optional } = queue.shift()!;
    const spec = packageKey(name, range);
    let key: string | undefined = lockfile.specifiers[spec];

    if (!key) {
      onProgress?.({ phase: 'resolve', done: all.size, name });
      let pkg: ResolvedPackage;
      try {
        pkg = (await fromLockfile(name, range, locked)) ?? (await resolvePackage(name, range));
      } catch (err) {
        if (!optional) throw err;
        skipped.push(spec);
        continue;
      }
      // Both become part of a path, and may come from the lockfile or the registry.
      assertPackageName(name);
      if (!semver.valid(pkg.version)) throw new Error(`Invalid version: ${JSON.stringify(pkg.version)}`);
      key = packageKey(name, pkg.version);
      lockfile.specifiers[spec] = key;

      if (!all.has(key)) {
        const links: Record<string, string> = {};
        all.set(key, { ...pkg, name, links });
        lockfile.packages[key] = lockEntry(pkg);
        onProgress?.({ phase: 'resolve', done: all.size, name });
        for (const [dep, depRange] of Object.entries(pkg.dependencies)) {
          queue.push({ name: dep, range: depRange, into: links, optional: false });
        }
        for (const [dep, depRange] of Object.entries(pkg.optionalDependencies || {})) {
          queue.push({ name: dep, range: depRange, into: links, optional: true });
        }
      }
    }

    into[name] = key;
  }

  // Walk again, leaving out optional packages built for other platforms.
  const wanted = new Set<string>();
  const usable = (key: string, optional: boolean) => !optional || matchesPlatform(all.get(key)!);
  const visit = (key: string): void => {
    if (wanted.has(key)) return;
    wanted.add(key);
    const pkg = all.get(key)!;
    for (const [dep, depKey] of Object.entries(pkg.links)) {
      if (usable(depKey, dep in (pkg.optionalDependencies || {}))) visit(depKey);
      else delete pkg.links[dep];
    }
  };
  for (const [name, key] of Object.entries(roots)) {
    if (usable(key, optionalRoots.includes(name))) visit(key);
    else delete roots[name];
  }

  return { roots, packages: [...wanted].map((key) => all.get(key)!), lockfile, skipped };
}
