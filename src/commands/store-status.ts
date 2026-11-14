import { getStoreStats } from '../store/cas.js';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export async function runStoreStatus(): Promise<void> {
  const stats = await getStoreStats();
  console.log('pkgm store status');
  console.log(`  store:    ${stats.storeDir}`);
  console.log(`  packages: ${stats.packageCount}`);
  console.log(`  size:     ${formatBytes(stats.approxBytes)}`);
  console.log('  foreign caches scanned:');
  console.log(`    pnpm: ${stats.caches.pnpm || '(not found)'}`);
  console.log(`    npm:  ${stats.caches.npm || '(not found)'}`);
  console.log(`    yarn: ${stats.caches.yarn || '(not found)'}`);
}
