// The last `--enable-features` on the command line replaces the earlier ones, and Playwright sets one itself. Playwright
// gives no way to read it, so it has a copy here. `browser-args.spec.ts` compares it with the installed Playwright.
const PLAYWRIGHT_FEATURES = ['CDPScreenshotNewSurface']

/**
 * Chromium draws no part of a page before it comes into view. By default it draws 3000 px around the view, on macOS on a
 * thread of the lowest priority. The main thread can wait for that thread, and on a busy machine the page then hangs.
 * See "The browser draws nothing in advance" in `docs/v1/test-harness.md`, also for what it does not correct.
 */
const NO_DRAWING_IN_ADVANCE = 'SmallerInterestArea:size_in_pixels/0'

/** For each browser of the specs, by `launchOptions` in `playwright.config.ts`. */
export const BROWSER_ARGS = [
    `--enable-features=${[...PLAYWRIGHT_FEATURES, NO_DRAWING_IN_ADVANCE].join(',')}`,
]
