# Two packages for the search

No package of the app gives a search, so these two do it for the spec beside them. No build and no test run has them: they wait for the fixture packages of the e2e run. The type check and Biome read them.

- `searchalpha` has three records and 30 minutes. The word `fail-alpha` makes its search fail, and `flood-alpha` gives too many matches.
- `searchbeta` has three records. One of them has both words, so the search shows a row when the other package fails.

When the e2e run has fixture packages:

1. Move the directories in `packages/` to `tests/fixtures/packages/`.
2. Move `search-palette.spec.ts` to `tests/e2e/`, and change `'../../e2e/` in its imports to `'./`.
3. Delete this directory.
