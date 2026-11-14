import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'src', 'cli.ts');
const outDir = path.join(root, 'dist');
const exe = path.join(outDir, 'pkgm.exe');

fs.mkdirSync(outDir, { recursive: true });

function resolveBun() {
  const fromEnv = process.env.BUN;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const which = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['bun'], {
    encoding: 'utf8',
  });
  const first = (which.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
  if (first) return first;
  return 'bun';
}

const bun = resolveBun();
console.log(`Compiling standalone exe with ${bun}...`);

const result = spawnSync(
  bun,
  ['build', '--compile', '--target=bun-windows-x64', entry, '--outfile', exe],
  { stdio: 'inherit', cwd: root, shell: process.platform === 'win32' },
);

if (result.status !== 0) {
  console.error('bun compile failed. Is Bun installed? https://bun.sh');
  process.exit(result.status || 1);
}

if (!fs.existsSync(exe)) {
  console.error('pkgm.exe was not produced');
  process.exit(1);
}

const sizeMb = (fs.statSync(exe).size / (1024 * 1024)).toFixed(1);
console.log(`Built ${exe} (${sizeMb} MB)`);
