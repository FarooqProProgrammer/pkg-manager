import type http from 'node:http';
import { resolvePackage, versionInfo } from '../src/resolve/registry.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

describe('version metadata', () => {
  let box: ReturnType<typeof createSandbox>;
  let server: http.Server;
  let requests: string[];

  beforeEach(async () => {
    box = createSandbox();
    const registry = await startRegistry(box.tmp, {
      x: {
        '1.0.0': {
          unpackedSize: 1234,
          published: '2026-01-02T00:00:00.000Z',
          manifest: { deprecated: 'use y', scripts: { postinstall: 'node build.js', test: 'jest' } },
        },
      },
    });
    ({ server, requests } = registry);
    process.env.npm_config_registry = registry.url;
  });

  afterEach(() => {
    server.close();
    box.dispose();
  });

  it('returns size, scripts, deprecation and publish time', async () => {
    expect(await versionInfo('x', '1.0.0')).toEqual({
      unpackedSize: 1234,
      installScripts: { postinstall: 'node build.js' },
      deprecated: 'use y',
      published: '2026-01-02T00:00:00.000Z',
    });
  });

  it('asks the registry once per package', async () => {
    await resolvePackage('x', '^1.0.0');
    await resolvePackage('x', '1.0.0');
    await versionInfo('x', '1.0.0');
    expect(requests.filter((r) => r === 'x')).toHaveLength(1);
  });

  it('returns null when the metadata is not available', async () => {
    expect(await versionInfo('missing', '1.0.0')).toBeNull();
  });
});
