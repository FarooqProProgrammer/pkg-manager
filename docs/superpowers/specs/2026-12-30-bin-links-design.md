# .bin links

## Problem
There is no `node_modules/.bin`, so `tsc` and `vite` cannot be run. Vite also fails without the
platform binaries that rollup and esbuild list as optional dependencies.

## Design
- `node_modules/.bin` gets the commands of direct dependencies, read from the installed
  `package.json`. Unix: a relative symlink, target made executable. Windows: `.cmd` and sh shims.
- On a name clash, the package named like the command wins, else the first by name.
- `install` and `remove` delete commands pkgm made that are no longer wanted.
- A command name must be a plain file name; its target must stay inside its package.
- Transitive optional dependencies are resolved and locked for every platform, but only those
  matching `os`, `cpu` and `libc` are installed. One that cannot be resolved is skipped.
- Lockfile entries written without this information are refreshed once, keeping their
  version, URL and integrity.

## Out of scope
Lifecycle scripts, commands of transitive dependencies, a `pkgm run` command.
