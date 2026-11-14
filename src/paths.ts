import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function homeDir(): string {
  return process.env.PKGM_HOME || path.join(os.homedir(), '.pkgm');
}

export function storeDir(): string {
  return path.join(homeDir(), 'store');
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function npmCacheDir(): string | null {
  const candidates = [
    process.env.NPM_CONFIG_CACHE,
    process.env.npm_config_cache,
    path.join(os.homedir(), '.npm'),
  ].filter(Boolean) as string[];

  for (const base of candidates) {
    const cacache = path.join(base, '_cacache');
    if (fs.existsSync(cacache)) return cacache;
    if (fs.existsSync(base)) return base;
  }
  return null;
}

export function pnpmStoreDir(): string | null {
  const candidates = [
    process.env.PNPM_STORE_PATH,
    process.env.PNPM_HOME ? path.join(process.env.PNPM_HOME, 'store') : null,
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'pnpm', 'store')
      : path.join(os.homedir(), '.local', 'share', 'pnpm', 'store'),
    path.join(os.homedir(), '.pnpm-store'),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

export function yarnCacheDir(): string | null {
  const candidates = [
    process.env.YARN_CACHE_FOLDER,
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Yarn', 'Cache')
      : path.join(os.homedir(), '.cache', 'yarn'),
    path.join(os.homedir(), '.yarn', 'cache'),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}
