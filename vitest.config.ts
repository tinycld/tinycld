import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { ferrobaseOptional } from '@ferrobase/client/vite'
import { configDefaults, defineConfig } from 'vitest/config'
// With the extension: Node loads this file too (`scripts/check.mjs`), and does not add one
import { ShardSequencer } from './tests/shard-sequencer.ts'

// The code that a build of the app can hold, without the server code. A test is beside its module there. A feature has
// its client code in `lib/` and its code for both sides in `shared/`. `packages/*/shared` is also the `shared/` of core.
const CLIENT_CODE = ['packages/*/{lib,shared}', 'packages/core/client']
const NATIVE_TESTS = CLIENT_CODE.map(folder => `${folder}/**/*.native.test.ts`)

// Full paths: the config of a feature imports this one, from another directory
const inApp = (path: string) => resolve(import.meta.dirname, path)

// Core imports its own internal files by name, and `exports` of the package refuses them. Also, the paths that
// `ferrobase types` writes for a feature name a file with no platform, and never the one of `extensions` below.
const CORE_ALIAS = {
    '@tinycld/core': inApp('packages/core'),
    // The start options of each test server: see `tests/real-time-server.ts`
    '@ferrobase/client/testing': inApp('tests/ferrobase-testing.ts'),
}

// The web build does the same. The native package has Flow source, which Vitest cannot read.
const WEB_ALIAS = {
    'react-native': inApp('tests/react-native-with-class-names.ts'),
    // The default file of each one is CommonJS, and Node reads what that one imports
    'react-native-svg': inApp('node_modules/react-native-svg/lib/module/index.js'),
    'react-native-marked': inApp('node_modules/react-native-marked/dist/module/index.js'),
    // `react-native-marked` imports these two
    '@jsamr/react-native-li': inApp('node_modules/@jsamr/react-native-li/lib/module/index.js'),
    'react-native-reanimated-table': inApp(
        'node_modules/react-native-reanimated-table/lib/module/index.js'
    ),
}

interface TestFiles {
    include: string[]
    exclude: string[]
}

// The build of the app makes these modules. A test that needs packages gives them with `vi.mock`, which works only for a
// module that exists.
const PACKAGE_MODULES = new Map([
    [
        'ferrobase:packages',
        'export const packages = []; export const slots = {}; export const slot = () => []; export const build = { app: { commit: null, builtAt: null }, server: { version: "" }, packages: {} }; export default packages',
    ],
    ['ferrobase:packages/schemas', 'export const schemas = {}; export default schemas'],
])

const emptyPackageModules = {
    name: 'empty-package-modules',
    resolveId: (id: string) => (PACKAGE_MODULES.has(id) ? `\0${id}` : undefined),
    load: (id: string) => (id.startsWith('\0') ? PACKAGE_MODULES.get(id.slice(1)) : undefined),
}

// The project of a feature's code leaves its test files out, so Vite gives such a file none of the `paths` of that project,
// which name the peers. So an import of a test file resolves as one of the manifest of its package, which is in the project.
const testImports = {
    name: 'imports-of-a-feature-test',
    enforce: 'pre' as const,
    resolveId(
        this: { resolve: (source: string, importer: string, options: object) => unknown },
        source: string,
        importer: string | undefined,
        options: object
    ) {
        const [, dir] = /^(.*\/packages\/[^/]+)\/.*\.test\.tsx?$/.exec(importer ?? '') ?? []
        if (!dir || source.startsWith('.')) return
        return this.resolve(source, `${dir}/manifest.ts`, { ...options, skipSelf: true })
    },
}

// Vite must read these, not Node: they import `react-native`, and files with no extension
const UI_LIBRARIES = [
    /node_modules\/(@gluestack-ui|@jsamr|@react-native-aria|@react-navigation)\//,
    /node_modules\/(lucide-react-native|react-native-)/,
    /node_modules\/one\//,
]

// Their packages name source maps of files that they do not have, and Vite prints a warning for each
const withoutSourceMaps = {
    name: 'ui-libraries-without-source-maps',
    load: (id: string) =>
        /node_modules\/@gluestack-ui\/.*\.jsx?$/.test(id)
            ? readFileSync(id, 'utf8').replace(/\/\/# sourceMappingURL=.*/, '')
            : undefined,
}

// Babel is a peer of the package that has the plugin, and not of this app
const ofWorklets = createRequire(inApp('node_modules/react-native-worklets/package.json'))
const { transformSync } = ofWorklets('@babel/core')
const WORKLETS_PLUGIN = ofWorklets.resolve('react-native-worklets/plugin')

// The build of the app does the same. Without it, a hook of Reanimated on the web does not know what its worklet reads,
// and it throws.
const worklets = {
    name: 'worklets',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
        const isOfApp = /\.tsx?$/.test(id) && !id.includes('/node_modules/')
        if (!isOfApp || !/react-native-reanimated|['"]worklet['"]/.test(code)) return
        return withBabel(code, id, WORKLETS_PLUGIN)
    },
}

function withBabel(code: string, id: string, plugin: unknown) {
    return transformSync(code, {
        filename: id,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: { plugins: ['typescript', 'jsx'] },
        plugins: [plugin],
    })
}

// One has the plugin. The build of the app has its own form of the same version.
const COMPILER_PLUGIN = createRequire(inApp('node_modules/@vxrn/compiler/package.json')).resolve(
    'babel-plugin-react-compiler'
)

// The build of the app runs the React Compiler on each file, and the tests do not. A fault that only compiled code has
// needs it: a component of such a test is in a file `<name>.compiled.tsx`, and the module that corrects the fault is in
// this list.
const COMPILED = [
    /\.compiled\.tsx?$/,
    /\/ui\/form\/use-form-errors\.ts$/,
    /\/ui\/forms\/FormRenderer\.tsx$/,
    /\/forms-builder\/(Canvas\.tsx|PublishErrors\.tsx|rule-parts\.tsx|use-editor-form\.ts)$/,
]

const compiledFiles = {
    name: 'compiled-files',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
        if (id.includes('/node_modules/') || !COMPILED.some(files => files.test(id))) return
        return withBabel(code, id, [COMPILER_PLUGIN, { target: '19' }])
    },
}

/** The tests of one platform. The files of the platform come first, as in its build. */
function project(name: 'web' | 'native', files: TestFiles) {
    return {
        // `ferrobaseOptional` gives a `?optional` import the value that the build gives
        plugins: [
            testImports,
            emptyPackageModules,
            ferrobaseOptional({ app: import.meta.dirname }),
            withoutSourceMaps,
            worklets,
            compiledFiles,
        ],
        resolve: {
            extensions: [
                ...['tsx', 'ts', 'js'].map(extension => `.${name}.${extension}`),
                ...['.tsx', '.ts', '.mjs', '.js', '.jsx', '.json'],
            ],
            alias: { ...CORE_ALIAS, ...(name === 'web' ? WEB_ALIAS : {}) },
            // The peers of a feature, from the paths that `ferrobase types` writes in it
            tsconfigPaths: true,
            // `@ferrobase/client` is a link to a directory that has no `node_modules`
            dedupe: ['react', '@tanstack/db', 'yjs', 'y-protocols'],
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
    'packages/*/server/**/*.test.ts',
    ...CLIENT_CODE.map(folder => `${folder}/**/*.test.ts`),
]

// The server tests start `ferrobase test-server` (`FERROBASE_BIN`), so their limits are those of the Ferrobase
// example app. UI behavior has e2e tests and is not here.
export default defineConfig({
    // `include` starts here. With the directory of a feature as the root it finds no test, and the run passes.
    root: import.meta.dirname,
    test: {
        include,
        passWithNoTests: true,
        // For `--shard`, which only the CI gives
        sequence: { sequencer: ShardSequencer },
        // Here and not in a project, so that the two projects share one build
        globalSetup: inApp('tests/server-build-setup.ts'),
        projects: [
            project('web', { include, exclude: [...configDefaults.exclude, ...NATIVE_TESTS] }),
            project('native', { include: NATIVE_TESTS, exclude: configDefaults.exclude }),
        ],
    },
})
