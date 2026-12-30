export interface Platform {
  platform: string;
  arch: string;
  /** only meaningful on Linux */
  libc?: string;
}

export interface PlatformLimits {
  os?: string[];
  cpu?: string[];
  libc?: string[];
}

export function currentPlatform(): Platform {
  let libc: string | undefined;
  if (process.platform === 'linux') {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } };
    libc = report?.header?.glibcVersionRuntime ? 'glibc' : 'musl';
  }
  return { platform: process.platform, arch: process.arch, libc };
}

/** npm's rules: `!x` excludes, and any plain entry makes the list an allow list. */
function allows(list: string[] | undefined, value: string | undefined): boolean {
  if (!list?.length || !value) return true;
  if (list.includes(`!${value}`)) return false;
  const allowed = list.filter((entry) => !entry.startsWith('!'));
  return !allowed.length || allowed.includes(value) || allowed.includes('any');
}

export function matchesPlatform(limits: PlatformLimits, on: Platform = currentPlatform()): boolean {
  return allows(limits.os, on.platform) && allows(limits.cpu, on.arch) && allows(limits.libc, on.libc);
}
