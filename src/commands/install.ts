import { installProject } from '../install/engine.js';
import { createUi, header } from '../ui/terminal.js';
import { createTracker } from '../ui/tracker.js';

export async function runInstall(cwd: string, production = false): Promise<void> {
  const ui = createUi();
  header(ui, `install${production ? ' --production' : ''}`);
  const tracker = createTracker(ui);
  try {
    tracker.done(await installProject({ cwd, production, onProgress: tracker.onProgress }));
  } finally {
    tracker.stop();
  }
}
