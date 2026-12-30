import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { askTerminal, runAdd } from '../src/commands/add.js';
import { runInstall } from '../src/commands/install.js';
import { installProject } from '../src/install/engine.js';
import { applyAdd, planAdd } from '../src/install/plan-add.js';
import { buildPreview, renderPreview } from '../src/install/preview.js';
import { createProgress } from '../src/ui/progress.js';
import { createUi } from '../src/ui/terminal.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

describe('left-over problems', () => {
  let box: ReturnType<typeof createSandbox>;
  let server: http.Server;
  let output: string;
  const log = console.log;

  beforeEach(async () => {
    box = createSandbox();
    const registry = await startRegistry(box.tmp, {
      leaf: { '1.0.0': {}, '2.0.0': {} },
      opt: { '1.0.0': { manifest: { optionalDependencies: { gone: '1.0.0' } } } },
    });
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

  const file = (name = 'package.json') => path.join(box.project, name);
  const read = () => fs.readFileSync(file(), 'utf8');

  it('names skipped optional packages after add and install', async () => {
    await runAdd(box.project, ['opt']);
    expect(output).toContain('Skipped optional package gone@1.0.0');
    output = '';
    await runInstall(box.project);
    expect(output).toContain('Skipped optional package gone@1.0.0');
  });

  it('writes package.json only once the packages are installed', async () => {
    const before = read();
    const plan = await planAdd(box.project, ['leaf']);
    let during = '';
    await applyAdd(plan, () => (during = read()));
    expect(during).toBe(before);
    expect(read()).toContain('"leaf"');
  });

  it('stops if the lockfile changed since planning', async () => {
    const plan = await planAdd(box.project, ['leaf']);
    fs.writeFileSync(file(), '{"dependencies":{"leaf":"1.0.0"}}');
    await installProject({ cwd: box.project });
    fs.writeFileSync(file(), plan.originalText);
    await expect(applyAdd(plan)).rejects.toThrow('pkgm-lock.json changed');
  });

  it('counts a package named twice once, keeping the last', async () => {
    const plan = await planAdd(box.project, ['leaf@1.0.0', 'leaf@2.0.0']);
    expect(plan.requested).toEqual(['leaf@2.0.0']);
  });

  it('says the size is unknown instead of 0 B', async () => {
    const text = renderPreview(await buildPreview(await planAdd(box.project, ['leaf'])));
    expect(text).toContain('size unknown');
    expect(text).not.toContain('0 B');
  });

  it('clears the spinner line on Ctrl-C', () => {
    let out = '';
    let interrupted = 0;
    const stream = { isTTY: true, columns: 80, write: (text: string) => (out += text) };
    const ui = createUi(stream, {}, { platform: 'linux' });
    const progress = createProgress(ui, stream, () => (interrupted += 1));
    progress.update('Fetching', 0, 1, 'x');
    process.emit('SIGINT');
    expect(out.endsWith('\r\u001b[2K')).toBe(true);
    expect(interrupted).toBe(1);
    progress.stop();
  });

  it('stops listening for Ctrl-C once the line is finished', () => {
    const stream = { isTTY: true, columns: 80, write: () => true };
    const progress = createProgress(createUi(stream, {}, { platform: 'linux' }), stream);
    const before = process.listenerCount('SIGINT');
    progress.update('Fetching', 0, 1, 'x');
    progress.finish('Fetched', '1');
    expect(process.listenerCount('SIGINT')).toBe(before);
  });

  it.each([
    ['an answer', 'y\n', 'y'],
    ['the end of input', null, ''],
    ['Ctrl-C', '\u0003', ''],
  ])('reads %s at the prompt', async (_name, typed, answer) => {
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {} });
    const result = askTerminal('? ', input, Object.assign(new PassThrough(), { isTTY: true }));
    if (typed === null) input.end();
    else input.write(typed);
    expect(await result).toBe(answer);
  });
});
