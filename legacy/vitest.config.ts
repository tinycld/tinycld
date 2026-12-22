import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vitest/config'

// The app shell owns the canonical vitest config. Package-scoped runs point the
// `include` glob (or a positional filter) at one package's tests/, but always
// resolve through these aliases so cross-package `@tinycld/core/*` imports and
// the `~/*` package-source alias work identically everywhere.
const APP_DIR = import.meta.dirname
const CORE_DIR = path.join(APP_DIR, 'core')

// @gluestack-ui publishes .jsx.map files whose `sources` point at a src/ tree
// it does not ship. Vitest transforms those .jsx files itself, so Vite follows
// each map, finds nothing and prints "points to missing source files" for
// every test that imports core/ui/button or core/ui/icon. Since SDK 58 the
// expo packages do the same: each build/*.js.map names its source as a bare
// "Haptics.ts", which resolves next to the map in build/, not to src/ (seen for
// expo-haptics, expo-document-picker and expo-modules-core). Loading the file
// without its sourceMappingURL leaves Vite to map to the file it compiles.
// Only the packages seen doing it are listed: expo-router and others ship
// maps whose sources resolve, and keep them.
const DANGLING_SOURCEMAP_PACKAGES =
    /\/node_modules\/(@gluestack-ui\/[^/]+\/lib|expo-haptics\/build|expo-document-picker\/build|expo-modules-core\/build)\/.+\.jsx?$/
const SOURCEMAP_COMMENT = /^\/\/# sourceMappingURL=.*$/m

function dropDanglingSourcemaps(): Plugin {
    return {
        name: 'drop-dangling-sourcemaps',
        enforce: 'pre',
        async load(id) {
            const file = id.split('?', 1)[0]
            if (!DANGLING_SOURCEMAP_PACKAGES.test(file)) return null
            const code = await readFile(file, 'utf-8')
            return { code: code.replace(SOURCEMAP_COMMENT, ''), map: null }
        },
    }
}

export default defineConfig({
    plugins: [dropDanglingSourcemaps()],
    resolve: {
        // Platform-split modules (`use-rich-editor.web.tsx` / `.native.tsx`, with
        // a `.d.ts` carrying the shared contract) are resolved by Metro at build
        // time from a bare `./use-rich-editor` specifier. Vite has no such rule,
        // so a test importing one fails to resolve the bare path. Prefer the web
        // variant, which is the platform unit tests run as.
        extensions: [
            '.web.tsx',
            '.web.ts',
            '.web.jsx',
            '.web.js',
            '.tsx',
            '.ts',
            '.jsx',
            '.js',
            '.json',
        ],
        alias: [
            // @tinycld/core/* — Vite's exports resolution lacks Metro's
            // directory-index fallback, so remap straight to the core dir.
            { find: /^@tinycld\/core$/, replacement: path.join(CORE_DIR, 'index.ts') },
            { find: /^@tinycld\/core\/(.+)$/, replacement: `${CORE_DIR}/$1` },
            // @tinycld/app-generated/* — build-time contract written to app/lib/generated.
            {
                find: /^@tinycld\/app-generated\/(.+)$/,
                replacement: path.join(APP_DIR, 'lib', 'generated', '$1'),
            },
            // react-native's entry uses Flow syntax (`import typeof`) and CJS
            // internals that Vite/Rollup cannot parse. Redirect to a CJS stub
            // that exposes the minimal surface unit tests touch transitively.
            {
                find: /^react-native$/,
                replacement: path.join(APP_DIR, 'tests', 'react-native-stub.cjs'),
            },
            // app-updater is Metro-resolved (no node_modules entry), so Vite's
            // import-analysis can't resolve the bare specifier — stub it so any
            // module importing it loads in unit tests (any env).
            {
                find: /^app-updater$/,
                replacement: path.join(APP_DIR, 'tests', 'app-updater-stub.cjs'),
            },
            // editor-webview likewise lives in modules/ with no node_modules
            // entry; the stub mirrors its inert web build.
            {
                find: /^editor-webview$/,
                replacement: path.join(APP_DIR, 'tests', 'editor-webview-stub.cjs'),
            },
            // @react-native-async-storage/async-storage requires the RN native
            // bridge; redirect to an in-memory stub so unit tests run without it.
            {
                find: /^@react-native-async-storage\/async-storage$/,
                replacement: path.join(APP_DIR, 'tests', 'async-storage-stub.cjs'),
            },
            // @sentry/react-native transitively requires react-native/Libraries/Promise
            // via CJS require (bypasses Vite aliases). Stub out the whole package.
            {
                find: /^@sentry\/react-native$/,
                replacement: path.join(APP_DIR, 'tests', 'sentry-stub.cjs'),
            },
            // expo-router's CJS entry follows source maps to src/exports.ts which
            // contains JSX that Vite's node environment cannot parse. Use a minimal
            // stub that exposes the API surface used by package unit tests.
            {
                find: /^expo-router$/,
                replacement: path.join(APP_DIR, 'tests', 'expo-router-stub.ts'),
            },
            // expo-router/head re-exports react-helmet-async whose CJS entry
            // contains JSX that Vite cannot parse. Unit tests don't observe
            // document.title side-effects; stub Head to a no-op renderer.
            {
                find: /^expo-router\/head$/,
                replacement: path.join(APP_DIR, 'tests', 'expo-router-head-stub.ts'),
            },
            // lucide-react-native v1.16+ individual icon .mjs files contain
            // Flow-style `typeof` syntax that Vite cannot parse. Stub the whole
            // package so unit tests that transitively import icons don't crash.
            {
                find: /^lucide-react-native$/,
                replacement: path.join(APP_DIR, 'tests', 'lucide-react-native-stub.cjs'),
            },
            // react-native-svg's fabric bindings import react-native via deep
            // subpaths (react-native/Libraries/Utilities/codegenNativeComponent)
            // that carry real Flow source and bypass the bare `react-native`
            // alias above. Pulled in transitively by @gluestack-ui/core's icon
            // creator (core/ui/button, core/ui/icon) — same failure mode as the
            // lucide-react-native stub, so stub the whole package the same way.
            {
                find: /^react-native-svg$/,
                replacement: path.join(APP_DIR, 'tests', 'react-native-svg-stub.cjs'),
            },
            // uniwind's react-native condition resolves to TypeScript source files
            // that import react-native internals (Dimensions, Platform, etc.) which
            // Vite's node environment cannot parse. Stub out the minimal hook surface
            // used by unit-test import chains (useThemeColor → useCSSVariable).
            {
                find: /^uniwind$/,
                replacement: path.join(APP_DIR, 'tests', 'uniwind-stub.cjs'),
            },
            // react-native-reanimated initializes TurboModules at import time which
            // crashes in a Node test environment. Stub the animation primitives used
            // by UI components in the import chain (core/ui/modal → Animated).
            {
                find: /^react-native-reanimated$/,
                replacement: path.join(APP_DIR, 'tests', 'react-native-reanimated-stub.cjs'),
            },
            // The overlay surfaces (core/ui/sheet, and everything built on it)
            // reach react-native-gesture-handler and react-native-safe-area-context,
            // whose entries carry Flow syntax and native setup. Inert stubs.
            {
                find: /^react-native-gesture-handler$/,
                replacement: path.join(APP_DIR, 'tests', 'react-native-gesture-handler-stub.cjs'),
            },
            // react-native-drax (SortableList) imports gesture-handler and
            // reanimated from node_modules, past the aliases above. Inert stub.
            {
                find: /^react-native-drax$/,
                replacement: path.join(APP_DIR, 'tests', 'react-native-drax-stub.cjs'),
            },
            {
                find: /^react-native-safe-area-context$/,
                replacement: path.join(APP_DIR, 'tests', 'react-native-safe-area-context-stub.cjs'),
            },
            // expo-clipboard transitively pulls in expo-modules-core, whose load-time
            // side effects (global __DEV__, native TurboModules) crash in Node. The
            // workspace-root stub provides an in-memory implementation for tests.
            {
                find: /^expo-clipboard$/,
                replacement: path.join(APP_DIR, '..', 'tests', 'expo-clipboard-stub.ts'),
            },
            // expo-image pulls in expo-modules-core the same way (its Platform
            // module reads the global __DEV__ at load). A package unit test that
            // imports a component rendering a Thumbnail / <Image> would crash at
            // collect time; the stub renders a harmless placeholder.
            {
                find: /^expo-image$/,
                replacement: path.join(APP_DIR, '..', 'tests', 'expo-image-stub.tsx'),
            },
            // expo-image-picker imports `expo`, whose entry installs the winter
            // runtime and require()s TypeScript files Node cannot load. Reached
            // through core's file picker (use-pick-files).
            {
                find: /^expo-image-picker$/,
                replacement: path.join(APP_DIR, 'tests', 'expo-image-picker-stub.cjs'),
            },
            // Since SDK 58 most expo-* modules import `expo` the same way
            // (expo-haptics through core/lib/haptics, expo-document-picker,
            // expo-crypto, …). Stub `expo` itself: the stub re-exports its
            // expo-modules-core names without installing the winter runtime.
            {
                find: /^expo$/,
                replacement: path.join(APP_DIR, 'tests', 'expo-stub.ts'),
            },
            // expo-constants reads the app manifest from native modules. The
            // stub carries an app config with no settings.
            {
                find: /^expo-constants$/,
                replacement: path.join(APP_DIR, 'tests', 'expo-constants-stub.ts'),
            },
            // expo-file-system is a native module that cannot load in Node. The
            // stub keeps files in memory and records uploads, so the native
            // upload helpers (upload-file.native.ts and friends) can be tested.
            {
                find: /^expo-file-system$/,
                replacement: path.join(APP_DIR, 'tests', 'expo-file-system-stub.ts'),
            },
            // react-native-marked ships Flow syntax Vite cannot parse; reached through
            // core's MarkdownRenderer.
            {
                find: /^react-native-marked$/,
                replacement: path.join(APP_DIR, 'tests', 'react-native-marked-stub.cjs'),
            },
            // ~/* — package source. Resolved relative to the package's own dir
            // at invocation time via the test root, so we map it dynamically below.
        ],
    },
    test: {
        environment: 'node',
        // Node 25 and later define a `localStorage` global that prints an
        // ExperimentalWarning on each read when no --localstorage-file is
        // given. lib0 and zustand probe the global at import. The unit tests
        // use no web storage, so the workers run without the global, as they
        // did before Node 25.
        execArgv: ['--no-experimental-webstorage'],
        // Core is nested at tinycld/core/ and ships WITH the app shell (it's not a
        // separately-releasable member). Its tests run as part of the app shell's
        // run, so a `tinycld-pkg test` from the app shell catches a core regression
        // (e.g. sentry.ts importing the native-only app-updater). For that reason
        // tinycld-pkg's --all does not run core's own vitest target, and its check
        // gives core only the standalone typecheck (package-scripts targets.ts). Feature
        // configs inherit this config but set `root` to their own dir, so this
        // `core/**` glob resolves relative to `<feature>/` — which has no core/ —
        // and matches nothing there; it only picks up files when the run's root is
        // the app shell. (core/vitest.config.ts still exists for a core-scoped run.)
        include: [
            'tests/**/*.test.{ts,tsx}',
            'scripts/**/__tests__/**/*.test.{ts,tsx}',
            'core/**/*.test.{ts,tsx}',
            // package-scripts is nested like core (never its own tinycld-pkg
            // --all target), so its tests must also ride the app shell's run —
            // they were orphaned from every runner until this glob (P3-6/R2).
            'package-scripts/tests/**/*.test.{ts,tsx}',
        ],
        // Kept from before the app shell had tests of its own (tests/unit/ has
        // them now); a run whose include globs match nothing still passes.
        passWithNoTests: true,
        setupFiles: [path.join(APP_DIR, 'tests', 'unit-setup.ts')],
    },
})
