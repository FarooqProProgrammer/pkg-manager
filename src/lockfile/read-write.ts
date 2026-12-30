import fs from 'node:fs';
import path from 'node:path';
import type { Lockfile, LockfilePackage } from '../types.js';

export const LOCKFILE_NAME = 'pkgm-lock.json';

export function lockfilePath(cwd: string): string {
  return path.join(cwd, LOCKFILE_NAME);
}

export function packageKey(name: string, version: string): string {
  return `${name}@${version}`;
}

export function keyName(key: string): string {
  return key.slice(0, key.lastIndexOf('@'));
}

export function readLockfile(cwd: string): Lockfile | null {
  const file = lockfilePath(cwd);
  if (!fs.existsSync(file)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.lockfileVersion === 1) {
      // v1 was keyed by name alone
      const lockfile = emptyLockfile();
      for (const [name, pkg] of Object.entries(data.packages as Record<string, LockfilePackage>)) {
        lockfile.packages[packageKey(name, pkg.version)] = pkg;
      }
      return lockfile;
    }
    return { ...emptyLockfile(), ...data } as Lockfile;
  } catch {
    return null;
  }
}

export function writeLockfile(cwd: string, lockfile: Lockfile): void {
  fs.writeFileSync(lockfilePath(cwd), JSON.stringify(lockfile, null, 2) + '\n', 'utf8');
}

export function emptyLockfile(): Lockfile {
  return { lockfileVersion: 2, specifiers: {}, packages: {} };
}

export function lockEntry(pkg: LockfilePackage): LockfilePackage {
  const { version, resolved, integrity, dependencies, optionalDependencies, os, cpu, libc } = pkg;
  return { version, resolved, integrity, dependencies, optionalDependencies, os, cpu, libc };
}

/** Keep only what the root dependencies still reach. */
export function pruneLockfile(lockfile: Lockfile, rootDeps: Record<string, string>): Lockfile {
  const pruned = emptyLockfile();
  const queue = Object.entries(rootDeps);
  while (queue.length) {
    const [name, range] = queue.shift()!;
    const spec = packageKey(name, range);
    const key = lockfile.specifiers[spec];
    if (!key || !lockfile.packages[key]) continue;
    pruned.specifiers[spec] = key;
    if (pruned.packages[key]) continue;
    pruned.packages[key] = lockfile.packages[key];
    const { dependencies, optionalDependencies } = lockfile.packages[key];
    queue.push(...Object.entries({ ...dependencies, ...optionalDependencies }));
  }
  return pruned;
}
