# Problems left over from the two reviews

Status: approved 2026-12-30 ("fix the remaining problems too").

- `install` and `add` name optional packages they had to skip.
- Ctrl-C during the spinner clears the half-drawn line.
- Ctrl-C or a failure during `add` leaves package.json as it was: write it after installing.
- The ASCII success mark differs from the added-package mark.
- CLI tests always run against a fresh build.
- `add` stops if pkgm-lock.json changed since the preview.
- A package named twice counts once; the last one wins.
- A preview with no known size says so instead of "0 B".
- The terminal prompt has tests.
- Tests run on Windows and Linux in GitHub Actions.
