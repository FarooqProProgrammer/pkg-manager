import readline from 'node:readline';
import { addPackage, type InstallReport } from '../install/engine.js';
import { applyAdd, planAdd } from '../install/plan-add.js';
import { buildPreview, renderPreview } from '../install/preview.js';

export interface AddOptions {
  preview?: boolean;
  yes?: boolean;
  /** default: stdin and stdout are terminals */
  interactive?: boolean;
  /** default: readline; the end of input gives '' */
  ask?: (question: string) => Promise<string>;
}

function askTerminal(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on('SIGINT', () => rl.close());
    rl.on('close', () => resolve(''));
    rl.question(question, (answer) => {
      resolve(answer);
      rl.close();
    });
  });
}

function printReport(report: InstallReport): void {
  console.log(`Done. Installed ${report.installed.length} package(s).`);
  console.log(`Reused: ${report.reused.length}, downloaded: ${report.downloaded.length}`);
  console.log(
    `Pointed from store: ${report.pointed}, hardlinks: ${report.hardlinks}, copies: ${report.copies}`,
  );
}

export async function runAdd(
  cwd: string,
  specs: string[],
  asDev = false,
  options: AddOptions = {},
): Promise<void> {
  if (!options.preview) {
    for (const spec of specs) {
      console.log(`Adding ${spec}${asDev ? ' (dev)' : ''}...`);
      printReport(await addPackage(cwd, spec, asDev));
    }
    return;
  }

  const plan = await planAdd(cwd, specs, asDev);
  console.log(renderPreview(await buildPreview(plan)));

  const interactive = options.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  let confirmed = Boolean(options.yes);
  if (!confirmed && interactive) {
    const answer = await (options.ask ?? askTerminal)('Install? [y/N] ');
    confirmed = /^y(es)?$/i.test(answer.trim());
  }

  if (!confirmed) {
    console.log('Nothing was installed.');
    return;
  }
  printReport(await applyAdd(plan));
}
