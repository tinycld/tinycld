import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { configDefaults, defineConfig } from 'vitest/config'

// A feature has its client code in the root of the package. Core has a folder for each side.
const PACKAGE_LIBS = [
    'packages/*/lib',
    'packages/core/{client,shared}/lib',
    'packages/core/{client,shared}/internal/lib',
]
const NATIVE_TESTS = PACKAGE_LIBS.map(lib => `${lib}/**/*.native.test.ts`)

// Full paths: the config of a feature imports this one, from another directory
const inApp = (path: string) => resolve(import.meta.dirname, path)

// The web build does the same. The native package has Flow source, which Vitest cannot read.
const WEB_ALIAS = {
    'react-native': inApp('tests/react-native-with-class-names.ts'),
    // Its default file is CommonJS, and Node reads what that one imports
    'react-native-svg': inApp('node_modules/react-native-svg/lib/module/index.js'),
}

interface TestFiles {
    include: string[]
    exclude: string[]
}

const PACKAGE_LIST = 'ferrobase:packages'

// The build of the app makes this module. A test that needs packages gives them with `vi.mock`, which works only for a
// module that exists.
const emptyPackageList = {
    name: 'empty-package-list',
    resolveId: (id: string) => (id === PACKAGE_LIST ? `\0${PACKAGE_LIST}` : undefined),
    load: (id: string) =>
        id === `\0${PACKAGE_LIST}`
            ? 'export const packages = []; export default packages'
            : undefined,
}

// Vite must read these, not Node: they import `react-native`, and files with no extension
const UI_LIBRARIES = [
    /node_modules\/(@gluestack-ui|@react-native-aria)\//,
    /node_modules\/(lucide-react-native|react-native-)/,
]

// Their packages name source maps of files that they do not have, and Vite prints a warning for each
const withoutSourceMaps = {
    name: 'ui-libraries-without-source-maps',
    load: (id: string) =>
        /node_modules\/@gluestack-ui\/.*\.jsx?$/.test(id)
            ? readFileSync(id, 'utf8').replace(/\/\/# sourceMappingURL=.*/, '')
            : undefined,
}

/** The tests of one platform. The files of the platform come first, as in its build. */
function project(name: 'web' | 'native', files: TestFiles) {
    return {
        plugins: [emptyPackageList, withoutSourceMaps],
        resolve: {
            extensions: [
                ...['tsx', 'ts', 'js'].map(extension => `.${name}.${extension}`),
                ...['.tsx', '.ts', '.mjs', '.js', '.jsx', '.json'],
            ],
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
            setupFiles: [inApp('tests/unit-setup.ts')],
            server: { deps: { inline: UI_LIBRARIES } },
            ...files,
        },
    }
}

// `scripts/check.mjs` reads it from the config below, to find a test that no project runs
const include = [
    'lib/**/*.test.ts',
    'packages/*/server/**/*.test.ts',
    ...PACKAGE_LIBS.map(lib => `${lib}/**/*.test.ts`),
]

// The server tests start `ferrobase test-server` (`FERROBASE_BIN`), so their limits are those of the Ferrobase
// example app. UI behavior has e2e tests and is not here.
export default defineConfig({
    // `include` starts here. With the directory of a feature as the root it finds no test, and the run passes.
    root: import.meta.dirname,
    test: {
        include,
        passWithNoTests: true,
        projects: [
            project('web', { include, exclude: [...configDefaults.exclude, ...NATIVE_TESTS] }),
            project('native', { include: NATIVE_TESTS, exclude: configDefaults.exclude }),
        ],
    },
})
