import { defineConfig } from '@playwright/test'

// No `webServer`: each worker starts its own Ferrobase test server (tests/e2e/harness/test.ts).
export default defineConfig({
    testDir: '.',
    testMatch: ['tests/e2e/**/*.spec.ts', 'packages/*/tests/**/*.spec.ts'],
    // Playwright matches the patterns at each depth, so the old specs need their own exclusion
    testIgnore: 'legacy/**',
    // The clone of a feature in packages/ is ignored by git, and its specs must run
    respectGitIgnore: false,
    globalSetup: './tests/e2e/harness/global-setup.ts',
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    use: { trace: 'retain-on-failure' },
})
