import { formatBytes, printable } from '../format.js';
import { keyName, packageKey } from '../lockfile/read-write.js';
import { fetchAdvisories, type Advisory } from '../resolve/advisories.js';
import { versionInfo } from '../resolve/registry.js';
import { hasPackage } from '../store/cas.js';
import { plainUi, type Ui } from '../ui/terminal.js';
import { count } from '../ui/tracker.js';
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
  /** packages under the requested ones that the project already had */
  notRechecked: number;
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
  const added = plan.after.packages.filter(
    (p) => !Object.hasOwn(plan.locked.packages, packageKey(p.name, p.version)),
  );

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
    unchecked: [...plan.after.skipped],
    notRechecked: 0,
  };

  // What was asked for is checked even if the project already had it.
  const isNew = new Set(added.map((p) => packageKey(p.name, p.version)));
  const examined = plan.after.packages.filter((p) => {
    const key = packageKey(p.name, p.version);
    return isNew.has(key) || plan.requested.includes(key);
  });
  const paths = pathsFrom(plan.after, plan.requested);
  report.notRechecked = [...pathsFrom({ ...plan.after, roots: {} }, plan.requested).keys()].filter(
    (key) => !isNew.has(key) && !plan.requested.includes(key),
  ).length;

  const versions = new Map<string, string[]>();
  for (const pkg of examined) {
    const id = packageKey(pkg.name, pkg.version);
    versions.set(pkg.name, [...(versions.get(pkg.name) ?? []), pkg.version]);

    const info = await versionInfo(pkg.name, pkg.version);
    const published = Date.parse(info?.published ?? '');
    if (Number.isNaN(published)) report.unchecked.push(id);
    else {
      const ageDays = Math.max(0, Math.floor((now.getTime() - published) / 86_400_000));
      if (ageDays < RECENT_DAYS) report.recent.push({ id, ageDays });
    }

    if (!isNew.has(id)) {
      // already here: it adds no size
    } else if (typeof info?.unpackedSize !== 'number') report.sizeUnknown += 1;
    else {
      report.unpackedBytes += info.unpackedSize;
      if (!hasPackage(pkg.integrity)) report.bytesNotInStore += info.unpackedSize;
    }
    for (const [script, command] of Object.entries(info?.installScripts ?? {})) {
      report.installScripts.push({ id, script, command });
    }
    if (info?.deprecated) report.deprecated.push({ id, message: info.deprecated });
  }

  const advisories = await fetchAdvisories(Object.fromEntries(versions));
  if (advisories) {
    const rank = (a: Advisory) => (SEVERITIES.indexOf(a.severity) + 1 || SEVERITIES.length + 1);
    report.vulnerabilities = advisories
      .sort((a, b) => rank(a) - rank(b))
      .map((a) => ({ ...a, path: paths.get(packageKey(a.name, a.version)) ?? [a.name] }));
  }
  return report;
}

const SHOWN = 5;

export function renderPreview(report: PreviewReport, ui: Ui = plainUi()): string {
  const { symbols } = ui;
  const good = (text: string) => `  ${ui.green(symbols.ok)} ${text}`;
  const warn = (text: string) => `  ${ui.yellow(symbols.warn)} ${text}`;
  const unsure = (text: string) => `  ${ui.yellow('?')} ${text}`;

  const dot = ` ${symbols.dot} `;
  const unknown = report.sizeUnknown ? `${dot}size unknown for ${report.sizeUnknown}` : '';
  const size =
    report.newPackages && report.sizeUnknown === report.newPackages
      ? 'size unknown'
      : `${formatBytes(report.unpackedBytes)} unpacked${dot}` +
        `${formatBytes(report.bytesNotInStore)} not yet in the store${unknown}`;
  const lines = [
    `  ${ui.bold(printable(report.requested.join(', ')))} would add ${count(report.newPackages)}`,
    ui.dim(`  ${size}`),
    '',
  ];

  const vulnerabilities = report.vulnerabilities;
  if (!vulnerabilities) lines.push(unsure('Vulnerabilities: could not check'));
  else if (!vulnerabilities.length) lines.push(good('No known vulnerabilities'));
  else {
    const tally = new Map<string, number>();
    for (const v of vulnerabilities) tally.set(v.severity, (tally.get(v.severity) ?? 0) + 1);
    const summary = [...tally].map(([severity, n]) => `${n} ${printable(severity)}`).join(dot);
    const noun = vulnerabilities.length === 1 ? 'vulnerability' : 'vulnerabilities';
    lines.push(
      `  ${ui.red(symbols.warn)} ${ui.bold(`${vulnerabilities.length} ${noun}`)}   ${summary}`,
    );
    // A terminal gets the worst few; redirected output gets all of them.
    const shown = ui.tty ? vulnerabilities.slice(0, SHOWN) : vulnerabilities;
    for (const v of shown) {
      const paint = v.severity === 'critical' || v.severity === 'high' ? ui.red : ui.yellow;
      lines.push(
        `    ${paint(printable(v.severity).padEnd(10))}${printable(v.title)}    ` +
          printable(`${v.name}@${v.version}`),
        ui.dim(`              via ${printable(v.path.join(' > '))}${dot}${printable(v.url)}`),
      );
    }
    const hidden = vulnerabilities.length - shown.length;
    if (hidden) lines.push(ui.dim(`    ${symbols.more} ${hidden} more (redirect the output to see all)`));
  }

  // With metadata missing, finding nothing does not mean there is nothing.
  const incomplete = report.unchecked.length > 0;
  if (!report.installScripts.length) {
    lines.push(incomplete ? unsure('No install scripts found') : good('No install scripts'));
  } else {
    lines.push(
      warn(
        `${count(report.installScripts.length, 'install script')}    ` +
          'pkgm does not run these, so the package may not work',
      ),
    );
    for (const s of report.installScripts) {
      lines.push(`    ${printable(s.id)}    ${s.script}: ${printable(s.command)}`);
    }
  }

  for (const d of report.deprecated) {
    lines.push(warn(`deprecated           ${printable(d.id)}: "${printable(d.message)}"`));
  }
  for (const r of report.recent) {
    const days = `${count(r.ageDays, 'day')} ago`;
    lines.push(warn(`published recently   ${printable(r.id)}, ${days}`));
  }
  if (!report.deprecated.length && !report.recent.length) {
    lines.push(incomplete ? unsure('Nothing else found') : good('Nothing else to note'));
  }

  if (incomplete) lines.push(unsure(`Metadata: could not check ${count(report.unchecked.length)}`));
  if (report.notRechecked) {
    const were = report.notRechecked === 1 ? 'was' : 'were';
    lines.push(
      ui.dim(`  ${count(report.notRechecked)} already in the project ${were} not rechecked`),
    );
  }
  return lines.join('\n') + '\n';
}
