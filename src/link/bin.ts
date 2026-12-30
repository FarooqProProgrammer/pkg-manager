import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { assertPackageName } from '../package-name.js';

const MARKER = 'pkgm shim';
// A plain file name: no separators, drive colon or leading dot.
const COMMAND_NAME = /^[^./\\:][^/\\:]*$/;

/** Launchers for cmd.exe and for sh on Windows, or null if the path cannot be quoted safely. */
export function windowsShims(target: string, firstLine: string): { cmd: string; sh: string } | null {
  if (/["%$`\r\n]/.test(target)) return null;

  const shebang = /^#!\s*(?:\S*\/env\s+(?:-S\s+)?)?(\S+)/.exec(firstLine)?.[1].split('/').pop();
  let program = shebang && /^[\w.+-]+$/.test(shebang) ? shebang : '';
  if (!program && (shebang || /\.[cm]?js$/.test(target))) program = 'node';

  const run = program ? `"${program}" ` : '';
  const posix = target.replace(/\\/g, '/');
  return {
    cmd: `@ECHO off\r\nREM ${MARKER}\r\n${run}"%~dp0\\${target}" %*\r\n`,
    sh:
      `#!/bin/sh\n# ${MARKER}\n` +
      `basedir=$(dirname "$(echo "$0" | sed -e 's,\\\\,/,g')")\n` +
      `exec ${run}"$basedir/${posix}" "$@"\n`,
  };
}

/** command name -> file to run, for the given direct dependencies */
function findCommands(nodeModules: string, names: string[]): Map<string, string> {
  const commands = new Map<string, string>();
  for (const name of [...names].sort()) {
    assertPackageName(name);
    let dir: string;
    let bin: unknown;
    try {
      dir = fs.realpathSync(path.join(nodeModules, ...name.split('/')));
      bin = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).bin;
    } catch {
      continue; // not installed, for example an optional dependency for another platform
    }
    if (typeof bin === 'string') bin = { [name.split('/').pop()!]: bin };

    for (const [command, file] of Object.entries((bin || {}) as Record<string, unknown>)) {
      if (!COMMAND_NAME.test(command) || typeof file !== 'string') continue;
      const target = path.resolve(dir, file);
      try {
        // realpath: a symlink inside the package must not lead out of it
        const real = fs.realpathSync(target);
        if (!real.startsWith(dir + path.sep) || !fs.statSync(real).isFile()) continue;
      } catch {
        continue; // the file is not there
      }
      if (!commands.has(command) || command === name) commands.set(command, target);
    }
  }
  return commands;
}

function madeByPkgm(entry: string, virtualStore: string): boolean {
  const stat = fs.lstatSync(entry);
  if (stat.isSymbolicLink()) {
    return path.resolve(path.dirname(entry), fs.readlinkSync(entry)).startsWith(virtualStore);
  }
  return stat.isFile() && fs.readFileSync(entry, 'utf8').includes(MARKER);
}

async function writeCommand(binDir: string, command: string, target: string): Promise<void> {
  const dest = path.join(binDir, command);
  if (process.platform !== 'win32') {
    await fsp.chmod(target, (await fsp.stat(target)).mode | 0o111);
    await fsp.rm(dest, { force: true });
    await fsp.symlink(path.relative(binDir, target), dest);
    return;
  }
  const firstLine = (await fsp.readFile(target, 'utf8')).split(/\r?\n/, 1)[0];
  const shims = windowsShims(path.relative(binDir, target), firstLine);
  if (!shims) return;
  await fsp.writeFile(`${dest}.cmd`, shims.cmd);
  await fsp.writeFile(dest, shims.sh);
}

/** Make `node_modules/.bin` hold the commands of the direct dependencies `names`. */
export async function linkBins(nodeModulesDir: string, names: string[]): Promise<void> {
  if (!fs.existsSync(nodeModulesDir)) return;
  const nodeModules = fs.realpathSync(nodeModulesDir);
  const binDir = path.join(nodeModules, '.bin');
  const virtualStore = path.join(nodeModules, '.pkgm') + path.sep;
  const commands = findCommands(nodeModules, names);

  if (fs.existsSync(binDir)) {
    for (const entry of await fsp.readdir(binDir)) {
      const full = path.join(binDir, entry);
      if (!commands.has(entry.replace(/\.cmd$/, '')) && madeByPkgm(full, virtualStore)) {
        await fsp.rm(full, { force: true });
      }
    }
  }

  if (commands.size) await fsp.mkdir(binDir, { recursive: true });
  for (const [command, target] of commands) await writeCommand(binDir, command, target);
}
