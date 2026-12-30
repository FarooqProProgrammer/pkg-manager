import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import * as tar from 'tar';
import { ensureDir, storeDir } from '../paths.js';
import type { StoreStats } from '../types.js';
import { npmCacheDir, pnpmStoreDir, yarnCacheDir } from '../paths.js';

export class IntegrityError extends Error {
  constructor(integrity: string) {
    super(`Integrity mismatch for ${integrity}`);
  }
}

function integrityToKey(integrity: string): string {
  // sha512-BASE64 → hex-ish folder key
  const safe = integrity.replace(/[^a-zA-Z0-9._-]/g, '_');
  return safe.length > 120 ? crypto.createHash('sha256').update(integrity).digest('hex') : safe;
}

export function packageStorePath(integrity: string): string {
  const key = integrityToKey(integrity);
  return path.join(storeDir(), key.slice(0, 2), key);
}

export function hasPackage(integrity: string): boolean {
  const dir = packageStorePath(integrity);
  return fs.existsSync(path.join(dir, 'package.json')) || fs.existsSync(path.join(dir, 'package'));
}

export function resolvedPackageRoot(integrity: string): string {
  const dir = packageStorePath(integrity);
  const nested = path.join(dir, 'package');
  if (fs.existsSync(nested)) return nested;
  return dir;
}

export async function hashFile(filePath: string, algo = 'sha512'): Promise<string> {
  const hash = crypto.createHash(algo);
  await pipeline(createReadStream(filePath), hash);
  return `${algo}-${hash.digest('base64')}`;
}

export async function verifyIntegrity(filePath: string, integrity: string): Promise<boolean> {
  const [algo] = integrity.split('-');
  if (!algo) return false;
  const actual = await hashFile(filePath, algo);
  return actual === integrity;
}

async function extractTarball(tarballPath: string, dest: string): Promise<void> {
  ensureDir(dest);
  await tar.x({
    file: tarballPath,
    cwd: dest,
    strip: 1,
  });
}

export async function importDirectory(srcDir: string, integrity: string): Promise<string> {
  const dest = packageStorePath(integrity);
  if (hasPackage(integrity)) return resolvedPackageRoot(integrity);

  ensureDir(path.dirname(dest));
  const tmp = `${dest}.tmp-${process.pid}`;
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.cp(srcDir, tmp, { recursive: true });
  await fsp.rm(dest, { recursive: true, force: true });
  await fsp.rename(tmp, dest);
  return resolvedPackageRoot(integrity);
}

export async function importTarball(tarballPath: string, integrity: string): Promise<string> {
  if (hasPackage(integrity)) return resolvedPackageRoot(integrity);
  if (!(await verifyIntegrity(tarballPath, integrity))) {
    throw new IntegrityError(integrity);
  }

  const dest = packageStorePath(integrity);
  ensureDir(path.dirname(dest));
  const tmp = `${dest}.tmp-${process.pid}`;
  await fsp.rm(tmp, { recursive: true, force: true });
  ensureDir(tmp);
  await extractTarball(tarballPath, tmp);
  await fsp.rm(dest, { recursive: true, force: true });
  await fsp.rename(tmp, dest);
  return resolvedPackageRoot(integrity);
}

export async function importFromBuffer(
  buffer: Buffer,
  integrity: string,
  tmpDir: string,
): Promise<string> {
  if (hasPackage(integrity)) return resolvedPackageRoot(integrity);
  ensureDir(tmpDir);
  const tarball = path.join(tmpDir, `${integrityToKey(integrity)}.tgz`);
  await fsp.writeFile(tarball, buffer);
  try {
    return await importTarball(tarball, integrity);
  } finally {
    await fsp.rm(tarball, { force: true });
  }
}

async function dirSize(dir: string): Promise<{ count: number; bytes: number }> {
  let count = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { count, bytes };

  async function walk(current: string, depth: number): Promise<void> {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        // package roots live at store/<aa>/<key>
        if (depth === 1 && (fs.existsSync(path.join(full, 'package.json')) || fs.existsSync(path.join(full, 'package')))) {
          count += 1;
        }
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        const st = await fsp.stat(full);
        bytes += st.size;
      }
    }
  }

  await walk(dir, 0);
  return { count, bytes };
}

export async function getStoreStats(): Promise<StoreStats> {
  const dir = storeDir();
  ensureDir(dir);
  const { count, bytes } = await dirSize(dir);
  return {
    storeDir: dir,
    packageCount: count,
    approxBytes: bytes,
    caches: {
      pnpm: pnpmStoreDir(),
      npm: npmCacheDir(),
      yarn: yarnCacheDir(),
    },
  };
}
