import { printable } from '../format.js';
import type { InstallReport } from '../install/engine.js';
import type { ProgressEvent } from '../types.js';
import { createProgress } from './progress.js';
import type { Ui } from './terminal.js';

export const count = (n: number, word = 'package') => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Turns progress events into the Resolved, Fetched and Done lines. */
export function createTracker(ui: Ui) {
  const progress = createProgress(ui);
  let started = Date.now();
  let waited = 0;
  let pausedAt = 0;
  let resolved = 0;
  let announced = false;
  let fetching = false;

  function resolvedLine(total = resolved): void {
    if (announced) return;
    announced = true;
    progress.finish('Resolved', count(total));
  }

  return {
    onProgress(event: ProgressEvent): void {
      if (event.phase === 'resolve') {
        resolved = event.done;
        progress.update('Resolving', event.done, undefined, event.name);
      } else {
        resolvedLine(resolved || event.total);
        fetching = true;
        progress.update('Fetching', event.done, event.total, event.name);
      }
    },
    /** A wait with nothing to count. Ends at the next stop(). */
    checking(): void {
      progress.update('Checking');
    },
    /** Resolution is over and something else will be printed. */
    pause(): void {
      resolvedLine();
      pausedAt = Date.now();
    },
    resume(): void {
      waited += Date.now() - pausedAt;
      progress.restart();
    },
    /** `summary` prints between the progress lines and the Done line. */
    done(report: InstallReport, summary?: () => void): void {
      resolvedLine();
      if (fetching) {
        progress.finish(
          'Fetched',
          `${report.reused.length} reused, ${report.downloaded.length} downloaded`,
        );
      }
      summary?.();
      for (const spec of report.skipped) {
        console.log(
          `  ${ui.yellow(ui.symbols.warn)} Skipped optional package ${printable(spec)} ` +
            '(could not be resolved)',
        );
      }
      if (report.copies) {
        console.log(
          `  ${ui.yellow(ui.symbols.warn)} ${count(report.copies, 'file')} copied, not hardlinked ` +
            '(is the store on another drive?)',
        );
      }
      const seconds = ((Date.now() - started - waited) / 1000).toFixed(1);
      console.log(`  ${ui.green(ui.symbols.ok)} Done in ${seconds}s\n`);
    },
    stop: progress.stop,
  };
}
