import fs from 'node:fs';
import path from 'node:path';
import {
  emptyLockfile,
  lockEntry,
  lockfilePath,
  packageKey,
  readLockfile,
} from '../lockfile/read-write.js';
import { collectDeps, readPackageJson, writePackageJson } from '../package-json.js';
import { resolvePackage } from '../resolve/registry.js';
import type { Lockfile, OnProgress, PackageJson } from '../types.js';
import { installTree, type InstallReport } from './engine.js';
import { resolveTree, type Tree } from './resolve-tree.js';

export interface AddPlan {
  cwd: string;
  /** `name@version` of each package asked for */
  requested: string[];
  /** with the new entries */
  packageJson: PackageJson;
  /** package.json as read */
  originalText: string;
  /** the lockfile as it was: what the project already has */
  locked: Lockfile;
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
export async function planAdd(
  cwd: string,
  specs: string[],
  asDev = false,
  onProgress?: OnProgress,
): Promise<AddPlan> {
  const current = readPackageJson(cwd);
  const originalText = readText(cwd);
  const previous = readLockfile(cwd);
  if (!previous && fs.existsSync(lockfilePath(cwd))) {
    throw new Error('Cannot read pkgm-lock.json');
  }

  const locked = previous || emptyLockfile();
  const packageJson = structuredClone(current);
  const field = asDev ? 'devDependencies' : 'dependencies';
  const seeded = structuredClone(locked);
  const requested: string[] = [];
  for (const spec of specs) {
    const { name, range } = parseSpec(spec);
    onProgress?.({ phase: 'resolve', done: requested.length, name });
    const resolved = await resolvePackage(name, range);
    const wanted = `^${resolved.version}`;
    const key = packageKey(resolved.name, resolved.version);
    // The other fields would override the new entry.
    for (const other of ['dependencies', 'devDependencies', 'optionalDependencies'] as const) {
      delete packageJson[other]?.[resolved.name];
    }
    packageJson[field] = { ...packageJson[field], [resolved.name]: wanted };
    seeded.specifiers[packageKey(resolved.name, wanted)] = key;
    seeded.packages[key] = lockEntry(resolved);
    requested.push(key);
  }

  const optional = Object.keys(packageJson.optionalDependencies || {});
  const after = await resolveTree(collectDeps(packageJson), seeded, optional, onProgress);
  return { cwd, requested, packageJson, originalText, locked, after };
}

/** Install exactly what was planned. */
export async function applyAdd(plan: AddPlan, onProgress?: OnProgress): Promise<InstallReport> {
  if (readText(plan.cwd) !== plan.originalText) {
    throw new Error('package.json changed, run the command again');
  }
  writePackageJson(plan.cwd, plan.packageJson);
  try {
    // Not resolved again: that could pick up something the preview did not show.
    return await installTree(plan.cwd, plan.after, undefined, onProgress);
  } catch (err) {
    fs.writeFileSync(path.join(plan.cwd, 'package.json'), plan.originalText, 'utf8');
    throw err;
  }
}
