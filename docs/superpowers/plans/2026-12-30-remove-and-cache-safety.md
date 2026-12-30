# Plan: safe remove and verified cache imports

- [x] Failing tests in `tests/safety.test.ts`
- [x] Name check in `src/link/hardlink.ts` and `src/commands/remove.ts`
- [x] Verify in `importTarball` (`src/store/cas.ts`); fall back to download (`src/install/engine.ts`)
- [x] Exact Yarn matching; drop the pnpm probe; correct the help and status text
- [x] Build, test, rerun the reproductions
