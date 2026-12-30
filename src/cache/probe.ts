import type { CacheHit } from '../types.js';
import { hasPackage, resolvedPackageRoot } from '../store/cas.js';
import { probeNpmCache } from './npm.js';
import { probeYarnCache } from './yarn.js';

export function probeCaches(name: string, version: string, integrity: string): CacheHit | null {
  if (hasPackage(integrity)) {
    return {
      source: 'store',
      kind: 'directory',
      path: resolvedPackageRoot(integrity),
      integrity,
    };
  }

  // Only tarballs are used, because importTarball can check them against the integrity hash.
  const npm = probeNpmCache(integrity);
  if (npm) return npm;

  const yarn = probeYarnCache(name, version, integrity);
  if (yarn) return yarn;

  return null;
}
