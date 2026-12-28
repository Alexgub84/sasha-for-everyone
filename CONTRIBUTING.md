# Contributing

The project is in an early stage. Please open an issue before writing a large
change. By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md).

## Help without writing code

You do not have to run the project. Read what she is told in
[docs/instructions.md](docs/instructions.md) and
[suggest a better instruction](../../issues/new?template=instruction.yml), or
[open an idea](../../issues/new?template=idea.yml) about a situation in your
business. The rules below about tests and commits are for changes to the code.

A change to a safety text needs a conversation that shows it does not make her
less safe. Describe it in the issue; a maintainer can run it.

## Run it

Node 24 (see `.nvmrc`). The tests need no Docker and no installed Postgres: with
no `TEST_DATABASE_URL` they start one of their own and remove it afterwards. Set
`TEST_DATABASE_URL` to use a server of yours; every test file makes its own
database there. Without a database the tests fail; they are never skipped.

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

`npm ci` installs two git hooks. They run exactly this:

- Before a commit: `gitleaks protect --staged` when
  [gitleaks](https://github.com/gitleaks/gitleaks) is installed, Prettier on the
  staged files, `npm run lint`, `npm run typecheck`.
- Before a push: `npm run lint`, `npm run typecheck`, `npm test`.

Neither runs `npm run test:e2e`. CI does.

## Reporting a problem in private

[SECURITY.md](SECURITY.md) and the code of conduct point to GitHub's private
vulnerability reporting.

## Make a change

1. One issue per pull request, and the pull request says `Closes #N`.
2. Write the test first and watch it fail, then make it pass. See
   [docs/testing.md](docs/testing.md).
3. A fix of a reported fault also adds a page in [docs/fixes](docs/fixes) and a
   test that fails if the fault comes back.
4. Use [Conventional Commits](https://www.conventionalcommits.org):
   `feat: add a thing (#12)`.
5. Dependencies are pinned to exact versions.
6. Code and documentation are in English. Hebrew appears only where the product
   speaks it.
7. Add a line to `CHANGELOG.md` for anything a user would notice.

Nothing is added that no code calls. `npm run lint` fails on a new export, or a
new method of an exported interface, that nothing calls: use it, or add it to
[docs/not-yet-used.md](docs/not-yet-used.md) with a reason. That page also says
what the check cannot see.

To change a table, edit `packages/db/src/schema.ts`, run `npm run db:generate`
and commit the migration it writes. Never write a migration by hand. Add new
tables to [docs/database.md](docs/database.md).

The settings file of a copy that runs fills its database at the first start
only: after that, editing the file alone does nothing. To try a changed file, run
`npm run settings:replace -- --confirm`, or start on an empty database.

## No private data

No real names, phone numbers, e-mail addresses, messages, ids or keys anywhere:
not in code, tests, examples, commits, issues or pull requests.

- Use the invented people in [scripts/example-cast.md](scripts/example-cast.md),
  phone numbers `9725000000NN` and addresses at `example.com`.
- `npm run check:private` fails on Israeli mobile numbers and long account ids.
  It can also check your own list of names: point `CHECK_PRIVATE_TERMS` at a JSON
  file kept outside the repository:
  `{ "latin": [], "hebrew": [], "hebrewStandalone": [] }`.
