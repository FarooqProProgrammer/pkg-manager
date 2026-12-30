import { formatBytes } from '../format.js';
import { getStoreStats } from '../store/cas.js';
import { createUi, header } from '../ui/terminal.js';

export async function runStoreStatus(): Promise<void> {
  const ui = createUi();
  header(ui, 'store status');
  const stats = await getStoreStats();
  const row = (label: string, value: string | number | null) =>
    console.log(`  ${ui.dim(label.padEnd(12))}${value ?? ui.dim('not found')}`);
  row('store', stats.storeDir);
  row('packages', stats.packageCount);
  row('size', formatBytes(stats.approxBytes));
  row('npm cache', stats.caches.npm);
  row('yarn cache', stats.caches.yarn);
  console.log('');
}
