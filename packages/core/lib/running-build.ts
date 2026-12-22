/**
 * The name of the build that runs: the server writes it into each page. Null when the page has none. Read when this
 * module loads, because the first render of One removes it from the page (G72 of FERROBASE-GAPS.md).
 */
export const runningBuild: string | null =
    globalThis.document?.querySelector('meta[name="ferrobase-build"]')?.getAttribute('content') ??
    null
