#!/usr/bin/env node
import { runAdd } from './commands/add.js';
import { runInstall } from './commands/install.js';
import { runRemove } from './commands/remove.js';
import { runStoreStatus } from './commands/store-status.js';
import { printable } from './format.js';

function printHelp(): void {
  console.log(`pkgm — storage-optimized Node package manager

Usage:
  pkgm install              Install deps from package.json (reuse caches first)
  pkgm add <pkg>...         Add dependency and install
  pkgm add -D <pkg>...      Add as devDependency
  pkgm add <pkg>... --preview   Show what would be added, then ask (--yes installs)
  pkgm remove <pkg>...      Remove dependency
  pkgm store status         Show CAS store + foreign cache paths
  pkgm help                 Show this help

Storage:
  Packages are stored once under %USERPROFILE%\\.pkgm\\store.
  Each project gets node_modules/.pkgm/<name@version>, hardlinked from the store.
  node_modules/<pkg> links to it for direct dependencies; a package sees only its own.
  Commands of direct dependencies are in node_modules/.bin.
  Before downloading, pkgm probes npm and yarn caches and verifies what it finds.
`);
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
        console.error(`Unknown option: ${unknown}`);
        process.exitCode = 1;
        return;
      }
      const specs = args.slice(1).filter((a) => !a.startsWith('-'));
      if (!specs.length) {
        console.error('Usage: pkgm add <pkg>');
        process.exitCode = 1;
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
        console.error('Usage: pkgm remove <pkg>');
        process.exitCode = 1;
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
      console.error('Usage: pkgm store status');
      process.exitCode = 1;
      return;
    }

    if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
      printHelp();
      return;
    }

    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exitCode = 1;
  } catch (err) {
    console.error(printable(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}

main();
