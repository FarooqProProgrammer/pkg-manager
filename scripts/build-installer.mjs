import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = path.join(root, 'dist', 'pkgm.exe');
const iss = path.join(root, 'installer', 'pkgm.iss');
const releaseDir = path.join(root, 'release');

if (!fs.existsSync(exe)) {
  console.error('Missing dist/pkgm.exe — run npm run build:exe first');
  process.exit(1);
}

fs.mkdirSync(releaseDir, { recursive: true });

const candidates = [
  process.env.ISCC,
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
].filter(Boolean);

const iscc = candidates.find((p) => fs.existsSync(p));
if (!iscc) {
  console.error(
    'Inno Setup not found. Install from https://jrsoftware.org/isinfo.php then re-run.\n' +
      'Standalone binary is ready at dist\\pkgm.exe',
  );
  process.exit(1);
}

const result = spawnSync(iscc, [iss], { stdio: 'inherit', cwd: root });
if (result.status !== 0) process.exit(result.status || 1);

const setup = path.join(releaseDir, 'pkgm-setup.exe');
if (fs.existsSync(setup)) console.log(`Built ${setup}`);
else console.log('Inno Setup finished (check release/)');
