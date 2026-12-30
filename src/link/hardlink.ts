import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import semver from 'semver';
import { keyName } from '../lockfile/read-write.js';
import { assertPackageName } from '../package-name.js';
import { ensureDir, storeDir } from '../paths.js';

/** Folder inside node_modules that holds one directory per installed `name@version`. */
const VIRTUAL_STORE = '.pkgm';

async function linkOrCopyFile(src: string, dest: string): Promise<'hardlink' | 'copy'> {
  ensureDir(path.dirname(dest));
  try {
    await fsp.link(src, dest);
    return 'hardlink';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      await fsp.rm(dest, { force: true });
      try {
        await fsp.link(src, dest);
        return 'hardlink';
      } catch {
        await fsp.copyFile(src, dest);
        return 'copy';
      }
    }
    await fsp.copyFile(src, dest);
    return 'copy';
  }
}

async function linkTree(srcDir: string, destDir: string): Promise<{ hardlinks: number; copies: number }> {
  let hardlinks = 0;
  let copies = 0;

  async function walk(src: string, dest: string): Promise<void> {
    const entries = await fsp.readdir(src, { withFileTypes: true });
    ensureDir(dest);
    for (const entry of entries) {
      const from = path.join(src, entry.name);
      const to = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        await walk(from, to);
      } else if (entry.isSymbolicLink()) {
        const target = await fsp.readlink(from);
        try {
          await fsp.symlink(target, to);
        } catch {
          // ignore
        }
      } else if (entry.isFile()) {
        const mode = await linkOrCopyFile(from, to);
        if (mode === 'hardlink') hardlinks += 1;
        else copies += 1;
      }
    }
  }

  await walk(srcDir, destDir);
  return { hardlinks, copies };
}

/** `<node_modules>/.pkgm/<name@version>/node_modules` */
function virtualModules(nodeModules: string, name: string, version: string): string {
  assertPackageName(name);
  if (!semver.valid(version)) throw new Error(`Invalid version: ${JSON.stringify(version)}`);
  return path.join(nodeModules, VIRTUAL_STORE, `${name.replace('/', '+')}@${version}`, 'node_modules');
}

function packageDir(modulesDir: string, name: string): string {
  assertPackageName(name);
  return path.join(modulesDir, ...name.split('/'));
}

/** Copy a store package into the project as a real folder of hardlinks. */
export async function addToVirtualStore(
  packageRoot: string,
  name: string,
  version: string,
  nodeModules: string,
): Promise<{ hardlinks: number; copies: number }> {
  const dest = packageDir(virtualModules(nodeModules, name, version), name);
  if (fs.existsSync(dest)) return { hardlinks: 0, copies: 0 };

  // Build aside and rename, so an interrupted install never leaves half a package.
  const tmp = `${dest}.tmp-${process.pid}`;
  await fsp.rm(tmp, { recursive: true, force: true });
  const stats = await linkTree(packageRoot, tmp);
  await fsp.rename(tmp, dest);
  return stats;
}

async function linkDir(target: string, dest: string): Promise<void> {
  ensureDir(path.dirname(dest));
  await fsp.rm(dest, { recursive: true, force: true });
  if (process.platform === 'win32') {
    // Junctions need no admin rights, but their target must be absolute.
    await fsp.symlink(target, dest, 'junction');
  } else {
    await fsp.symlink(path.relative(path.dirname(dest), target), dest, 'dir');
  }
}

function keyDir(nodeModules: string, key: string): string {
  const name = keyName(key);
  return packageDir(virtualModules(nodeModules, name, key.slice(name.length + 1)), name);
}

/** Make `dep` loadable from `from`, and from nowhere else. */
export async function linkDependency(
  nodeModules: string,
  from: { name: string; version: string },
  dep: string,
  depKey: string,
): Promise<void> {
  let modules = virtualModules(nodeModules, from.name, from.version);
  // A package depending on another version of itself cannot have it as a sibling.
  if (dep === from.name) modules = path.join(packageDir(modules, from.name), 'node_modules');
  await linkDir(keyDir(nodeModules, depKey), packageDir(modules, dep));
}

/** Link a direct dependency at `node_modules/<name>`. */
export async function linkRoot(nodeModules: string, name: string, key: string): Promise<void> {
  await linkDir(keyDir(nodeModules, key), packageDir(nodeModules, name));
}

/** Drop root links that pkgm made earlier and that are no longer direct dependencies. */
export async function removeStaleLinks(nodeModules: string, keep: string[]): Promise<void> {
  const ours = [path.join(nodeModules, VIRTUAL_STORE), storeDir()].map((d) => path.resolve(d) + path.sep);
  const wanted = new Set(keep);

  async function scan(dir: string, scope: string): Promise<void> {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (!scope && entry.name.startsWith('@') && entry.isDirectory()) {
        await scan(full, `${entry.name}/`);
      } else if (entry.isSymbolicLink() && !wanted.has(scope + entry.name)) {
        const target = path.resolve(dir, await fsp.readlink(full));
        if (ours.some((prefix) => target.startsWith(prefix))) await fsp.rm(full, { force: true, recursive: true });
      }
    }
  }

  await scan(nodeModules, '');
}

/** Always the project root node_modules (never nested under another package). */
export function ensureNodeModules(cwd: string): string {
  const dir = path.join(cwd, 'node_modules');
  ensureDir(dir);
  return dir;
}

export async function removeLinkedPackage(cwd: string, name: string): Promise<void> {
  assertPackageName(name);
  const dest = path.join(cwd, 'node_modules', ...name.split('/'));
  await fsp.rm(dest, { recursive: true, force: true });
}
