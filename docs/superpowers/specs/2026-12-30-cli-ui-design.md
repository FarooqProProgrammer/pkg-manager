# A clearer, better looking CLI

Status: approved 2026-12-30 from a mockup.

## Design
- Every command starts with `pkgm  <command>`, indents by two spaces and ends with a result line.
- Colour: green for success, yellow for warnings, red for danger, dim for detail.
- `install` and `add` show a spinner and progress bar, then `✔ Resolved`, `✔ Fetched`, `✔ Done in`.
- `add` lists `+ name version` for what was asked for; `remove` lists `- name`.
- The preview groups vulnerabilities with a count by severity. In a terminal it shows the first 5
  and `… N more`; redirected output lists all of them.

## Rules
- No colour when output is not a terminal, `NO_COLOR` is set or `TERM=dumb`.
- No animation in those cases or when `CI` is set. Only finished lines are printed.
- ASCII symbols on a Windows console that may not draw Unicode.
- Registry text is still stripped of control characters. A check that did not run is never
  shown with a success mark.
- Progress lines never wrap. No new dependencies.

## Differences from the mockup
The install summary shows reused and downloaded counts, not a size: the size is not known
without extra registry requests.
