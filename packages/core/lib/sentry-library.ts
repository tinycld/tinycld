/** The library of the error reports. A page gets it only when the server asks for reports. */
export const loadSentry = () => import('@sentry/react-native')

/**
 * The name of the build that runs, for the reports: the server writes it into each page. Read when this module loads,
 * because the first render of One removes it from the page.
 */
export const runningBuild: string | null =
    globalThis.document?.querySelector('meta[name="ferrobase-build"]')?.getAttribute('content') ??
    null
