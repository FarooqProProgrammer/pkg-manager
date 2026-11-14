import { addPackage } from '../install/engine.js';

export async function runAdd(cwd: string, specs: string[], asDev = false): Promise<void> {
  for (const spec of specs) {
    console.log(`Adding ${spec}${asDev ? ' (dev)' : ''}...`);
    const report = await addPackage(cwd, spec, asDev);
    console.log(`Done. Installed ${report.installed.length} package(s).`);
    console.log(`Reused: ${report.reused.length}, downloaded: ${report.downloaded.length}`);
    console.log(
      `Pointed from store: ${report.pointed}, hardlinks: ${report.hardlinks}, copies: ${report.copies}`,
    );
  }
}
