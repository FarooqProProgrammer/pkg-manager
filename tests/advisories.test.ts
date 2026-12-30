import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchAdvisories } from '../src/resolve/advisories.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

const REPLY = {
  x: [{ severity: 'high', title: 'Bad', url: 'https://a', vulnerable_versions: '<2.0.0' }],
};

describe('advisory check', () => {
  let box: ReturnType<typeof createSandbox>;
  let server: http.Server | undefined;

  beforeEach(() => {
    box = createSandbox();
  });

  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    box.dispose();
  });

  async function serve(options: { advisories?: unknown; advisoryStatus?: number }) {
    const registry = await startRegistry(box.tmp, {}, options);
    server = registry.server;
    process.env.npm_config_registry = registry.url;
    return registry.advisoryRequests;
  }

  it('matches advisories to the versions sent', async () => {
    const sent = await serve({ advisories: REPLY });
    expect(await fetchAdvisories({ x: ['1.0.0', '2.0.0'] })).toEqual([
      { name: 'x', version: '1.0.0', severity: 'high', title: 'Bad', url: 'https://a' },
    ]);
    expect(sent).toEqual([{ x: ['1.0.0', '2.0.0'] }]);
  });

  it('sends nothing for an empty list', async () => {
    const sent = await serve({});
    expect(await fetchAdvisories({})).toEqual([]);
    expect(sent).toEqual([]);
  });

  it.each([
    ['an error status', { advisoryStatus: 404 }],
    ['HTML', { advisories: '<html>' }],
    ['an array', { advisories: '[1]' }],
    ['a wrong entry', { advisories: '{"x":"no"}' }],
    ['a wrong item', { advisories: '{"x":[null]}' }],
  ])('returns null for %s', async (_label, options) => {
    await serve(options);
    expect(await fetchAdvisories({ x: ['1.0.0'] })).toBeNull();
  });

  it('returns null on a timeout', async () => {
    server = http.createServer(() => undefined);
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    process.env.npm_config_registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await fetchAdvisories({ x: ['1.0.0'] }, 100)).toBeNull();
  });
});
