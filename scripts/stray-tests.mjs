// Finds unit tests that Vitest does not run: with `passWithNoTests`, a test in another directory stops silently.
import { globSync } from 'node:fs'

// The output directories of .gitignore. Git itself is no help here: it also ignores each feature clone.
const OUTPUT = 'build,dist,tmp,test-results,playwright-report'

const EXCLUDED = [
    '**/node_modules/**',
    // The old code, which no tool runs
    'legacy/**',
    `{android,ios,${OUTPUT}}/**`,
    `packages/*/{${OUTPUT}}/**`,
]

// `include` is the list of vitest.config.ts. A glob with `**` does not enter a dot directory.
export function strayTests({ appDir, include, root = '.' }) {
    const options = { cwd: appDir, exclude: EXCLUDED }
    const run = new Set(globSync(include, options))
    return globSync(`${root}/**/*.test.{ts,tsx}`, options)
        .filter(file => !run.has(file))
        .sort()
}
