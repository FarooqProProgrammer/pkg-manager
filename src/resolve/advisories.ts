import http from 'node:http';
import https from 'node:https';
import semver from 'semver';
import { registryBase } from './registry.js';

export interface Advisory {
  name: string;
  version: string;
  severity: string;
  title: string;
  url: string;
}

function postJson(url: string, body: unknown, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const data = JSON.stringify(body);
    const req = lib.request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          'User-Agent': 'pkgm/0.1.0',
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

/** null means the check could not run */
export async function fetchAdvisories(
  packages: Record<string, string[]>,
  timeoutMs = 10_000,
): Promise<Advisory[] | null> {
  if (!Object.keys(packages).length) return [];
  try {
    const url = `${registryBase()}/-/npm/v1/security/advisories/bulk`;
    const reply = await postJson(url, packages, timeoutMs);
    if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;

    const found: Advisory[] = [];
    for (const [name, entries] of Object.entries(reply)) {
      if (!Array.isArray(entries)) return null;
      for (const entry of entries) {
        const { severity, title, url: link, vulnerable_versions: range } = entry ?? {};
        // An entry we cannot read must not be counted as "nothing found".
        if ([severity, title, link, range].some((value) => typeof value !== 'string')) return null;
        if (semver.validRange(range, { loose: true }) === null) return null;
        for (const version of Object.hasOwn(packages, name) ? packages[name] : []) {
          if (semver.satisfies(version, range, { includePrerelease: true, loose: true })) {
            found.push({ name, version, severity, title, url: link });
          }
        }
      }
    }
    return found;
  } catch {
    return null;
  }
}
