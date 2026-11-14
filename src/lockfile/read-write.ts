import fs from 'node:fs';
import path from 'node:path';
import type { Lockfile, LockfilePackage } from '../types.js';

export const LOCKFILE_NAME = 'pkgm-lock.json';

export function lockfilePath(cwd: string): string {
  return path.join(cwd, LOCKFILE_NAME);
}

export function readLockfile(cwd: string): Lockfile | null {
  const file = lockfilePath(cwd);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Lockfile;
  } catch {
    return null;
  }
}

export function writeLockfile(cwd: string, lockfile: Lockfile): void {
  fs.writeFileSync(lockfilePath(cwd), JSON.stringify(lockfile, null, 2) + '\n', 'utf8');
}

export function emptyLockfile(): Lockfile {
  return { lockfileVersion: 1, packages: {} };
}

export function setLockPackage(
  lockfile: Lockfile,
  name: string,
  pkg: LockfilePackage,
): void {
  lockfile.packages[name] = pkg;
}

export function removeLockPackage(lockfile: Lockfile, name: string): void {
  delete lockfile.packages[name];
}
