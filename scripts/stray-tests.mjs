// Finds unit tests that Vitest does not run: with `passWithNoTests`, a test in another directory stops silently.
import { globSync } from 'node:fs'

// `include` is the list of vitest.config.ts. A glob with `**` does not enter a dot directory.
export function strayTests({ appDir, include, root = '{lib,packages}' }) {
    const options = { cwd: appDir, exclude: ['**/node_modules/**'] }
    const run = new Set(globSync(include, options))
    return globSync(`${root}/**/*.test.{ts,tsx}`, options)
        .filter(file => !run.has(file))
        .sort()
}
