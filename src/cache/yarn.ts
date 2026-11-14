import fs from 'node:fs';
import path from 'node:path';
import { yarnCacheDir } from '../paths.js';
import type { CacheHit } from '../types.js';

function sanitize(name: string): string {
  return name.replace('/', '-').replace('@', '');
}

export function probeYarnCache(name: string, version: string, integrity?: string): CacheHit | null {
  const cache = yarnCacheDir();
  if (!cache) return null;

  const patterns = [
    `${sanitize(name)}-${version}.tgz`,
    `${name.replace('/', '-')}-${version}.tgz`,
    `npm-${sanitize(name)}-${version}-*.zip`,
  ];

  // Classic yarn: flat .tgz files
  try {
    const walkDirs = [cache];
    // yarn v1 often uses subfolders like v6
    for (const entry of fs.readdirSync(cache, { withFileTypes: true }).slice(0, 50)) {
      if (entry.isDirectory()) walkDirs.push(path.join(cache, entry.name));
    }

    for (const dir of walkDirs) {
      let files: string[];
      try {
        files = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const file of files) {
        const lower = file.toLowerCase();
        const baseMatch =
          lower === patterns[0].toLowerCase() ||
          lower === patterns[1].toLowerCase() ||
          (lower.startsWith(`npm-${sanitize(name)}-${version}`.toLowerCase()) && lower.endsWith('.zip'));
        const looseMatch =
          lower.includes(sanitize(name).toLowerCase()) &&
          lower.includes(version.toLowerCase()) &&
          (lower.endsWith('.tgz') || lower.endsWith('.zip'));

        // Only .tgz for MVP (Berry .zip needs a different extractor)
        if ((baseMatch || looseMatch) && lower.endsWith('.tgz')) {
          return {
            source: 'yarn',
            kind: 'tarball',
            path: path.join(dir, file),
            integrity,
          };
        }
      }
    }
  } catch {
    // ignore
  }

  return null;
}
