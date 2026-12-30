import https from 'node:https';
import http from 'node:http';
import semver from 'semver';
import type { ResolvedPackage } from '../types.js';

export function registryBase(): string {
  return (process.env.npm_config_registry || 'https://registry.npmjs.org').replace(/\/$/, '');
}

function fetchJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(
      url,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'pkgm/0.1.0',
        },
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          fetchJson<T>(res.headers.location).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
          res.resume();
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
  });
}

export function fetchBuffer(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(
      url,
      { headers: { 'User-Agent': 'pkgm/0.1.0' } },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          fetchBuffer(res.headers.location).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
          res.resume();
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      },
    );
    req.on('error', reject);
  });
}

interface PackumentVersion {
  name: string;
  version: string;
  dist: {
    tarball: string;
    integrity?: string;
    shasum?: string;
    unpackedSize?: number;
  };
  scripts?: Record<string, string>;
  deprecated?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
  libc?: string[];
}

interface Packument {
  name: string;
  'dist-tags'?: Record<string, string>;
  versions: Record<string, PackumentVersion>;
  time?: Record<string, string>;
}

export interface VersionInfo {
  unpackedSize?: number;
  /** only preinstall, install and postinstall */
  installScripts: Record<string, string>;
  deprecated?: string;
  published?: string;
}

const packuments = new Map<string, Promise<Packument>>();

/** One request per package per run. */
function fetchPackument(name: string): Promise<Packument> {
  // Scoped: @scope/name → @scope%2Fname
  const urlName = name.startsWith('@')
    ? `@${name.slice(1).replace('/', '%2F')}`
    : encodeURIComponent(name);
  const url = `${registryBase()}/${urlName}`;

  let packument = packuments.get(url);
  if (!packument) {
    packument = fetchJson<Packument>(url);
    packuments.set(url, packument);
    packument.catch(() => packuments.delete(url));
  }
  return packument;
}

/** null when the metadata is not available */
export async function versionInfo(name: string, version: string): Promise<VersionInfo | null> {
  try {
    const packument = await fetchPackument(name);
    const meta = packument.versions[version];
    if (!meta) return null;
    const installScripts: Record<string, string> = {};
    for (const script of ['preinstall', 'install', 'postinstall']) {
      const command = meta.scripts?.[script];
      if (command) installScripts[script] = command;
    }
    return {
      unpackedSize: meta.dist.unpackedSize,
      installScripts,
      deprecated: meta.deprecated,
      published: packument.time?.[version],
    };
  } catch {
    return null;
  }
}

export async function resolvePackage(name: string, range: string): Promise<ResolvedPackage> {
  const packument = await fetchPackument(name);
  const versions = Object.keys(packument.versions);

  let version: string | null = null;
  if (range === 'latest' || range === '*' || range === '') {
    version = packument['dist-tags']?.latest || semver.maxSatisfying(versions, '*');
  } else if (semver.valid(range)) {
    version = packument.versions[range] ? range : null;
  } else if (semver.validRange(range)) {
    version = semver.maxSatisfying(versions, range);
  } else if (packument['dist-tags']?.[range]) {
    version = packument['dist-tags'][range];
  }

  if (!version || !packument.versions[version]) {
    throw new Error(`No version of ${name} matches ${range}`);
  }

  const meta = packument.versions[version];
  const integrity =
    meta.dist.integrity ||
    (meta.dist.shasum ? `sha1-${Buffer.from(meta.dist.shasum, 'hex').toString('base64')}` : '');

  if (!integrity) {
    throw new Error(`No integrity for ${name}@${version}`);
  }

  // The registry repeats optional dependencies under `dependencies`.
  const optionalDependencies = { ...(meta.optionalDependencies || {}) };
  const dependencies = { ...(meta.dependencies || {}) };
  for (const dep of Object.keys(optionalDependencies)) delete dependencies[dep];

  return {
    name: meta.name || name,
    version: meta.version,
    resolved: meta.dist.tarball,
    integrity,
    dependencies,
    optionalDependencies,
    os: meta.os,
    cpu: meta.cpu,
    libc: meta.libc,
  };
}
