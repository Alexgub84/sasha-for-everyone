# Fixes

One page for each fault that was fixed: what was wrong, what is different now,
and which test stops it coming back. The folder is the list. What is still wrong
is under "Known limits" in [assistant.md](../assistant.md).

Name the page `<issue>-<short-name>.md`. When one issue is fixed in parts, each
part has its own page: `<issue>a-<short-name>.md`, `<issue>b-<short-name>.md`.

```markdown
# <the fault, one line>

- Issue: #N
- What was wrong:
- What changes for a customer or the owner:
- The rule that now holds:
- What stops it coming back: `path/to/test.ts` :: "exact test name"
- What was not checked:
```

All six lines must be there and say something. A line may go on in indented lines
below it.

On the guard line, the path starts at the top of the repository, and the name is
the whole name given to `it(` or `test(`, without the names of the suites around
it. For more than one test, separate the pairs with `;`. A name made by
`it.each` cannot be named: write a plain `it` for the guard. Choose a test that
`npm test` runs.

`npm test` fails when a line is missing, a named file or test is gone, or the
test is switched off (`skip`, `todo`, `only`). It does not see that a test was
made weaker, that the file is one no test command runs, or that a fix has no
page at all. Review does that.
