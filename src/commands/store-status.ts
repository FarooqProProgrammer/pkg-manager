import { formatBytes } from '../format.js';
import { getStoreStats } from '../store/cas.js';

export async function runStoreStatus(): Promise<void> {
  const stats = await getStoreStats();
  console.log('pkgm store status');
  console.log(`  store:    ${stats.storeDir}`);
  console.log(`  packages: ${stats.packageCount}`);
  console.log(`  size:     ${formatBytes(stats.approxBytes)}`);
  console.log('  foreign caches scanned:');
  console.log(`    npm:  ${stats.caches.npm || '(not found)'}`);
  console.log(`    yarn: ${stats.caches.yarn || '(not found)'}`);
}
