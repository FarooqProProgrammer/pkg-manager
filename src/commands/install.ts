import { installProject } from '../install/engine.js';

export async function runInstall(cwd: string, production = false): Promise<void> {
  console.log('Resolving and installing packages (preferring local caches)...');
  const report = await installProject({ cwd, production });
  console.log(`Installed ${report.installed.length} package(s)`);
  if (report.reused.length) {
    console.log(`Reused from cache/store: ${report.reused.length}`);
  }
  if (report.downloaded.length) {
    console.log(`Downloaded: ${report.downloaded.length}`);
    for (const d of report.downloaded) console.log(`  ↓ ${d}`);
  }
  console.log(
    `Pointed from store: ${report.pointed}, hardlinks: ${report.hardlinks}, copies: ${report.copies}`,
  );
}
