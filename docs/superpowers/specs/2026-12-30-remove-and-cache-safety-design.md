# Safe remove and verified cache imports

## Problems
1. `pkgm remove ..` deletes the project: the name is joined onto `node_modules` unchecked.
2. A cached file for another package can be installed (`react-dom` as `react`) and saved in
   the shared store: Yarn matching is by substring and cached files are never hash-checked.

## Design
- Accept only `name` or `@scope/name`, no part starting with `.`, no `\` or `:`.
  Enforced wherever a name becomes a path. `remove` checks all names before changing anything.
- `importTarball` verifies integrity. A cache file that fails is skipped and the package is
  downloaded instead.
- Yarn cache matching is by exact file name.
- pnpm directory hits are dropped: an extracted folder cannot be checked against a tarball hash.
  This removes pnpm cache reuse until it can be verified.

## Out of scope
Entries already in a store are still trusted; delete the store to clear bad ones.
