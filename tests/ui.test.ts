import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { installProject } from '../src/install/engine.js';
import { createProgress, progressBar } from '../src/ui/progress.js';
import { createUi } from '../src/ui/terminal.js';
import type { ProgressEvent } from '../src/types.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

const CLI = path.resolve('dist/cli.js');
const tty = { isTTY: true, columns: 80 };
const pipe = { isTTY: false };
const linux = { platform: 'linux' as const };

describe('terminal styling', () => {
  it('colours only a terminal that allows it', () => {
    expect(createUi(tty, {}, linux).green('ok')).toBe('\u001b[32mok\u001b[39m');
    for (const ui of [
      createUi(pipe, {}, linux),
      createUi(tty, { NO_COLOR: '1' }, linux),
      createUi(tty, { TERM: 'dumb' }, linux),
    ]) {
      expect(ui.green('ok')).toBe('ok');
      expect(ui.animate).toBe(false);
    }
  });

  it('does not animate in CI', () => {
    expect(createUi(tty, { CI: 'true' }, linux).animate).toBe(false);
  });

  it('uses ASCII on an old Windows console only', () => {
    expect(createUi(tty, {}, { platform: 'win32' }).symbols.ok).toBe('+');
    expect(createUi(tty, { WT_SESSION: '1' }, { platform: 'win32' }).symbols.ok).toBe('✔');
    expect(createUi(pipe, {}, linux).symbols.ok).toBe('✔');
  });

  it('draws a progress bar', () => {
    const ui = createUi(pipe, {}, linux);
    expect(progressBar(ui, 1, 2, 10)).toBe('█████░░░░░');
    expect(progressBar(ui, 0, 0, 4)).toBe('░░░░');
  });

  it('prints only the finished line when not animating', () => {
    let out = '';
    const stream = { isTTY: false, write: (text: string) => (out += text) };
    const progress = createProgress(createUi(stream, {}, linux), stream);
    progress.update('Fetching', 1, 2, 'x');
    progress.finish('Fetched', '2 packages');
    expect(out).toMatch(/^ {2}✔ Fetched {3}2 packages +\d+\.\ds\n$/);
  });

  it('says 1 package while resolving', () => {
    let out = '';
    const stream = { isTTY: true, columns: 80, write: (text: string) => (out += text) };
    const progress = createProgress(createUi(stream, {}, linux), stream);
    progress.update('Resolving', 1, undefined, 'x');
    progress.stop();
    expect(out).toContain('1 package ');
    expect(out).not.toContain('1 packages');
  });

  it('keeps an animated line inside the terminal and free of registry escapes', () => {
    let out = '';
    const stream = { isTTY: true, columns: 30, write: (text: string) => (out += text) };
    const progress = createProgress(createUi(stream, {}, linux), stream);
    progress.update('Fetching', 1, 200, `a\u001b[2J${'b'.repeat(100)}`);
    progress.finish('Fetched', '200 packages');
    const lines = out.split('\r').map((line) => line.replace(/\u001b\[[0-9;]*[mK]/g, ''));
    expect(out).not.toContain('\u001b[2J');
    expect(Math.max(...lines.map((line) => line.replace(/\n/g, '').length))).toBeLessThan(30);
  });
});

describe('command output', () => {
  let box: ReturnType<typeof createSandbox>;
  let server: http.Server;

  beforeEach(async () => {
    box = createSandbox();
    const registry = await startRegistry(box.tmp, {
      app: { '1.0.0': { manifest: { dependencies: { leaf: '1.0.0' } } } },
      leaf: { '1.0.0': {} },
    });
    server = registry.server;
    process.env.npm_config_registry = registry.url;
  });

  afterEach(() => {
    server.close();
    box.dispose();
  });

  async function cli(...args: string[]): Promise<string> {
    const env = { ...process.env, CI: '', NO_COLOR: '' };
    const { stdout } = await promisify(execFile)(process.execPath, [CLI, ...args], {
      cwd: box.project,
      env,
    });
    return stdout;
  }

  it('reports progress while installing', async () => {
    fs.writeFileSync(path.join(box.project, 'package.json'), '{"dependencies":{"app":"1.0.0"}}');
    const events: ProgressEvent[] = [];
    await installProject({ cwd: box.project, onProgress: (event) => events.push(event) });
    // each package is reported when it starts and when it is done
    expect(events.filter((e) => e.phase === 'resolve').map((e) => e.done)).toEqual([0, 1, 1, 2]);
    expect(events.filter((e) => e.phase === 'fetch').map((e) => e.done)).toEqual([0, 1, 1, 2]);
  });

  const built = fs.existsSync(CLI) ? it : it.skip;

  built('shows a plain summary for add and remove when redirected', async () => {
    const added = await cli('add', 'app');
    expect(added).toContain('pkgm  add app');
    expect(added).toContain('+ app  1.0.0');
    expect(added).toMatch(/✔ Done in \d/);
    expect(added).toMatch(/Resolved[\s\S]*Fetched[\s\S]*\+ app[\s\S]*Done in/);
    expect(added).not.toContain('\u001b');
    const removed = await cli('remove', 'app');
    expect(removed).toContain('- app');
    expect(removed).toContain('Removed 1 package');
  });

  built('lists the commands in help and the store in status', async () => {
    const help = await cli('help');
    for (const word of ['install', 'add', 'remove', 'store status', '--preview']) {
      expect(help).toContain(word);
    }
    expect(help).not.toContain('\u001b');
    expect(await cli('store', 'status')).toMatch(/pkgm {2}store status[\s\S]*packages +0/);
  });
});
