# Plan: isolated node_modules

- [x] Failing end-to-end tests in `tests/layout.test.ts` (local registry, real `node` process)
- [x] Lockfile v2 and v1 reading (`src/types.ts`, `src/lockfile/read-write.ts`)
- [x] Resolve by `name@version` (`src/install/resolve-tree.ts`)
- [x] Virtual store and links (`src/link/hardlink.ts`), install (`src/install/engine.ts`)
- [x] `remove` prunes the lockfile; help text
- [x] Build, test, rerun reproductions, try real packages
