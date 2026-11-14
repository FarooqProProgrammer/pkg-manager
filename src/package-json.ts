import fs from 'node:fs';
import path from 'node:path';
import type { PackageJson } from './types.js';

export function readPackageJson(cwd: string): PackageJson {
  const file = path.join(cwd, 'package.json');
  if (!fs.existsSync(file)) {
    throw new Error(`No package.json in ${cwd}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')) as PackageJson;
}

export function writePackageJson(cwd: string, pkg: PackageJson): void {
  const file = path.join(cwd, 'package.json');
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

export function collectDeps(
  pkg: PackageJson,
  production = false,
): Record<string, string> {
  return {
    ...(pkg.dependencies || {}),
    ...(production ? {} : pkg.devDependencies || {}),
    ...(pkg.optionalDependencies || {}),
  };
}
