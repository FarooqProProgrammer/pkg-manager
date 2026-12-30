import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import * as tar from 'tar';

export interface FakeVersion {
  /** extra package.json and registry metadata fields */
  manifest?: Record<string, unknown>;
  files?: Record<string, string>;
  unpackedSize?: number;
  published?: string;
}

/** Serve packuments and tarballs for `packages` from memory. */
export async function startRegistry(
  tmp: string,
  packages: Record<string, Record<string, FakeVersion>>,
  options: { advisories?: unknown; advisoryStatus?: number } = {},
): Promise<{ url: string; server: http.Server; requests: string[]; advisoryRequests: unknown[] }> {
  const tarballs = new Map<string, Buffer>();
  const packuments = new Map<string, unknown>();
  const requests: string[] = [];
  const advisoryRequests: unknown[] = [];
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url!.slice(1));
    requests.push(url);
    if (req.method === 'POST' && url === '-/npm/v1/security/advisories/bulk') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        advisoryRequests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        const reply = options.advisories ?? {};
        res.statusCode = options.advisoryStatus ?? 200;
        res.end(typeof reply === 'string' ? reply : JSON.stringify(reply));
      });
      return undefined;
    }
    const body = tarballs.get(url);
    if (body) return res.end(body);
    const doc = packuments.get(url);
    res.statusCode = doc ? 200 : 404;
    return res.end(JSON.stringify(doc ?? {}));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  for (const [name, versions] of Object.entries(packages)) {
    const time: Record<string, string> = {};
    const doc = { name, versions: {} as Record<string, unknown>, 'dist-tags': {} as object, time };
    for (const [version, fake] of Object.entries(versions)) {
      const { manifest = {}, files = {}, unpackedSize, published } = fake;
      if (published) time[version] = published;
      const root = fs.mkdtempSync(path.join(tmp, 'src-'));
      const dir = path.join(root, 'package');
      fs.mkdirSync(dir);
      const all = { 'package.json': JSON.stringify({ name, version, ...manifest }), ...files };
      for (const [file, content] of Object.entries(all)) {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), content);
      }
      const archive = path.join(root, 'pkg.tgz');
      await tar.c({ gzip: true, file: archive, cwd: root }, ['package']);
      const bytes = fs.readFileSync(archive);
      const id = `t/${name}-${version}.tgz`;
      tarballs.set(id, bytes);
      const integrity = `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;
      doc.versions[version] = {
        name,
        version,
        ...manifest,
        dist: { integrity, tarball: `${url}/${id}`, unpackedSize },
      };
      doc['dist-tags'] = { latest: version };
    }
    packuments.set(name, doc);
  }

  return { url, server, requests, advisoryRequests };
}
