import type { CacheHit } from '../types.js';
import { hasPackage, packageStorePath, resolvedPackageRoot } from '../store/cas.js';
import { probeNpmCache } from './npm.js';
import { probePnpmCache } from './pnpm.js';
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

  // Prefer foreign caches in order: pnpm (often extracted) → npm (tarball) → yarn
  const pnpm = probePnpmCache(name, version, integrity);
  if (pnpm) return pnpm;

  const npm = probeNpmCache(integrity);
  if (npm) return npm;

  const yarn = probeYarnCache(name, version, integrity);
  if (yarn) return yarn;

  void packageStorePath;
  return null;
}
