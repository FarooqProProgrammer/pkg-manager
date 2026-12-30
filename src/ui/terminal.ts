export interface OutputStream {
  isTTY?: boolean;
  columns?: number;
}

type Paint = (text: string) => string;

export interface Ui {
  tty: boolean;
  animate: boolean;
  columns: number;
  symbols: {
    ok: string;
    warn: string;
    bad: string;
    dot: string;
    more: string;
    full: string;
    empty: string;
    frames: string[];
  };
  bold: Paint;
  dim: Paint;
  red: Paint;
  green: Paint;
  yellow: Paint;
  cyan: Paint;
}

const UNICODE = { ok: '✔', warn: '▲', bad: '✖', dot: '·', more: '…', full: '█', empty: '░', frames: [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'] };
const ASCII = { ok: '*', warn: '!', bad: 'x', dot: '-', more: '...', full: '#', empty: '-', frames: [...'|/-\\'] };

export function createUi(
  stream: OutputStream = process.stdout,
  env: Record<string, string | undefined> = process.env,
  os: { platform: string } = process,
): Ui {
  const tty = Boolean(stream.isTTY);
  const color = tty && !env.NO_COLOR && env.TERM !== 'dumb';
  // The old Windows console draws boxes for these.
  const unicode = os.platform !== 'win32' || Boolean(env.WT_SESSION || env.TERM_PROGRAM);
  const paint = (open: number, close: number): Paint =>
    color ? (text) => `\u001b[${open}m${text}\u001b[${close}m` : (text) => text;

  return {
    tty,
    animate: color && !env.CI,
    get columns() {
      return stream.columns || 80;
    },
    symbols: unicode ? UNICODE : ASCII,
    bold: paint(1, 22),
    dim: paint(2, 22),
    red: paint(31, 39),
    green: paint(32, 39),
    yellow: paint(33, 39),
    cyan: paint(36, 39),
  };
}

/** For callers that want text only. */
export const plainUi = (): Ui => createUi({ isTTY: false });

export function header(ui: Ui, command: string): void {
  console.log(`\n  ${ui.bold(ui.cyan('pkgm'))}  ${command}\n`);
}
