import fs from 'node:fs';
import path from 'node:path';
import {
  emptyLockfile,
  lockEntry,
  lockfilePath,
  packageKey,
  readLockfile,
  writeLockfile,
} from '../lockfile/read-write.js';
import { collectDeps, readPackageJson, writePackageJson } from '../package-json.js';
import { resolvePackage } from '../resolve/registry.js';
import type { PackageJson } from '../types.js';
import { installProject, type InstallReport } from './engine.js';
import { resolveTree, type Tree } from './resolve-tree.js';

export interface AddPlan {
  cwd: string;
  /** `name@version` of each package asked for */
  requested: string[];
  /** with the new entries */
  packageJson: PackageJson;
  /** package.json as read */
  originalText: string;
  before: Tree;
  after: Tree;
}

export function parseSpec(spec: string): { name: string; range: string } {
  // The first character may be the "@" of a scope.
  const at = spec.indexOf('@', 1);
  return at > 0
    ? { name: spec.slice(0, at), range: spec.slice(at + 1) }
    : { name: spec, range: 'latest' };
}

const readText = (cwd: string) => fs.readFileSync(path.join(cwd, 'package.json'), 'utf8');

/** Work out what `add` would do. Writes nothing. */
export async function planAdd(cwd: string, specs: string[], asDev = false): Promise<AddPlan> {
  const current = readPackageJson(cwd);
  const originalText = readText(cwd);
  const previous = readLockfile(cwd);
  if (!previous && fs.existsSync(lockfilePath(cwd))) {
    throw new Error('Cannot read pkgm-lock.json');
  }

  const optional = Object.keys(current.optionalDependencies || {});
  const before = await resolveTree(collectDeps(current), previous || emptyLockfile(), optional);

  const packageJson = structuredClone(current);
  const field = asDev ? 'devDependencies' : 'dependencies';
  const seeded = structuredClone(before.lockfile);
  const requested: string[] = [];
  for (const spec of specs) {
    const { name, range } = parseSpec(spec);
    const resolved = await resolvePackage(name, range);
    const wanted = `^${resolved.version}`;
    const key = packageKey(resolved.name, resolved.version);
    packageJson[field] = { ...packageJson[field], [resolved.name]: wanted };
    seeded.specifiers[packageKey(resolved.name, wanted)] = key;
    seeded.packages[key] = lockEntry(resolved);
    requested.push(key);
  }

  const after = await resolveTree(collectDeps(packageJson), seeded, optional);
  return { cwd, requested, packageJson, originalText, before, after };
}

/** Install exactly what was planned. */
export async function applyAdd(plan: AddPlan): Promise<InstallReport> {
  if (readText(plan.cwd) !== plan.originalText) {
    throw new Error('package.json changed, run the command again');
  }
  writePackageJson(plan.cwd, plan.packageJson);
  writeLockfile(plan.cwd, plan.after.lockfile);
  return installProject({ cwd: plan.cwd });
}
