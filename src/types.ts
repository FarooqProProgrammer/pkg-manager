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
}

export interface LockfilePackage {
  version: string;
  resolved: string;
  integrity: string;
  dependencies?: Record<string, string>;
}

export interface Lockfile {
  lockfileVersion: 1;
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
}
