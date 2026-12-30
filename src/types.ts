export interface PackageJson {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export interface ResolvedPackage {
  name: string;
  version: string;
  resolved: string;
  integrity: string;
  dependencies: Record<string, string>;
  /** absent only for entries from a lockfile written by an older pkgm */
  optionalDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
  libc?: string[];
}

export interface LockfilePackage {
  version: string;
  resolved: string;
  integrity: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
  libc?: string[];
}

export interface Lockfile {
  lockfileVersion: 2;
  /** `name@range` -> `name@version` */
  specifiers: Record<string, string>;
  /** keyed by `name@version` */
  packages: Record<string, LockfilePackage>;
}

export interface CacheHit {
  source: 'pnpm' | 'npm' | 'yarn' | 'store';
  kind: 'directory' | 'tarball';
  path: string;
  integrity?: string;
}

export interface StoreStats {
  storeDir: string;
  packageCount: number;
  approxBytes: number;
  caches: {
    pnpm: string | null;
    npm: string | null;
    yarn: string | null;
  };
}

export interface InstallOptions {
  cwd: string;
  production?: boolean;
  onProgress?: OnProgress;
}

export interface ProgressEvent {
  phase: 'resolve' | 'fetch';
  done: number;
  /** unknown while resolving */
  total?: number;
  name: string;
}

export type OnProgress = (event: ProgressEvent) => void;
