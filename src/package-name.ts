// `name` or `@scope/name`; no part may start with "." or contain a path separator or drive colon.
const PACKAGE_NAME = /^(@[^./\\:][^/\\:]*\/)?[^./\\:@][^/\\:]*$/;

/** Call before turning a package name into a filesystem path. */
export function assertPackageName(name: string): void {
  if (!PACKAGE_NAME.test(name)) {
    throw new Error(`Invalid package name: ${JSON.stringify(name)}`);
  }
}
