import semver from 'semver';
import { emptyLockfile, keyName, packageKey } from '../lockfile/read-write.js';
import { assertPackageName } from '../package-name.js';
import { resolvePackage } from '../resolve/registry.js';
import type { Lockfile, ResolvedPackage } from '../types.js';

export interface TreePackage extends ResolvedPackage {
  /** dependency name -> `name@version` */
  links: Record<string, string>;
}

export interface Tree {
  /** direct dependency name -> `name@version` */
  roots: Record<string, string>;
  packages: TreePackage[];
  lockfile: Lockfile;
}

function fromLockfile(name: string, range: string, locked: Lockfile): ResolvedPackage | null {
  let key: string | undefined = locked.specifiers[packageKey(name, range)];
  if (!key && semver.validRange(range)) {
    const versions = Object.keys(locked.packages)
      .filter((k) => keyName(k) === name)
      .map((k) => locked.packages[k].version);
    const best = semver.maxSatisfying(versions, range);
    if (best) key = packageKey(name, best);
  }
  const pkg = key ? locked.packages[key] : undefined;
  return pkg ? { ...pkg, name, dependencies: pkg.dependencies || {} } : null;
}

export async function resolveTree(
  rootDeps: Record<string, string>,
  locked: Lockfile,
): Promise<Tree> {
  const lockfile = emptyLockfile();
  const packages = new Map<string, TreePackage>();
  const roots: Record<string, string> = {};
  const queue = Object.entries(rootDeps).map(([name, range]) => ({ name, range, into: roots }));

  while (queue.length) {
    const { name, range, into } = queue.shift()!;
    const spec = packageKey(name, range);
    let key: string | undefined = lockfile.specifiers[spec];

    if (!key) {
      const pkg = fromLockfile(name, range, locked) ?? (await resolvePackage(name, range));
      // Both become part of a path, and may come from the lockfile or the registry.
      assertPackageName(name);
      if (!semver.valid(pkg.version)) throw new Error(`Invalid version: ${JSON.stringify(pkg.version)}`);
      key = packageKey(name, pkg.version);
      lockfile.specifiers[spec] = key;

      if (!packages.has(key)) {
        const links: Record<string, string> = {};
        packages.set(key, { ...pkg, name, links });
        lockfile.packages[key] = {
          version: pkg.version,
          resolved: pkg.resolved,
          integrity: pkg.integrity,
          dependencies: pkg.dependencies,
        };
        for (const [dep, depRange] of Object.entries(pkg.dependencies)) {
          queue.push({ name: dep, range: depRange, into: links });
        }
      }
    }

    into[name] = key;
  }

  return { roots, packages: [...packages.values()], lockfile };
}
