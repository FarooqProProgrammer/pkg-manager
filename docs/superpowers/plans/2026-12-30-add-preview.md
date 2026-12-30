# `pkgm add --preview` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** `pkgm add <pkg> --preview` reports what the dependency brings in, and installs only after a yes.

**Architecture:** `add` is split into `planAdd` (resolve, writes nothing) and `applyAdd` (write and install). The preview is a data report built from a plan, registry metadata and the advisory endpoint, rendered to text separately.

**Tech Stack:** TypeScript (ESM, Node >= 20), `semver`, Node `http`/`https`/`readline`, Jest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-30-add-preview-design.md`

## Global Constraints

- Nothing is written before a yes: not `package.json`, the lockfile, `node_modules` or the store.
- A yes installs exactly the versions shown.
- The default answer is no. Without a terminal nothing is installed; `--yes` installs without asking.
- A check that could not run says `could not check`. It never says `none`.
- Exit code 0 after a preview, whether or not the user installs; 1 on an error.
- "Recently" means under 7 days. A vulnerability does not block. Preview is opt-in.
- Tarballs are not downloaded for a preview.
- Relative imports end in `.js`. Run `npm run build && npm test` before every commit.
- Commit messages end with the attribution lines of the session doing the work.

## Review Focus

1. A misspelled flag (`add x --previw`) must fail. Today unknown flags are ignored, so it would install. (Task 5)
2. An unreadable `pkgm-lock.json` must stop the preview with an error, not report everything as new. (Task 3)
3. An advisory reply that is HTML, the wrong shape or too slow must give `could not check`. (Task 2)
4. Escape and direction-override characters in names, messages and titles must not reach the terminal. (Task 4)
5. `package.json` edited while the prompt waits must not be overwritten. (Task 3)

---

### Task 1: Registry metadata, fetched once

**Files:**
- Modify: `src/resolve/registry.ts`
- Modify: `tests/helpers/registry.ts`
- Test: `tests/metadata.test.ts`

**Interfaces:**
- Produces in `registry.ts`:
  ```ts
  export interface VersionInfo {
    unpackedSize?: number;
    installScripts: Record<string, string>; // only preinstall, install, postinstall
    deprecated?: string;
    published?: string; // ISO date from packument.time[version]
  }
  export function versionInfo(name: string, version: string): Promise<VersionInfo | null>; // null: not available
  ```
  `resolvePackage` keeps its signature. Both read packuments through one cache keyed by full URL; a failed request is not cached.
- Produces in the test helper:
  ```ts
  interface FakeVersion { manifest?; files?; unpackedSize?: number; published?: string }
  startRegistry(tmp, packages, options?: { advisories?: unknown; advisoryStatus?: number })
    // also returns advisoryRequests: unknown[] (parsed POST bodies)
  ```
  `unpackedSize` goes to `dist.unpackedSize`, `published` to `time[version]`. `POST /-/npm/v1/security/advisories/bulk` answers `advisoryStatus ?? 200` with `advisories ?? {}`; a string is sent as it is.

- [x] **Step 1: Write the failing tests** in `tests/metadata.test.ts`, using `startRegistry`, `npm_config_registry` set and restored as in `tests/bin.test.ts`:
  - `returns size, scripts, deprecation and publish time`: a version with `unpackedSize: 1234`, `published: '2026-01-02T00:00:00.000Z'`, `manifest: { deprecated: 'use y', scripts: { postinstall: 'node build.js', test: 'jest' } }` gives
    `expect(info).toEqual({ unpackedSize: 1234, installScripts: { postinstall: 'node build.js' }, deprecated: 'use y', published: '2026-01-02T00:00:00.000Z' })`
  - `asks the registry once per package`: `resolvePackage('x', '^1.0.0')`, `resolvePackage('x', '1.0.0')`, `versionInfo('x', '1.0.0')`, then `expect(requests.filter((r) => r === 'x')).toHaveLength(1)`
  - `returns null when the metadata is not available`: `expect(await versionInfo('missing', '1.0.0')).toBeNull()`
- [x] **Step 2: Run** `npm test -- tests/metadata`. Expected: FAIL, `versionInfo` is not exported.
- [x] **Step 3: Implement** the helper changes and the two `registry.ts` changes.
- [x] **Step 4: Run** `npm run build && npm test`. Expected: all pass.
- [x] **Step 5: Commit** `Read version metadata for previews, once per package`.

### Task 2: Advisory check

**Files:**
- Create: `src/resolve/advisories.ts`
- Test: `tests/advisories.test.ts`

**Interfaces:**
- Consumes: `registryBase()`; the helper's `advisories` options.
- Produces:
  ```ts
  export interface Advisory { name: string; version: string; severity: string; title: string; url: string }
  /** null means the check could not run */
  export function fetchAdvisories(packages: Record<string, string[]>, timeoutMs = 10_000): Promise<Advisory[] | null>;
  ```
  It sends `packages` as the JSON body. The reply is `{ [name]: { severity, title, url, vulnerable_versions }[] }`; keep an entry for each sent version with `semver.satisfies(version, vulnerable_versions)`.

- [x] **Step 1: Write the failing tests:**
  - `matches advisories to the versions sent`: reply `{ x: [{ severity: 'high', title: 'Bad', url: 'https://a', vulnerable_versions: '<2.0.0' }] }`, call with `{ x: ['1.0.0', '2.0.0'] }`, expect exactly `[{ name: 'x', version: '1.0.0', severity: 'high', title: 'Bad', url: 'https://a' }]`
  - `sends nothing for an empty list`: result `[]` and `advisoryRequests` is empty
  - `returns null when the check cannot run`, `it.each` over: `advisoryStatus: 404`; reply `'<html>'`; reply `'[1]'`; reply `'{"x":"no"}'`
  - `returns null on a timeout`: a local server that never answers, `timeoutMs` 100
- [x] **Step 2: Run** `npm test -- tests/advisories`. Expected: FAIL, module not found.
- [x] **Step 3: Implement** `fetchAdvisories` with `http`/`https.request`. It never rejects.
- [x] **Step 4: Run** `npm run build && npm test`. Expected: all pass.
- [x] **Step 5: Commit** `Add the registry advisory check`.

### Task 3: Split add into plan and apply

**Files:**
- Create: `src/install/plan-add.ts`
- Modify: `src/install/engine.ts` (remove the body of `addPackage`)
- Test: `tests/plan-add.test.ts`

**Interfaces:**
- Consumes: `resolveTree(rootDeps, locked, optionalRoots): Promise<Tree>`, `installProject({ cwd })`, `resolvePackage`.
- Produces:
  ```ts
  export function parseSpec(spec: string): { name: string; range: string }; // moved from addPackage
  export interface AddPlan {
    cwd: string;
    requested: string[];     // `name@version` of each package asked for
    packageJson: PackageJson; // with the new entries
    originalText: string;    // package.json as read
    before: Tree;            // current dependencies
    after: Tree;             // with the new ones
  }
  export function planAdd(cwd: string, specs: string[], asDev?: boolean): Promise<AddPlan>;
  export function applyAdd(plan: AddPlan): Promise<InstallReport>;
  ```
  `addPackage(cwd, spec, asDev)` stays exported and becomes `applyAdd(await planAdd(cwd, [spec], asDev))`.

Behavior:
- `planAdd` throws `Cannot read pkgm-lock.json` if the file exists and `readLockfile` returns null.
- `before = resolveTree(currentDeps, previousLockfile)`.
- For each spec, `resolvePackage(name, range)` gives version V. The new root range is `^V`, and `before.lockfile` (copied) gets `specifiers['name@^V'] = 'name@V'` and its `packages` entry, so `after` resolves to V.
- `applyAdd` throws `package.json changed, run the command again` if the file differs from `originalText`. Otherwise it writes `packageJson`, then `after.lockfile`, then calls `installProject`.

- [x] **Step 1: Write the failing tests** (registry: `app@1.0.0` depending on `leaf: '^1.0.0'`, and `base@1.0.0`):
  - `planning writes nothing`: snapshot `package.json`, then after `planAdd(project, ['app'])` it is unchanged, and `pkgm-lock.json`, `node_modules` and `<PKGM_HOME>/store` do not exist
  - `applies the planned versions after a newer one is published`: plan; start a second registry that also has `app@1.1.0` and `leaf@1.1.0` and point `npm_config_registry` at it; `applyAdd`; lockfile has `app@1.0.0` and `leaf@1.0.0`, and no `1.1.0`
  - `does not count existing dependencies as new`: `package.json` has `base`, no lockfile; `after` minus `before` package names equals `['app', 'leaf']`
  - `stops on an unreadable lockfile`: lockfile `{`; rejects with `Cannot read pkgm-lock.json`
  - `keeps an edit made while waiting`: change `package.json` after `planAdd`; `applyAdd` rejects with `package.json changed` and the edit is still there
- [x] **Step 2: Run** `npm test -- tests/plan-add`. Expected: FAIL, module not found.
- [x] **Step 3: Implement** `plan-add.ts` and point `addPackage` at it.
- [x] **Step 4: Run** `npm run build && npm test`. Expected: all pass, including the existing `installs the exact version given to add`.
- [x] **Step 5: Commit** `Split add into a plan step and an apply step`.

### Task 4: Preview report and its text

**Files:**
- Create: `src/install/preview.ts`, `src/format.ts`
- Modify: `src/commands/store-status.ts` (import `formatBytes` from `src/format.ts`)
- Test: `tests/preview.test.ts`

**Interfaces:**
- Consumes: `AddPlan`, `versionInfo`, `fetchAdvisories`, `hasPackage(integrity)`.
- Produces:
  ```ts
  export interface PreviewReport {
    requested: string[];
    newPackages: number;
    unpackedBytes: number;
    bytesNotInStore: number;
    sizeUnknown: number;
    vulnerabilities: (Advisory & { path: string[] })[] | null;
    installScripts: { id: string; script: string; command: string }[];
    deprecated: { id: string; message: string }[];
    recent: { id: string; ageDays: number }[];
    unchecked: string[]; // ids without metadata
  }
  export function buildPreview(plan: AddPlan, now?: Date): Promise<PreviewReport>;
  export function renderPreview(report: PreviewReport): string;
  export function printable(text: string): string;
  export function formatBytes(n: number): string; // src/format.ts
  ```

Behavior:
- New packages are `after.packages` whose `name@version` is not in the current lockfile, as the spec says. (Changed after review: resolving the current dependencies first hid packages that were not yet locked.)
- `path` is the shortest route of names from a requested root through `after.packages[].links`.
- Severity order in the list: critical, high, moderate, low, anything else.
- `printable` removes `\u0000-\u001f`, `\u007f-\u009f`, `\u202a-\u202e` and `\u2066-\u2069`. Every string from the registry goes through it.
- Fixed text, following the spec's example:
  - `<ids> would add N packages (X unpacked, Y not yet in the store)`, with `, size unknown for N` inside the brackets when needed
  - `Vulnerabilities: none known`, `Vulnerabilities: could not check`, or `Vulnerabilities (N)` with entries
  - `Install scripts: none`, or `Install scripts (N)    pkgm does not run these, so the package may not work`
  - `Also worth knowing` with `deprecated` and `published recently` lines, or `Also worth knowing: nothing`
  - `Metadata: could not check N packages` when `unchecked` is not empty. Then `Install scripts` and `Also worth knowing` must not claim `none` or `nothing`; they say `none found`.

- [x] **Step 1: Write the failing tests:**
  - `reports new packages, sizes and what is already stored`: registry `app` (100 bytes) depending on `leaf` (50 bytes), `leaf` already imported into the store; `newPackages` 2, `unpackedBytes` 150, `bytesNotInStore` 100
  - `gives the path to a vulnerable package`: `path` equals `['app', 'leaf']`
  - `lists install scripts, deprecated and recent versions`: with `now` = `2026-03-10T00:00:00Z`, `published: '2026-03-08T00:00:00Z'` gives `ageDays` 2; a version 7 days old is not listed
  - `adding what is already there adds 0 packages`: `newPackages` 0 and the text contains `would add 0 packages`
  - `says could not check, never none`: with `advisoryStatus: 500`, the text contains `Vulnerabilities: could not check` and not `none known`
  - `downloads no tarballs`: `requests.filter((r) => r.startsWith('t/'))` is empty
  - `removes control characters`: deprecation message `'a\u001b[2Jb\u202ec\nd'`; the rendered text contains `a[2Jbcd` and no `\u001b` or `\u202e`
- [x] **Step 2: Run** `npm test -- tests/preview`. Expected: FAIL, module not found.
- [x] **Step 3: Implement** `preview.ts` and move `formatBytes`.
- [x] **Step 4: Run** `npm run build && npm test`. Expected: all pass.
- [x] **Step 5: Commit** `Build and render the add preview`.

### Task 5: Command line

**Files:**
- Modify: `src/commands/add.ts`, `src/cli.ts`
- Test: `tests/add-command.test.ts`

**Interfaces:**
- Consumes: `planAdd`, `applyAdd`, `buildPreview`, `renderPreview`.
- Produces:
  ```ts
  export interface AddOptions {
    preview?: boolean;
    yes?: boolean;
    interactive?: boolean;                        // default: stdin and stdout are terminals
    ask?: (question: string) => Promise<string>;  // default: readline; end of input gives ''
  }
  export function runAdd(cwd: string, specs: string[], asDev?: boolean, options?: AddOptions): Promise<void>;
  ```

Behavior:
- Without `preview`, `runAdd` behaves as today.
- With `preview`: one `planAdd` for all specs, print the report, then install if `yes`, or if `interactive` and the answer to `Install? [y/N] ` is `y` or `yes` (any case).
- When not installing, print `Nothing was installed.`
- `add` accepts only `-D`, `--save-dev`, `--preview` and `--yes`. Any other argument starting with `-` prints `Unknown option: <arg>` and exits 1.
- `printHelp` gets `pkgm add <pkg>... --preview   Show what would be added, then ask (--yes installs)`.

- [x] **Step 1: Write the failing tests:**
  - `installs nothing unless the answer is yes`, `it.each(['', 'n', 'nope'])`: `package.json` unchanged, no `node_modules`
  - `installs on y`: `node_modules/app/package.json` exists
  - `without a terminal asks nothing and installs nothing`: `ask` throws if called
  - `--yes installs without asking`
  - `previews several packages together`: `ask` is called once
  - `rejects a misspelled option`: run `dist/cli.js add app --previw` with `execFile` in the project; exit code 1, stderr contains `Unknown option: --previw`, `package.json` unchanged. Skip if `dist/cli.js` is missing.
- [x] **Step 2: Run** `npm run build && npm test -- tests/add-command`. Expected: FAIL.
- [x] **Step 3: Implement** the options in `add.ts` and the flag check in `cli.ts`.
- [x] **Step 4: Run** `npm run build && npm test`. Expected: all pass.
- [x] **Step 5: Try the real registry** in an empty temporary project with its own `HOME` and `PKGM_HOME`: `pkgm add express --preview` (answer n), then `pkgm add lodash@4.17.15 --preview --yes`. Expected: the first writes nothing; the second lists lodash advisories and installs 4.17.15 as `^4.17.15`.
- [x] **Step 6: Commit** `Add pkgm add --preview`.
