import { printable } from '../format.js';
import { createUi, header } from '../ui/terminal.js';
import { count } from '../ui/tracker.js';
import path from 'node:path';
import { linkBins } from '../link/bin.js';
import { removeLinkedPackage } from '../link/hardlink.js';
import { emptyLockfile, pruneLockfile, readLockfile, writeLockfile } from '../lockfile/read-write.js';
import { assertPackageName } from '../package-name.js';
import { collectDeps, readPackageJson, writePackageJson } from '../package-json.js';

export async function runRemove(cwd: string, names: string[]): Promise<void> {
  names.forEach(assertPackageName);
  const ui = createUi();
  header(ui, `remove ${printable(names.join(' '))}`);
  const pkg = readPackageJson(cwd);
  const lockfile = readLockfile(cwd) || emptyLockfile();

  for (const name of names) {
    if (pkg.dependencies) delete pkg.dependencies[name];
    if (pkg.devDependencies) delete pkg.devDependencies[name];
    if (pkg.optionalDependencies) delete pkg.optionalDependencies[name];
    await removeLinkedPackage(cwd, name);
    console.log(`  ${ui.red('-')} ${printable(name)}`);
  }

  writePackageJson(cwd, pkg);
  writeLockfile(cwd, pruneLockfile(lockfile, collectDeps(pkg)));
  await linkBins(path.join(cwd, 'node_modules'), Object.keys(collectDeps(pkg)));
  console.log(`\n  ${ui.green(ui.symbols.ok)} Removed ${count(names.length)}\n`);
}
