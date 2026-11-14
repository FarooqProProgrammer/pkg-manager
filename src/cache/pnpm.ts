import fs from 'node:fs';
import path from 'node:path';
import { pnpmStoreDir } from '../paths.js';
import type { CacheHit } from '../types.js';

/**
 * pnpm v3 store layout (simplified):
 * store/v3/files/<xx>/<hash>-...
 * and package metadata under store/v3/index or packages via content-addressable files.
 *
 * We also look for extracted package mirrors under:
 * store/v3/<package>@<version>/node_modules/<name>
 * and the common `*.json` index mapping.
 */
function findInFiles(store: string, integrity: string): string | null {
  // integrity sha512-... → hex of hash used by pnpm for files
  const dash = integrity.indexOf('-');
  if (dash < 0) return null;
  const hashB64 = integrity.slice(dash + 1);
  let hex: string;
  try {
    hex = Buffer.from(hashB64, 'base64').toString('hex');
  } catch {
    return null;
  }

  const filesRoots = [
    path.join(store, 'v3', 'files'),
    path.join(store, 'files'),
    store,
  ];

  for (const root of filesRoots) {
    if (!fs.existsSync(root)) continue;
    const candidate = path.join(root, hex.slice(0, 2), hex.slice(2));
    if (fs.existsSync(candidate)) return candidate;
    // sometimes with suffix
    const dir = path.join(root, hex.slice(0, 2));
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir);
      const match = entries.find((e) => e.startsWith(hex.slice(2)));
      if (match) return path.join(dir, match);
    } catch {
      // ignore
    }
  }
  return null;
}

function findExtractedPackage(store: string, name: string, version: string): string | null {
  const safeName = name.replace('/', '+');
  const candidates = [
    path.join(store, 'v3', `${safeName}@${version}`, 'node_modules', ...name.split('/')),
    path.join(store, `${safeName}@${version}`, 'node_modules', ...name.split('/')),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'package.json'))) return c;
  }

  // Walk shallow for matching folder names (bounded)
  try {
    const v3 = path.join(store, 'v3');
    const roots = [store, ...(fs.existsSync(v3) ? [v3] : [])];
    for (const root of roots) {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries.slice(0, 500)) {
        if (!entry.isDirectory()) continue;
        if (!entry.name.includes(`${safeName}@${version}`) && entry.name !== `${name}@${version}`) {
          continue;
        }
        const pkg = path.join(root, entry.name, 'node_modules', ...name.split('/'));
        if (fs.existsSync(path.join(pkg, 'package.json'))) return pkg;
        const direct = path.join(root, entry.name);
        if (fs.existsSync(path.join(direct, 'package.json'))) return direct;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function probePnpmCache(name: string, version: string, integrity: string): CacheHit | null {
  const store = pnpmStoreDir();
  if (!store) return null;

  const extracted = findExtractedPackage(store, name, version);
  if (extracted) {
    return { source: 'pnpm', kind: 'directory', path: extracted, integrity };
  }

  const file = findInFiles(store, integrity);
  if (file) {
    // Single file blobs aren't full packages; skip unless it's a tarball-like size heuristic
    // Prefer directory hits for import. Return null for bare file hits.
    return null;
  }

  return null;
}
