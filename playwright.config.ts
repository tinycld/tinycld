import { defineConfig } from '@playwright/test'

const APP_DIR = RegExp.escape(import.meta.dirname)

// No `webServer`: each worker starts its own Ferrobase test server (tests/e2e/harness/test.ts).
export default defineConfig({
    // Full paths here and in `globalSetup`: the config of a feature imports this one, from another directory
    testDir: import.meta.dirname,
    testMatch: ['tests/e2e/**/*.spec.ts', 'packages/*/tests/**/*.spec.ts'],
    // The old specs, and the copies of the repo that a tool keeps in a dot directory. Playwright matches the absolute
    // path, so both start at the app: a glob would also hide the specs of a lane below a directory of such a name.
    testIgnore: [new RegExp(`^${APP_DIR}/legacy/`), new RegExp(`^${APP_DIR}/(?:.*/)?\\.[^/]+/`)],
    // The clone of a feature in packages/ is ignored by git, and its specs must run
    respectGitIgnore: false,
    globalSetup: `${import.meta.dirname}/tests/e2e/harness/global-setup.ts`,
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    use: { trace: 'retain-on-failure' },
})
