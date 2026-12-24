# A page for the file viewer

No page of core shows a file in the viewer, so this page does it for the spec beside it. No build and no test run has them: they wait for the fixture package with its own routes. The type check and Biome read both.

When that package is there:

1. Move `FileViewerPage.tsx` to a route of the package. The route file also exports `ErrorBoundary`, as each page does.
2. Move `file-viewer.spec.ts` and `pdf-file.ts` to `tests/e2e/`, and correct their imports and `PAGE`.
3. Delete this directory.
