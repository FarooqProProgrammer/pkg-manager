# pnpm-style isolated node_modules

## Problem
Packages are symlinked straight from the global store, so Node looks for their dependencies
inside the store and fails. Only one version per name can be installed.

## Design
- `node_modules/.pkgm/<name@version>/node_modules/<name>`: real folder, files hardlinked from the
  store (copied across drives). `/` in scoped names becomes `+`.
- Each dependency is a link beside it, to that dependency's own folder.
- `node_modules/<name>`: links for direct dependencies only. Old links pkgm made are removed.
- Lockfile v2: `specifiers` maps `name@range` to `name@version`; `packages` is keyed by
  `name@version`. A range with no entry reuses a locked version that satisfies it, else asks the
  registry. v1 lockfiles are read and keep their versions.
- Names and versions are validated before they become paths.

## Out of scope
`.bin` links, lifecycle scripts, peer and transitive optional dependencies, a hoisted fallback
for packages that require what they do not declare, deleting unused `.pkgm` folders.
