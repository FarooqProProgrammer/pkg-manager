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
  ].map((p) => p.toLowerCase());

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
        // Exact names only (.tgz; Berry .zip needs a different extractor)
        if (patterns.includes(file.toLowerCase())) {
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
