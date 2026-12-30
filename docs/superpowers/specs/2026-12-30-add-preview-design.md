# `pkgm add --preview`

Status: draft, waiting for approval. No code yet.

## Intent

Show what a dependency brings into a project before it gets there. It is the first step of
"the package manager that shows you what you're about to install".

## What the user sees

```
$ pkgm add express --preview

express@4.21.2 would add 68 packages (2.1 MB unpacked, 1.4 MB not yet in the store)

Vulnerabilities (2)
  high      some-pkg@1.2.0     Prototype pollution    https://github.com/advisories/GHSA-...
            via express > body-parser > some-pkg
  moderate  other-pkg@0.3.1    ...

Install scripts (1)    pkgm does not run these, so the package may not work
  native-thing@2.0.0   postinstall: node build.js

Also worth knowing
  deprecated           old-thing@1.0.0: "use new-thing"
  published recently   fresh-thing@5.0.1, 2 days ago

Install? [y/N]
```

The numbers and names above are invented to show the layout. A section with nothing to report
is one line, for example `Vulnerabilities: none known`.

## Rules

- Nothing is written before a yes: not `package.json`, the lockfile, `node_modules` or the store.
- A yes installs exactly the versions shown.
- The default answer is no. Without a terminal, the preview prints and nothing is installed.
  `--yes` installs without asking.
- `-D` works as it does today. Several packages give one combined preview.
- A check that could not run says `could not check`. It never says `none`.
- Exit code 0 after a preview, whether or not the user installs. Exit code 1 on an error.

## What is reported

| Item | Source | Notes |
|------|--------|-------|
| New packages | Resolve the tree with the new dependency and compare with the current lockfile | This platform's packages only |
| Unpacked size | `dist.unpackedSize` in registry metadata | Shows `unknown` for packages without it |
| Not yet in the store | The same, for integrity hashes the store lacks | |
| Vulnerabilities | `POST <registry>/-/npm/v1/security/advisories/bulk` | Checked with npmjs on 2026-12-30 |
| Path to a package | The resolved tree | Shortest path, one per package |
| Install scripts | `scripts.preinstall`, `install`, `postinstall` in the version metadata | |
| Deprecated | `deprecated` in the version metadata | |
| Published recently | `time[version]` in registry metadata | Under 7 days old |

Vulnerabilities are checked for the new packages only. The request sends their names and versions
to the configured registry, the same registry that is asked to resolve them.

## Approaches

1. **Registry metadata only (chosen).** Downloads no tarballs, so it is fast and runs nothing.
   It can only report what the publisher declared.
2. **Download and inspect the files.** Could spot network or process use in the code. Much slower,
   and a simple text scan gives many false alarms.
3. **Both, with inspection behind a flag.** Most complete, twice the surface to build and test.

Approach 1 answers the common questions (how much, is it known bad, does it run scripts).
File inspection belongs with the later upgrade risk diff.

## How it fits the code

- `src/resolve/registry.ts`: also return size, scripts, deprecation and publish time. Fetch each
  package's metadata once per run; today it is fetched again for every new range.
- `src/resolve/advisories.ts` (new): the bulk request, with a timeout.
- `src/install/preview.ts` (new): resolve with `resolveTree`, compare, collect the findings.
  It returns data and prints nothing.
- `src/commands/add.ts`: print the report and ask.
- `src/install/engine.ts`: on yes, save the previewed resolution to the lockfile, then install.

Package names, versions, advisory titles and deprecation messages come from strangers. Strip
control characters before printing them, so they cannot rewrite the terminal.

## Tests

With the fake registry in `tests/helpers/registry.ts`, plus an advisory endpoint:

- Saying no leaves every file and the store unchanged.
- Saying yes installs the previewed versions, even if a newer one was published in between.
- Each section reports its case, and says `none` when there is nothing.
- A failing advisory endpoint gives `could not check`.
- Without a terminal nothing is installed; with `--yes` it is.
- Control characters in a deprecation message are not printed.

## Not included

- Previewing `install`, `update` or `remove`
- Blocking installs by policy
- Looking inside package files
- Maintainer or publisher changes, which need an earlier version to compare with
- `--json` output
- Peer dependencies, which pkgm does not install yet

## Decisions for you

These are my proposals. Change any of them.

1. **Preview is opt-in** through `--preview`. Making it the default would fit the positioning
   better, but would interrupt every `add`.
2. **A vulnerability does not block.** It is shown, and the answer stays yours.
3. **"Recently" means under 7 days.**
