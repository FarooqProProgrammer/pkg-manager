#!/usr/bin/env node
import { runAdd } from './commands/add.js';
import { runInstall } from './commands/install.js';
import { runRemove } from './commands/remove.js';
import { runStoreStatus } from './commands/store-status.js';
import { printable } from './format.js';
import { storeDir } from './paths.js';
import { createUi } from './ui/terminal.js';

const COMMANDS: [string, string][] = [
  ['install', 'Install everything in package.json (-P: skip devDependencies)'],
  ['add <pkg>...', 'Add dependencies and install (-D: as devDependencies)'],
  ['add <pkg> --preview', 'Show what would be added, then ask (--yes installs)'],
  ['remove <pkg>...', 'Remove dependencies'],
  ['store status', 'Show the store and the caches pkgm reads'],
  ['help', 'Show this help'],
];

function printHelp(): void {
  const ui = createUi();
  console.log(`\n  ${ui.bold(ui.cyan('pkgm'))}  storage-optimized Node package manager\n`);
  console.log(`  ${ui.bold('Commands')}`);
  for (const [command, text] of COMMANDS) {
    console.log(`    ${ui.cyan(command.padEnd(22))}${text}`);
  }
  console.log(`
  ${ui.bold('Storage')}
    Packages are stored once in ${storeDir()}.
    Each project gets node_modules/.pkgm/<name@version>, hardlinked from the store.
    A package sees only its own dependencies. Commands are in node_modules/.bin.
    Before downloading, pkgm checks the npm and yarn caches and verifies what it finds.
`);
}

/** For messages on stderr, which can be redirected on its own. */
function fail(message: string): void {
  const ui = createUi(process.stderr);
  console.error(`  ${ui.red(ui.symbols.bad)} ${printable(message)}`);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cwd = process.cwd();
  const cmd = args[0] || 'help';

  try {
    if (cmd === 'install' || cmd === 'i') {
      const production = args.includes('--production') || args.includes('-P');
      await runInstall(cwd, production);
      return;
    }

    if (cmd === 'add') {
      const asDev = args.includes('-D') || args.includes('--save-dev');
      const flags = args.slice(1).filter((a) => a.startsWith('-'));
      const unknown = flags.find((a) => !['-D', '--save-dev', '--preview', '--yes'].includes(a));
      if (unknown) {
        fail(`Unknown option: ${unknown}`);
        return;
      }
      const specs = args.slice(1).filter((a) => !a.startsWith('-'));
      if (!specs.length) {
        fail('Usage: pkgm add <pkg>');
        return;
      }
      await runAdd(cwd, specs, asDev, {
        preview: flags.includes('--preview'),
        yes: flags.includes('--yes'),
      });
      return;
    }

    if (cmd === 'remove' || cmd === 'rm' || cmd === 'uninstall') {
      const names = args.slice(1).filter((a) => !a.startsWith('-'));
      if (!names.length) {
        fail('Usage: pkgm remove <pkg>');
        return;
      }
      await runRemove(cwd, names);
      return;
    }

    if (cmd === 'store') {
      const sub = args[1];
      if (sub === 'status') {
        await runStoreStatus();
        return;
      }
      fail('Usage: pkgm store status');
      return;
    }

    if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
      printHelp();
      return;
    }

    fail(`Unknown command: ${cmd}`);
    printHelp();
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

main();
