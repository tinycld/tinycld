# @tinycld/package-scripts

`tinycld-pkg` is the developer tool that runs the checks of one workspace member, or of
all of them. It is nested in the `tinycld` repo and is a workspace member. It is not the
user-facing `tinycld` command line tool (`cli/`).

Run it with `pnpm exec tinycld-pkg <verb>` from inside a member (the app shell, core or
a feature sibling). It finds the member from the current directory.

## Commands

| Verb | What it runs |
|---|---|
| `check` | Biome (scoped to the member), then tsc, then vitest when the member has a `vitest.config.ts`, then `playwright test --list` when it has a `playwright.config.ts` (a load check of the specs). It stops at the first failure. |
| `typecheck` | tsc only. |
| `test` | vitest only. Name test files to run only them: `tinycld-pkg test tests/a.test.ts`. |
| `test:e2e` | Playwright. Name spec files of one or more members to run them in one Playwright run (one server start, one web export, one seed). |
| `help:screenshots` | Takes the screenshots of the member's in-app help topics (`help/screenshots.ts`). One member at a time. |

## Flags

- `--all` — run the verb for every member that has its config (`tsconfig.json` for
  `typecheck` and `check`, `vitest.config.ts` for `test`, `playwright.config.ts` for
  `test:e2e`):
  - `typecheck` runs the shell, core and each feature sibling.
  - `test` runs the shell and each feature sibling. Core runs only when the shell does
    not, because the shell's vitest run already runs core's tests.
  - `check` runs the full check for the shell and each feature sibling, and only
    `typecheck` for core, because the shell's check already lints core and runs its tests.
  - `test:e2e` runs only the feature siblings, not the shell or core.

  You cannot combine it with file names, with `-- <runner args>`, or with
  `help:screenshots`.
- `--bail` — with `--all`, stop after the first member that fails.
- `--skip-export` — `test:e2e` only: use the last web export. Use it only when no source
  changed since the last e2e run.
- `--topic <id>` — `help:screenshots` only: take the screenshots of one topic.
- `-- <args>` — send the arguments after `--` to the runner as they are (vitest,
  Playwright or tsc), for example `tinycld-pkg test:e2e a.spec.ts -- -g "title"`.

## Examples

```sh
cd ~/code/tinycld/mail && pnpm exec tinycld-pkg check
# Spec paths are relative to the workspace root or to the current directory.
cd ~/code/tinycld
pnpm exec tinycld-pkg test:e2e mail/tests/mail-inbox.spec.ts tinycld/tests/e2e/help.spec.ts
```

## More

- Quality checks and the ecosystem-wide scripts: [CONTRIBUTING.md](../CONTRIBUTING.md).
- How `check --all` treats core (only its standalone typecheck, because the shell's run
  already covers it): [README.md](../README.md#working-in-this-repo).
- `help:screenshots` in detail: [docs/packages.md](../docs/packages.md).
- Playwright is pinned exactly in `core/package-versions.json`, because this tool imports
  an undocumented Playwright file matcher. See "Vendor version pins" in CONTRIBUTING.md.
