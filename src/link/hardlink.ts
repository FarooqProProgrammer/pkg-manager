import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { assertPackageName } from '../package-name.js';
import { ensureDir } from '../paths.js';

export type LinkMode = 'junction' | 'symlink' | 'hardlink' | 'copy';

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

function sameTarget(dest: string, packageRoot: string): boolean {
  try {
    const st = fs.lstatSync(dest);
    if (st.isSymbolicLink() || (process.platform === 'win32' && st.isDirectory())) {
      const resolved = fs.realpathSync(dest);
      return path.resolve(resolved) === path.resolve(packageRoot);
    }
  } catch {
    // ignore
  }
  return false;
}

/**
 * Point project-root node_modules/<name> at the shared store package.
 * Prefer junction/symlink (zero extra disk). Fall back to hardlink tree, then copy.
 */
export async function linkPackageToNodeModules(
  packageRoot: string,
  name: string,
  nodeModulesDir: string,
): Promise<{ mode: LinkMode; hardlinks: number; copies: number }> {
  assertPackageName(name);
  const dest = path.join(nodeModulesDir, ...name.split('/'));
  ensureDir(path.dirname(dest));

  if (fs.existsSync(dest) && sameTarget(dest, packageRoot)) {
    return { mode: 'junction', hardlinks: 0, copies: 0 };
  }

  await fsp.rm(dest, { recursive: true, force: true });

  // 1) Directory junction (Windows) / symlink — true "point from store"
  try {
    if (process.platform === 'win32') {
      await fsp.symlink(packageRoot, dest, 'junction');
      return { mode: 'junction', hardlinks: 0, copies: 0 };
    }
    await fsp.symlink(packageRoot, dest, 'dir');
    return { mode: 'symlink', hardlinks: 0, copies: 0 };
  } catch {
    // fall through
  }

  // 2) File hardlinks into a real directory
  const stats = await linkTree(packageRoot, dest);
  if (stats.copies === 0) {
    return { mode: 'hardlink', ...stats };
  }
  return { mode: 'copy', ...stats };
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

export function isLinked(cwd: string, name: string): boolean {
  return fs.existsSync(path.join(cwd, 'node_modules', ...name.split('/'), 'package.json'));
}
