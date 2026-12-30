import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runAdd, type AddOptions } from '../src/commands/add.js';
import { startRegistry } from './helpers/registry.js';
import { createSandbox } from './helpers/sandbox.js';

const CLI = path.resolve('dist/cli.js');

describe('add --preview command', () => {
  let box: ReturnType<typeof createSandbox>;
  let server: http.Server;
  let output: string;
  const log = console.log;

  beforeEach(async () => {
    box = createSandbox();
    const registry = await startRegistry(box.tmp, {
      app: { '1.0.0': {} },
      other: { '1.0.0': {} },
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

  const read = () => fs.readFileSync(path.join(box.project, 'package.json'), 'utf8');
  const installed = (name: string) =>
    fs.existsSync(path.join(box.project, 'node_modules', name, 'package.json'));
  const add = (options: AddOptions, specs = ['app']) =>
    runAdd(box.project, specs, false, { preview: true, interactive: true, ...options });
  const never = async (): Promise<string> => {
    throw new Error('asked');
  };

  it.each(['', 'n', 'nope'])('installs nothing when the answer is %j', async (answer) => {
    const before = read();
    await add({ ask: async () => answer });
    expect(read()).toBe(before);
    expect(fs.existsSync(path.join(box.project, 'node_modules'))).toBe(false);
    expect(output).toContain('Nothing was installed.');
  });

  it.each(['y', 'YES'])('installs on %j', async (answer) => {
    await add({ ask: async () => answer });
    expect(installed('app')).toBe(true);
  });

  it('without a terminal asks nothing and installs nothing', async () => {
    await add({ interactive: false, ask: never });
    expect(installed('app')).toBe(false);
    expect(output).toContain('would add 1 package');
  });

  it('--yes installs without asking', async () => {
    await add({ yes: true, interactive: false, ask: never });
    expect(installed('app')).toBe(true);
  });

  it('previews several packages together', async () => {
    const questions: string[] = [];
    const ask = async (question: string) => {
      questions.push(question);
      return 'y';
    };
    await add({ ask }, ['app', 'other']);
    expect(questions).toEqual(['  ? Install? (y/N) ']);
    expect(installed('app') && installed('other')).toBe(true);
  });

  (fs.existsSync(CLI) ? it : it.skip)('rejects a misspelled option', async () => {
    const before = read();
    const run = promisify(execFile)(process.execPath, [CLI, 'add', 'app', '--previw'], {
      cwd: box.project,
    });
    await expect(run).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Unknown option: --previw'),
    });
    expect(read()).toBe(before);
  });
});
