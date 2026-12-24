import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// The files that move the user with One, and how. The gate and the setup page send the user on when no page can open, so
// there is no page that the user chose. The landing page has the move of the app itself, which must never end one of the
// user.
const EXCEPTIONS = {
    'app/a/setup/index.tsx': ['Redirect'],
    'packages/core/client/internal/components/workspace/AuthGate.tsx': ['Redirect'],
    'packages/core/client/internal/lib/page-moves.ts': ['Link', 'router.back', 'router[]'],
    'packages/core/client/lib/landing-redirect.ts': ['router.replace'],
}
// `useNavigation` is not here: its `dispatch` makes again the move that a guard held
const MOVERS = new Set(['Link', 'Redirect', 'useLinkTo', 'useRouter'])
const OBJECTS = new Set(['router', 'routerStore'])
const MOVES = /^(?:push|navigate|replace|back|goBack|linkTo|dismiss\w*)$/

const isOfOne = node =>
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier?.text === 'one'

/** The names of an import or an export of One that can move the user, or that hide such a name. */
function namesOf(node) {
    if (ts.isExportDeclaration(node)) {
        const hasOnlyTypes =
            node.isTypeOnly || node.exportClause?.elements?.every(({ isTypeOnly }) => isTypeOnly)
        return hasOnlyTypes ? [] : ['export from one']
    }
    const { importClause } = node
    if (!importClause?.namedBindings || importClause.isTypeOnly) return []
    if (ts.isNamespaceImport(importClause.namedBindings)) return ['* as']
    return importClause.namedBindings.elements
        .filter(({ isTypeOnly }) => !isTypeOnly)
        .flatMap(({ propertyName, name }) => {
            if (propertyName && OBJECTS.has(propertyName.text)) return [`${propertyName.text} as`]
            const { text } = propertyName ?? name
            return MOVERS.has(text) ? [text] : []
        })
}

/** What a use of `router` does: a move, or a copy, which can hide a move. */
function moveOf(node) {
    const { parent, text } = node
    if (ts.isImportSpecifier(parent) || ts.isTypeQueryNode(parent)) return
    // The `router` of `other.router` and of `{ router: other }` is not the one of One
    if (parent.name === node && !ts.isShorthandPropertyAssignment(parent)) return
    if (ts.isElementAccessExpression(parent)) return `${text}[]`
    if (!ts.isPropertyAccessExpression(parent)) return `copy of ${text}`
    return MOVES.test(parent.name.text) ? `${text}.${parent.name.text}` : undefined
}

/** The parts of a source that move the user with One. */
function directMoves(source, file = 'a.tsx') {
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    const ofOne = tree.statements.filter(isOfOne)
    const found = new Set(ofOne.flatMap(namesOf))
    const imported = new Set(
        ofOne
            .flatMap(({ importClause }) => importClause?.namedBindings?.elements ?? [])
            .map(({ name }) => name.text)
            .filter(name => OBJECTS.has(name))
    )
    const visit = node => {
        const move = ts.isIdentifier(node) && imported.has(node.text) ? moveOf(node) : undefined
        if (move) found.add(move)
        ts.forEachChild(node, visit)
    }
    visit(tree)
    return [...found].sort()
}

const ROUTER = "import { router } from 'one'\n"

test('the search finds each way to move the user', () => {
    for (const [source, move] of [
        [`${ROUTER}router.push('/a')`, 'router.push'],
        [`${ROUTER}router\n    .navigate('/a')`, 'router.navigate'],
        [`${ROUTER}router['push']('/a')`, 'router[]'],
        [`${ROUTER}useLateLink({ replace: router.replace })`, 'router.replace'],
        [`${ROUTER}const { push } = router`, 'copy of router'],
        [`${ROUTER}const r = router`, 'copy of router'],
        [`${ROUTER}open({ router })`, 'copy of router'],
        ["import { routerStore } from 'one'\nrouterStore.linkTo('/a')", 'routerStore.linkTo'],
        ["import { router as r } from 'one'", 'router as'],
        ["import * as one from 'one'", '* as'],
        ["export { router } from 'one'", 'export from one'],
        ["export { type Href, router } from 'one'", 'export from one'],
        ["export * from 'one'", 'export from one'],
        ["import { useRouter } from 'one'", 'useRouter'],
        ["import { type Href, Link } from 'one'", 'Link'],
        ["import { Link as OneLink } from 'one'", 'Link'],
        ["import {\n    Redirect,\n    router,\n} from 'one'", 'Redirect'],
    ]) {
        assert.deepEqual(directMoves(source), [move], source)
    }
    for (const source of [
        "import { type Href, router } from 'one'",
        "import { type Link } from 'one'",
        "import type { Link } from 'one'",
        "export type { Href } from 'one'",
        "export { type Href } from 'one'",
        "import { Linking } from 'react-native'",
        "import { Link } from 'lucide-react-native'",
        `${ROUTER}// Not router.push('/a')\nrouter.canGoBack()`,
        `${ROUTER}router.setParams({ tab })`,
        `${ROUTER}type Router = typeof router`,
        'router.push(row)',
    ]) {
        assert.deepEqual(directMoves(source), [], source)
    }
})

test('only `openPage` moves the user', () => {
    const files = globSync(['{app,packages,tests/fixtures/packages}/**/*.{ts,tsx}'], {
        cwd: APP_DIR,
        exclude: path => /(?:^|\/)(?:node_modules|legacy|server)$/.test(path),
    }).filter(file => !/\.(?:test|spec)\.tsx?$/.test(file))
    const direct = files
        .map(file => [file, directMoves(readFileSync(resolve(APP_DIR, file), 'utf8'), file)])
        .filter(([, moves]) => moves.length > 0)
    assert.deepEqual(
        Object.fromEntries(direct),
        EXCEPTIONS,
        'use `openPage`, `PressableLink` or `useNavigateBack` of core, or `useLandingRedirect` for a landing page: with a move of One, a press can be lost'
    )
})
