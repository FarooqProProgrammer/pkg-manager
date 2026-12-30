import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { runRemove } from '../src/commands/remove.js';
import { installProject } from '../src/install/engine.js';
import { applyAdd, planAdd } from '../src/install/plan-add.js';
import { buildPreview, renderPreview } from '../src/install/preview.js';
import { createProgress } from '../src/ui/progress.js';
import { createUi } from '../src/ui/terminal.js';
import type { ProgressEvent } from '../src/types.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

const published = '2020-01-01T00:00:00.000Z';

describe('CLI UI: review findings', () => {
  let box: ReturnType<typeof createSandbox>;
  let server: http.Server;
  let output: string;
  const log = console.log;

  beforeEach(async () => {
    box = createSandbox();
    const registry = await startRegistry(
      box.tmp,
      {
        bad: { '1.0.0': { published, manifest: { scripts: { postinstall: 'x' } } } },
        top: { '1.0.0': { published, manifest: { dependencies: { bad: '1.0.0' } } } },
      },
      {
        advisories: {
          bad: [{ severity: 'critical', title: 'T', url: 'u', vulnerable_versions: '*' }],
        },
      },
    );
    server = registry.server;
    process.env.npm_config_registry = registry.url;
    output = '';
    console.log = (...args: unknown[]) => {
      output += `${args.join(' ')}\n`;
    };
  });

  afterEach(() => {
    console.log = log;
    server.close();
    box.dispose();
  });

  const file = () => path.join(box.project, 'package.json');
  const setDeps = (dependencies: object) =>
    fs.writeFileSync(file(), JSON.stringify({ dependencies }));
  const preview = async (spec: string) => buildPreview(await planAdd(box.project, [spec]));

  it('checks the package asked for even when it is already locked', async () => {
    setDeps({ bad: '^1.0.0' });
    await installProject({ cwd: box.project });
    const report = await preview('bad');
    expect(report.newPackages).toBe(0);
    expect(report.vulnerabilities).toHaveLength(1);
    expect(report.installScripts).toHaveLength(1);
  });

  it('says which packages were not rechecked', async () => {
    setDeps({ top: '^1.0.0' });
    await installProject({ cwd: box.project });
    const text = renderPreview(await preview('top'));
    expect(text).toContain('1 package already in the project was not rechecked');
  });

  it('reports progress before the slow work, not only after it', async () => {
    setDeps({ top: '1.0.0' });
    const events: ProgressEvent[] = [];
    await installProject({ cwd: box.project, onProgress: (event) => events.push(event) });
    expect(events[0]).toMatchObject({ phase: 'resolve', done: 0, name: 'top' });
    expect(events.find((e) => e.phase === 'fetch')).toMatchObject({ done: 0, total: 2 });
  });

  it('can show a phase that has nothing to count', () => {
    let out = '';
    const stream = { isTTY: true, columns: 80, write: (text: string) => (out += text) };
    const progress = createProgress(createUi(stream, {}, { platform: 'linux' }), stream);
    progress.update('Checking');
    progress.stop();
    expect(out).toContain('Checking');
    expect(out).not.toContain('package');
  });

  it('does not report removing what is not a dependency', async () => {
    setDeps({ bad: '1.0.0' });
    await installProject({ cwd: box.project });
    await runRemove(box.project, ['bad', 'bad', 'nope']);
    expect(output).toContain('nope is not a dependency');
    expect(output).toContain('Removed 1 package');
    expect(output.match(/- bad/g)).toHaveLength(1);
  });

  it('restores package.json when the download fails', async () => {
    const before = fs.readFileSync(file(), 'utf8');
    const plan = await planAdd(box.project, ['bad']);
    server.close();
    server.closeAllConnections();
    await expect(applyAdd(plan)).rejects.toThrow();
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
  });

  it('keeps to ASCII on an old Windows console', async () => {
    const ui = createUi({ isTTY: false }, {}, { platform: 'win32' });
    expect(renderPreview(await preview('bad'), ui)).toMatch(/^[\x00-\x7f]*$/);
  });

  it('follows the terminal width when it changes', () => {
    const stream = { isTTY: true, columns: 80 };
    const ui = createUi(stream, {}, { platform: 'linux' });
    stream.columns = 30;
    expect(ui.columns).toBe(30);
  });
});
