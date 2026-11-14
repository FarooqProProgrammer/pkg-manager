import fs from 'node:fs';
import path from 'node:path';
import { npmCacheDir } from '../paths.js';
import type { CacheHit } from '../types.js';

/**
 * npm cacache content path from sri integrity:
 * content-v2/<algo>/<xx>/<yy>/<rest>
 */
function contentPathFromIntegrity(cacache: string, integrity: string): string | null {
  const dash = integrity.indexOf('-');
  if (dash < 0) return null;
  const algo = integrity.slice(0, dash);
  const hashB64 = integrity.slice(dash + 1);
  let hex: string;
  try {
    hex = Buffer.from(hashB64, 'base64').toString('hex');
  } catch {
    return null;
  }
  if (hex.length < 4) return null;
  const file = path.join(cacache, 'content-v2', algo, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
  return fs.existsSync(file) ? file : null;
}

export function probeNpmCache(integrity: string): CacheHit | null {
  const cacache = npmCacheDir();
  if (!cacache) return null;

  const contentRoot = path.join(cacache, 'content-v2');
  const base = fs.existsSync(contentRoot) ? cacache : path.join(path.dirname(cacache), '_cacache');
  const root = fs.existsSync(path.join(base, 'content-v2')) ? base : cacache;

  const file = contentPathFromIntegrity(root, integrity);
  if (!file) return null;

  return {
    source: 'npm',
    kind: 'tarball',
    path: file,
    integrity,
  };
}
