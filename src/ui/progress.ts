import { printable } from '../format.js';
import type { Ui } from './terminal.js';

export interface Writer {
  write(text: string): unknown;
}

export function progressBar(ui: Ui, done: number, total: number, width = 18): string {
  const filled = total ? Math.round((Math.min(done, total) / total) * width) : 0;
  return ui.symbols.full.repeat(filled) + ui.symbols.empty.repeat(width - filled);
}

/**
 * One live line per phase. Without animation only the finished lines are printed,
 * through `stream` if given, else console.log.
 */
export function createProgress(
  ui: Ui,
  stream?: Writer,
  interrupt: () => void = () => process.kill(process.pid, 'SIGINT'),
) {
  const out = stream ?? process.stdout;
  const print = (line: string) => (stream ? stream.write(`${line}\n`) : console.log(line));
  let started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  let state = { label: '', done: undefined as number | undefined, total: undefined as number | undefined, detail: '' };
  let frame = 0;

  const clear = () => out.write('\r\u001b[2K');

  function draw(): void {
    const { label, done, total, detail } = state;
    const amount =
      done === undefined ? '' : total === undefined ? `${done} package${done === 1 ? '' : 's'}` : `${progressBar(ui, done, total)}  ${done}/${total}`;
    const spinner = ui.symbols.frames[frame++ % ui.symbols.frames.length];
    // Cut before colouring, so the line never wraps and no escape is cut in half.
    const rest = ` ${label.padEnd(9)} ${amount}   ${detail}`.slice(0, Math.max(0, ui.columns - 4));
    clear();
    out.write(`  ${ui.cyan(spinner)}${rest}`);
  }

  /** Ctrl-C would leave half a line behind. */
  function onInterrupt(): void {
    stop();
    interrupt(); // no listener is left, so this ends the process as usual
  }

  function stop(): void {
    if (!timer) return;
    process.removeListener('SIGINT', onInterrupt);
    clearInterval(timer);
    timer = undefined;
    clear();
  }

  return {
    update(label: string, done?: number, total?: number, detail = ''): void {
      state = { label, done, total, detail: printable(detail) };
      if (!ui.animate) return;
      if (!timer) {
        timer = setInterval(draw, 80);
        timer.unref();
        process.once('SIGINT', onInterrupt);
      }
      draw();
    },
    finish(label: string, text: string): void {
      stop();
      const seconds = `${((Date.now() - started) / 1000).toFixed(1)}s`;
      // Room left for the text once the mark, label and time are in.
      const room = Math.max(0, ui.columns - 16 - seconds.length);
      const body = ui.animate ? text.slice(0, room) : text;
      print(
        `  ${ui.green(ui.symbols.ok)} ${label.padEnd(9)} ` +
          `${body.padEnd(Math.min(30, room))} ${ui.dim(seconds)}`,
      );
      started = Date.now();
    },
    /** Start timing again, after waiting for the user. */
    restart(): void {
      started = Date.now();
    },
    stop,
  };
}
