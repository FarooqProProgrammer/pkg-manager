import readline from 'node:readline';
import { printable } from '../format.js';
import { applyAdd, planAdd, type AddPlan } from '../install/plan-add.js';
import { buildPreview, renderPreview } from '../install/preview.js';
import { keyName } from '../lockfile/read-write.js';
import { createUi, header, type Ui } from '../ui/terminal.js';
import { createTracker } from '../ui/tracker.js';

export interface AddOptions {
  preview?: boolean;
  yes?: boolean;
  /** default: stdin and stdout are terminals */
  interactive?: boolean;
  /** default: readline; the end of input gives '' */
  ask?: (question: string) => Promise<string>;
}

export function askTerminal(
  question: string,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output });
    rl.on('SIGINT', () => rl.close());
    let answered = false;
    rl.on('close', () => {
      if (!answered) output.write('\n'); // Ctrl-C leaves the cursor on the prompt
      resolve('');
    });
    rl.question(question, (answer) => {
      answered = true;
      resolve(answer);
      rl.close();
    });
  });
}

function printAdded(ui: Ui, plan: AddPlan): void {
  console.log('');
  for (const key of Object.values(plan.after.roots).filter((k) => plan.requested.includes(k))) {
    const name = keyName(key);
    const version = printable(key.slice(name.length + 1));
    console.log(`  ${ui.green('+')} ${ui.bold(printable(name))}  ${ui.dim(version)}`);
  }
  console.log('');
}

export async function runAdd(
  cwd: string,
  specs: string[],
  asDev = false,
  options: AddOptions = {},
): Promise<void> {
  const ui = createUi();
  const flags = `${asDev ? ' -D' : ''}${options.preview ? ' --preview' : ''}`;
  header(ui, `add ${printable(specs.join(' '))}${flags}`);

  const tracker = createTracker(ui);
  try {
    const plan = await planAdd(cwd, specs, asDev, tracker.onProgress);
    tracker.pause();

    if (options.preview) {
      tracker.checking();
      const preview = await buildPreview(plan);
      tracker.stop();
      console.log(`\n${renderPreview(preview, ui)}`);

      const interactive =
        options.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
      let confirmed = Boolean(options.yes);
      if (!confirmed && interactive) {
        const question = `  ${ui.cyan('?')} ${ui.bold('Install?')} ${ui.dim('(y/N)')} `;
        confirmed = /^y(es)?$/i.test((await (options.ask ?? askTerminal)(question)).trim());
      }
      if (!confirmed) {
        console.log('  Nothing was installed.\n');
        return;
      }
    }

    tracker.resume();
    const report = await applyAdd(plan, tracker.onProgress);
    tracker.done(report, () => printAdded(ui, plan));
  } finally {
    tracker.stop();
  }
}
