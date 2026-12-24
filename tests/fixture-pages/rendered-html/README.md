# A page for rendered HTML and print

No page of core shows HTML that a server made of a file, so this page does it for the spec beside it. No build and no test run has them: they wait for the fixture package with its own routes. The type check and Biome read both.

When that package is there:

1. Move `RenderedHtmlPage.tsx` to a route of the package. The route file also exports `ErrorBoundary`, as each page does.
2. Move `rendered-html.spec.ts` to `tests/e2e/`, and correct its imports and `PAGE`. Move `surface-shell.spec.ts` too: it needs no page, only the server.
3. Give the package a route on the server that makes HTML, so that the spec also covers `useRenderedHtml`.
4. Delete this directory.
