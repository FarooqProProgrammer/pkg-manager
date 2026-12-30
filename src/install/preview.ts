import { formatBytes } from '../format.js';
import { keyName, packageKey } from '../lockfile/read-write.js';
import { fetchAdvisories, type Advisory } from '../resolve/advisories.js';
import { versionInfo } from '../resolve/registry.js';
import { hasPackage } from '../store/cas.js';
import type { AddPlan } from './plan-add.js';
import type { Tree } from './resolve-tree.js';

const RECENT_DAYS = 7;
const SEVERITIES = ['critical', 'high', 'moderate', 'low'];

export interface PreviewReport {
  requested: string[];
  newPackages: number;
  unpackedBytes: number;
  bytesNotInStore: number;
  sizeUnknown: number;
  /** null when the check could not run */
  vulnerabilities: (Advisory & { path: string[] })[] | null;
  installScripts: { id: string; script: string; command: string }[];
  deprecated: { id: string; message: string }[];
  recent: { id: string; ageDays: number }[];
  /** packages whose metadata was missing or incomplete */
  unchecked: string[];
}

/** `name@version` -> shortest chain of names from a requested package */
function pathsFrom(tree: Tree, requested: string[]): Map<string, string[]> {
  const links = new Map(tree.packages.map((p) => [packageKey(p.name, p.version), p.links]));
  const paths = new Map<string, string[]>();
  const starts = [...requested, ...Object.values(tree.roots)];
  const queue = starts.map((key) => ({ key, path: [keyName(key)] }));
  while (queue.length) {
    const { key, path } = queue.shift()!;
    if (paths.has(key)) continue;
    paths.set(key, path);
    for (const [name, next] of Object.entries(links.get(key) || {})) {
      queue.push({ key: next, path: [...path, name] });
    }
  }
  return paths;
}

export async function buildPreview(plan: AddPlan, now = new Date()): Promise<PreviewReport> {
  const had = new Set(plan.before.packages.map((p) => packageKey(p.name, p.version)));
  const added = plan.after.packages.filter((p) => !had.has(packageKey(p.name, p.version)));

  const report: PreviewReport = {
    requested: plan.requested,
    newPackages: added.length,
    unpackedBytes: 0,
    bytesNotInStore: 0,
    sizeUnknown: 0,
    vulnerabilities: null,
    installScripts: [],
    deprecated: [],
    recent: [],
    unchecked: [],
  };

  const versions: Record<string, string[]> = {};
  for (const pkg of added) {
    const id = packageKey(pkg.name, pkg.version);
    (versions[pkg.name] ??= []).push(pkg.version);

    const info = await versionInfo(pkg.name, pkg.version);
    const published = Date.parse(info?.published ?? '');
    if (Number.isNaN(published)) report.unchecked.push(id);
    else {
      const ageDays = Math.max(0, Math.floor((now.getTime() - published) / 86_400_000));
      if (ageDays < RECENT_DAYS) report.recent.push({ id, ageDays });
    }

    if (info?.unpackedSize === undefined) report.sizeUnknown += 1;
    else {
      report.unpackedBytes += info.unpackedSize;
      if (!hasPackage(pkg.integrity)) report.bytesNotInStore += info.unpackedSize;
    }
    for (const [script, command] of Object.entries(info?.installScripts ?? {})) {
      report.installScripts.push({ id, script, command });
    }
    if (info?.deprecated) report.deprecated.push({ id, message: info.deprecated });
  }

  const advisories = await fetchAdvisories(versions);
  if (advisories) {
    const paths = pathsFrom(plan.after, plan.requested);
    const rank = (a: Advisory) => (SEVERITIES.indexOf(a.severity) + 1 || SEVERITIES.length + 1);
    report.vulnerabilities = advisories
      .sort((a, b) => rank(a) - rank(b))
      .map((a) => ({ ...a, path: paths.get(packageKey(a.name, a.version)) ?? [a.name] }));
  }
  return report;
}

/** Text from the registry must not be able to move the cursor or reorder the line. */
export function printable(text: string): string {
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');
}

const count = (n: number) => `${n} package${n === 1 ? '' : 's'}`;

export function renderPreview(report: PreviewReport): string {
  const unknown = report.sizeUnknown ? `, size unknown for ${report.sizeUnknown}` : '';
  const lines = [
    `${printable(report.requested.join(', '))} would add ${count(report.newPackages)} ` +
      `(${formatBytes(report.unpackedBytes)} unpacked, ` +
      `${formatBytes(report.bytesNotInStore)} not yet in the store${unknown})`,
    '',
  ];

  const vulnerabilities = report.vulnerabilities;
  if (!vulnerabilities) lines.push('Vulnerabilities: could not check');
  else if (!vulnerabilities.length) lines.push('Vulnerabilities: none known');
  else {
    lines.push(`Vulnerabilities (${vulnerabilities.length})`);
    for (const v of vulnerabilities) {
      lines.push(
        `  ${printable(v.severity).padEnd(10)}${printable(`${v.name}@${v.version}`)}` +
          `    ${printable(v.title)}    ${printable(v.url)}`,
        `            via ${printable(v.path.join(' > '))}`,
      );
    }
  }

  // With metadata missing, finding nothing does not mean there is nothing.
  const incomplete = report.unchecked.length > 0;
  if (!report.installScripts.length) {
    lines.push(`Install scripts: ${incomplete ? 'none found' : 'none'}`);
  } else {
    lines.push(
      `Install scripts (${report.installScripts.length})    ` +
        'pkgm does not run these, so the package may not work',
    );
    for (const s of report.installScripts) {
      lines.push(`  ${printable(s.id)}    ${s.script}: ${printable(s.command)}`);
    }
  }

  if (!report.deprecated.length && !report.recent.length) {
    lines.push(`Also worth knowing: ${incomplete ? 'none found' : 'nothing'}`);
  } else {
    lines.push('Also worth knowing');
    for (const d of report.deprecated) {
      lines.push(`  deprecated           ${printable(d.id)}: "${printable(d.message)}"`);
    }
    for (const r of report.recent) {
      const days = `${r.ageDays} day${r.ageDays === 1 ? '' : 's'} ago`;
      lines.push(`  published recently   ${printable(r.id)}, ${days}`);
    }
  }

  if (incomplete) lines.push(`Metadata: could not check ${count(report.unchecked.length)}`);
  return lines.join('\n') + '\n';
}
