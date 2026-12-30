import { removeLinkedPackage } from '../link/hardlink.js';
import { emptyLockfile, readLockfile, removeLockPackage, writeLockfile } from '../lockfile/read-write.js';
import { assertPackageName } from '../package-name.js';
import { readPackageJson, writePackageJson } from '../package-json.js';

export async function runRemove(cwd: string, names: string[]): Promise<void> {
  names.forEach(assertPackageName);
  const pkg = readPackageJson(cwd);
  const lockfile = readLockfile(cwd) || emptyLockfile();

  for (const name of names) {
    if (pkg.dependencies) delete pkg.dependencies[name];
    if (pkg.devDependencies) delete pkg.devDependencies[name];
    if (pkg.optionalDependencies) delete pkg.optionalDependencies[name];
    removeLockPackage(lockfile, name);
    await removeLinkedPackage(cwd, name);
    console.log(`Removed ${name}`);
  }

  writePackageJson(cwd, pkg);
  writeLockfile(cwd, lockfile);
}
