# Vitest

Vitest selects test files inside one project. It follows the import graph from each test file and runs the tests that import a changed file. It does not know other packages, so a workspace still needs package selection on top, such as turbo's filter.

Sources:

- https://vitest.dev/guide/cli, the options `--changed`, `--since-last-run` and the command `vitest related`
- https://vitest.dev/config/changed
- https://vitest.dev/guide/recipes/affected-tests, "Running Only Affected Tests"
- `packages/vitest/src/node/vcs/git.ts` in the vitest repository, for the git commands it runs

## `--changed <ref>`

```sh
vitest run --changed main
```

- Vitest runs `git diff <ref>...HEAD`, so it compares with the merge base. It adds staged files, modified files and untracked files.
- Without a value, `--changed` covers only uncommitted changes. Right after a commit it selects nothing.
- A change to a file that every test in the project loads runs every test of the project. The docs name setup files, global setup, a custom environment, `.env` files and the config file with all it imports. `forceRerunTriggers` adds more. By default it holds the config file and `package.json`.
- When no test is affected, Vitest prints "No affected test files found" and exits 0. Vitest 5.1.0 showed this.

## Where it fits

Use `--changed` while you work in one package, for quick feedback:

```sh
pnpm --filter <package> exec vitest run --changed main
```

Keep it out of verify.mjs. There, each selected package runs all its tests. A package that EXTRA_TESTS adds is there because one of its tests reads a file of another package. Vitest cannot see that read, so `--changed` would select none of that package's tests.

## Its limits

- The graph holds imports only. A test that reads a file with `readFileSync` or `fetch` is not linked to that file. Vitest 5.1.0 showed this: a change to a text file that a test read selected no test. EXTRA_TESTS and the guard cover those reads at the package level only.
- A dynamic `import(path)` built from a variable is not in the graph. The docs say so for `vitest related`.
- A dependent package sees a change in another package only when its import resolves to the source file that changed. When the import resolves to built output, such as `dist/`, the changed source file is not in the graph, and the dependent's tests do not run.
- Files passed to `toMatchFileSnapshot` are not tracked.

Each limit is a reason to keep the full suite once per batch.

## Where it runs

Vitest keeps the working directory it starts in. A bare `resolve('src/a.png')` or `readFileSync('src/a.png')` in a test, or in code that a test runs, reads from there.

- Started per package, as `turbo run test` starts each package's `vitest run`, it runs in the package's folder. Leave TESTS_RUN_FROM in affected.mjs at `'package'`.
- Started once at the root, with `projects` in a root config, every project runs from the root. Set TESTS_RUN_FROM to `'root'`, so the guard starts a bare read there and sees a read of another project's file.

## Projects without a package.json

A repo of one package can hold its Vitest projects in folders with no `package.json` of their own, such as `src/client` and `src/server`. No workspace filter knows those projects. Name them in PROJECTS in affected.mjs, as the skill's section "Test projects without a package.json" says, and select them by name in CONFIG of verify.mjs:

```js
testAll: ['pnpm', 'vitest', 'run'],
testFiltered: (names) => ['pnpm', 'vitest', 'run', ...names.map((name) => `--project=${name}`)],
```

- Vitest takes `--project` more than once, and runs each project it names.
- A project's name is `test.name` in its config. Without one, Vitest 5.1.0 takes the `name` of a `package.json` in the project's folder, then the folder's own name. The function `resolveProjectName` in its built code shows this.
- Vitest stops with "No projects matched the filter" when no project has a name it was given. A name in PROJECTS that no project has fails the run only when it is the only name. Otherwise the run passes without that project's tests. Check each name in PROJECTS once, and again when a project is renamed: `pnpm vitest list --project=<name>` fails on a name that no project has.
- A project can take its tests from more than one folder, such as a server project whose `include` also holds `src/shared/**/*.test.ts`. Name that project in the entry of each such folder.
- A folder whose code more projects load than run its tests, such as `src/shared` that the client and the server load, takes both in `runs`. Name in `tests` the projects whose `include` holds the folder's tests, such as `tests: ['server']`. Then a shared test that reads a server fixture needs no EXTRA_TESTS entry that runs the client project. Shared code that is no test and reads a server file still needs one, because the client loads it.
- TEST_FILE in affected.mjs tells the guard which files are tests. Its default matches Vitest's default `include`, `**/*.{test,spec}.?(c|m)[jt]s?(x)`. When a project sets its own `include`, write TEST_FILE to match the same names.

## `--since-last-run`

Vitest 5.1.0 added `--since-last-run`. It records the files each test loaded and reruns a test when one of those files is newer than the test's last run. Git takes no part. It fits a loop of edits inside one session. It does not fit verify, because its baseline is the last run on this machine, not the base ref. A fresh worktree has no records, so its first run is a full run.
