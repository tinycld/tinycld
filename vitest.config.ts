import { configDefaults, defineConfig } from 'vitest/config'

const NATIVE_TESTS = 'packages/*/lib/**/*.native.test.ts'

// The web build does the same. The native package has Flow source, which Vitest cannot read.
const WEB_ALIAS = { 'react-native': 'react-native-web' }

interface TestFiles {
    include: string[]
    exclude: string[]
}

/** The tests of one platform. The files of the platform come first, as in its build. */
function project(name: 'web' | 'native', files: TestFiles) {
    return {
        resolve: {
            extensions: [`.${name}.tsx`, `.${name}.ts`, '.tsx', '.ts', '.mjs', '.js', '.json'],
            alias: name === 'web' ? WEB_ALIAS : undefined,
            // `@ferrobase/client` is a link to a directory that has no `node_modules`
            dedupe: ['react', '@tanstack/db'],
        },
        test: {
            name,
            // With no file, Node gives no `localStorage` and prints a warning. This gives each worker one in memory.
            execArgv: ['--localstorage-file=:memory:'],
            testTimeout: 30_000,
            hookTimeout: 120_000,
            ...files,
        },
    }
}

// `scripts/check.mjs` reads it from the config below, to find a test that no project runs
const include = [
    'lib/**/*.test.ts',
    'packages/*/server/**/*.test.ts',
    'packages/*/lib/**/*.test.ts',
]

// The server tests start `ferrobase test-server` (`FERROBASE_BIN`), so their limits are those of the Ferrobase
// example app. UI behavior has e2e tests and is not here.
export default defineConfig({
    test: {
        include,
        passWithNoTests: true,
        projects: [
            project('web', { include, exclude: [...configDefaults.exclude, NATIVE_TESTS] }),
            project('native', { include: [NATIVE_TESTS], exclude: configDefaults.exclude }),
        ],
    },
})
