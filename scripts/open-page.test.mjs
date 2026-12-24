import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// The two files that call the moves of One: the function itself, and the move that the app makes from a landing page
const MODULES = [
    'packages/core/client/internal/lib/page-moves.ts',
    'packages/core/client/lib/landing-redirect.ts',
]
// `useNavigation` is not here: its `dispatch` makes again the move that a guard held
const MOVES = [
    /\b(?:router|routerStore|useRouter\(\))\s*\??\.\s*(?:push|navigate|replace|back|goBack|linkTo|dismiss\w*)\b/,
    /\{[^{}]*\b(?:push|navigate|replace|back|dismiss\w*)\b[^{}]*\}\s*=\s*(?:router|routerStore|useRouter\(\))(?![\w.])/,
]
const NAMES = /\b(?:Link|useLinkTo|useRouter)\b/

/** The parts of a source that move the user with One. */
function directMoves(source) {
    const imported = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'one'/g)]
        .map(([, names]) => NAMES.exec(names)?.[0])
        .filter(name => name !== undefined)
    const calls = MOVES.map(move => move.exec(source)?.[0]).filter(call => call !== undefined)
    return [...imported, ...calls]
}

test('the search finds each way to move the user', () => {
    for (const source of [
        "router.push('/a')",
        "router\n    .navigate('/a')",
        'useLateLink({ replace: router.replace })',
        "useRouter().push('/a')",
        "routerStore.linkTo('/a')",
        'const { push } = router',
        'const { canGoBack, replace } = useRouter()',
        "import { type Href, Link } from 'one'",
        "import {\n    Link,\n    router,\n} from 'one'",
    ]) {
        assert.notDeepEqual(directMoves(source), [], source)
    }
    for (const source of [
        "import { type Href, router } from 'one'",
        "import { Linking } from 'react-native'",
        "import { Link } from 'lucide-react-native'",
        'router.canGoBack()',
        'router.setParams({ tab })',
        'items.push(router)',
    ]) {
        assert.deepEqual(directMoves(source), [], source)
    }
})

test('only `openPage` moves the user', () => {
    const files = globSync(['{app,packages,tests/fixtures/packages}/**/*.{ts,tsx}'], {
        cwd: APP_DIR,
        exclude: path => /(?:^|\/)(?:node_modules|legacy|server)$/.test(path),
    }).filter(file => !/\.(?:test|spec)\.tsx?$/.test(file))
    for (const file of MODULES) assert.ok(files.includes(file), file)
    const direct = files
        .filter(file => !MODULES.includes(file))
        .flatMap(file =>
            directMoves(readFileSync(resolve(APP_DIR, file), 'utf8')).map(
                move => `${file}: ${move}`
            )
        )
    assert.deepEqual(
        direct,
        [],
        'use `openPage`, `PressableLink` or `useNavigateBack` of core: with a move of One, a press can be lost'
    )
})
