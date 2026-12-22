import { defineConfig } from 'vitest/config'

// The server tests start `ferrobase test-server` (`FERROBASE_BIN`), so their limits are those of the Ferrobase
// example app. UI behavior has e2e tests and is not here.
export default defineConfig({
    resolve: {
        // The file of the web platform first, as in the web build
        extensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.mjs', '.js', '.json'],
        // `@ferrobase/client` is a link to a directory that has no `node_modules`
        dedupe: ['react', '@tanstack/db'],
    },
    test: {
        // With no file, Node gives no `localStorage` and prints a warning. This gives each worker one in memory.
        execArgv: ['--localstorage-file=:memory:'],
        include: ['packages/*/server/**/*.test.ts', 'packages/*/lib/**/*.test.ts'],
        testTimeout: 30_000,
        hookTimeout: 120_000,
        passWithNoTests: true,
    },
})
