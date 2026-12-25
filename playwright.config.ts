import { defineConfig } from '@playwright/test'
import { BROWSER_ARGS } from './tests/e2e/harness/browser-args'

const APP_DIR = RegExp.escape(import.meta.dirname)
const ALONE = 'tests/e2e/core-alone/**/*.spec.ts'
// The old specs, and the copies of the repo that a tool keeps in a dot directory. Playwright matches the absolute path,
// so both start at the app: a glob would also hide the specs of a lane below a directory of such a name.
const IGNORED = [new RegExp(`^${APP_DIR}/legacy/`), new RegExp(`^${APP_DIR}/(?:.*/)?\\.[^/]+/`)]

// No `webServer`: each worker starts its own Ferrobase test server (tests/e2e/harness/test.ts).
export default defineConfig({
    // Full paths here and in `globalSetup`: the config of a feature imports this one, from another directory
    testDir: import.meta.dirname,
    // `pnpm run e2e` builds the app once for each: `alone` has no package in packages/ (scripts/e2e.mjs). An output
    // directory for each, because a run empties the ones of its projects.
    projects: [
        {
            name: 'alone',
            testMatch: ALONE,
            outputDir: `${import.meta.dirname}/test-results/alone`,
        },
        {
            name: 'app',
            testMatch: ['tests/e2e/**/*.spec.ts', 'packages/*/tests/**/*.spec.ts'],
            // The list of a project replaces the one of the config
            testIgnore: [...IGNORED, ALONE],
            outputDir: `${import.meta.dirname}/test-results/app`,
        },
    ],
    testIgnore: IGNORED,
    // The clone of a feature in packages/ is ignored by git, and its specs must run
    respectGitIgnore: false,
    globalSetup: `${import.meta.dirname}/tests/e2e/harness/global-setup.ts`,
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    // Also for a browser that a spec starts itself. A `launchOptions` with `args` in a spec or a feature replaces these.
    use: { trace: 'retain-on-failure', launchOptions: { args: BROWSER_ARGS } },
})
