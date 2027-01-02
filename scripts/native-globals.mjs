// Finds the browser globals and the browser-only calls in the code that the iOS and Android app runs.
//   node scripts/native-globals.mjs [package...]
// With no package, each file of the app. The rules are in "Browser code" of CONVERSION.md.
//
// React Native has a `window`, a `document` on some phones, and classes with the names `Element` and `HTMLElement`, but
// they are not the DOM. So a `typeof` or `instanceof` check does not protect a call. Only two forms do: a file that the
// native bundle does not hold, and a branch of `Platform.OS === 'web'`.
import './node-version.mjs'
import { globSync, readFileSync } from 'node:fs'
import { join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { importsOf, sideOf } from './core-layout.mjs'

// The values of `lib.dom` that the app has on a phone, with the one that gives each
const NATIVE_GLOBALS = new Set([
    // Hermes: strings of `libhermesvm.so` of the version that React Native names in `sdks/.hermesversion`
    ...['TextEncoder', 'TextDecoder', 'atob', 'btoa'],
    // React Native: `Libraries/Core/setUpGlobals.js`, `setUpTimers.js`, `setUpXHR.js`, `setUpAlert.js` and
    // `Libraries/polyfills/console.js`
    ...['globalThis', 'console', 'alert', 'fetch', 'Headers', 'Request', 'Response', 'FormData'],
    ...['XMLHttpRequest', 'WebSocket', 'Blob', 'File', 'FileReader', 'URL', 'URLSearchParams'],
    ...['AbortController', 'AbortSignal', 'setTimeout', 'clearTimeout', 'setInterval'],
    ...['clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback'],
    ...['cancelIdleCallback', 'queueMicrotask'],
    // React Native: `src/private/setup/setUpDOM.js` and `setUpPerformance.js`. It also gives `Element`, `HTMLElement`,
    // `Node` and `Document` there. They are not here: a view of the app passes `instanceof` and has no DOM function
    ...['Event', 'EventTarget', 'CustomEvent', 'DOMRect', 'DOMRectReadOnly', 'performance'],
    // One, which each app of Ferrobase starts first: `one/src/polyfills-mobile.ts`
    ...['structuredClone', 'ReadableStream', 'WritableStream', 'TransformStream'],
])
// These globals are there, but only with these members
const MEMBERS = new Map([
    // `setUpNavigator.js`
    ['navigator', new Set(['product'])],
    // `one/src/platform/crypto`
    ['crypto', new Set(['getRandomValues', 'randomUUID'])],
])
// The interfaces of `lib.dom` whose methods work on a phone
const NATIVE_INTERFACES = new Set([
    ...NATIVE_GLOBALS,
    // The parts of these, and the instances that a global gives
    ...['Body', 'XMLHttpRequestEventTarget', 'Performance', 'Console'],
    ...[
        'ReadableStreamDefaultReader',
        'ReadableStreamGenericReader',
        'WritableStreamDefaultWriter',
    ],
])

const KINDS = 'ts,tsx,js,jsx'
const PLATFORMS = ['ios', 'android']
// The script of a page in a WebView: `scripts/build-editor-page.mjs` bundles it apart from the app
const PAGE_ENTRY = /(^|\/)client\/(internal\/)?editor-page\/entry\.ts$/
const PLATFORM_END = /\.(web|native|android|ios)(\.[cm]?[jt]sx?)$/
const LIB_DOM = /\/typescript\/lib\/lib\.dom(\.[a-z]+)*\.d\.ts$/

const platformOf = file => PLATFORM_END.exec(file)?.[1]
const withoutPlatform = file => file.replace(PLATFORM_END, '$2').replace(/\.[cm]?[jt]sx?$/, '')

/** The one file of the variants of a module that Metro takes for `platform`. */
function variantFor(platform, variants) {
    if (variants.length === 1) return variants[0]
    const wanted = [platform, 'native', undefined]
    for (const end of wanted) {
        const found = variants.find(file => platformOf(file) === end)
        if (found) return found
    }
}

function importedOn(platform, targets) {
    const modules = Map.groupBy(targets, withoutPlatform)
    return [...modules.values()].map(variants => variantFor(platform, variants))
}

/**
 * The files that the bundle of `platform` holds. It starts from each file of the app that no file imports (a route, or a
 * module that a manifest names), and follows the imports as Metro does. So a file that only `.web` files or tests import
 * is not there.
 */
function reachedOn(platform, graph, isApp) {
    const imported = new Set()
    for (const imports of graph.values()) {
        for (const { targets } of imports) for (const target of targets) imported.add(target)
    }
    const variants = Map.groupBy(graph.keys(), withoutPlatform)
    const isTaken = file => variantFor(platform, variants.get(withoutPlatform(file))) === file
    const isRoot = file =>
        isApp(file) &&
        !imported.has(file) &&
        !PAGE_ENTRY.test(file) &&
        platformOf(file) !== 'web' &&
        isTaken(file)
    const reached = new Set([...graph.keys()].filter(isRoot))
    // A `Set` also gives the values that are added while it is read
    for (const file of reached) {
        for (const { isType, targets } of graph.get(file)) {
            if (isType) continue
            for (const target of importedOn(platform, targets)) {
                if (graph.has(target)) reached.add(target)
            }
        }
    }
    return reached
}

export function nativeFiles(appDir) {
    const glob = pattern =>
        globSync(pattern, { cwd: appDir, exclude: ['**/node_modules/**'] }).map(file =>
            file.split(sep).join(posix.sep)
        )
    const read = file => readFileSync(join(appDir, file), 'utf8')
    // `sideOf` gives `node` for a generated file, but the entries of the slots are there
    const isApp = file =>
        ['client', 'shared'].includes(sideOf(file)) ||
        /^(packages\/[^/]+\/)?ferrobase-slots\.ts$/.test(file)
    // Also the tests: a file that only tests import is not a file that no file imports
    const sources = glob(`{*,{app,lib,packages,tests}/**/*}.{${KINDS}}`).filter(
        file => !file.endsWith('.d.ts')
    )
    const names = new Map(
        glob('packages/*/package.json').map(file => [
            JSON.parse(read(file)).name,
            file.split('/')[1],
        ])
    )
    const graph = importsOf(new Map(sources.map(file => [file, read(file)])), names)
    return new Set(PLATFORMS.flatMap(platform => [...reachedOn(platform, graph, isApp)]))
}

function programOf(appDir, files) {
    const config = ts.readConfigFile(join(appDir, 'tsconfig.json'), ts.sys.readFile)
    if (config.error)
        throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, ' '))
    const { options } = ts.parseJsonConfigFileContent(
        { ...config.config, include: [], files: [] },
        ts.sys,
        appDir
    )
    const declarations = globSync('*.d.ts', { cwd: appDir })
    return ts.createProgram(
        [...files, ...declarations].map(file => resolve(appDir, file)),
        { ...options, moduleSuffixes: ['.ios', '.native', ''], skipLibCheck: true, noEmit: true }
    )
}

const domDeclaration = symbol =>
    symbol?.declarations?.find(node => LIB_DOM.test(node.getSourceFile().fileName))

function isPlatformOS(node) {
    return (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'OS' &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'Platform'
    )
}

const unwrapped = node => (ts.isParenthesizedExpression(node) ? unwrapped(node.expression) : node)

/**
 * Tells if the code runs only on the web when `condition` has the value `value`. It knows `Platform.OS`, `!`, `&&`,
 * `||`, and a `const` with one of these.
 */
function impliesWeb(condition, value, checker, seen = new Set()) {
    const node = unwrapped(condition)
    const next = (part, partValue = value) => impliesWeb(part, partValue, checker, seen)
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
        return next(node.operand, !value)
    }
    if (ts.isBinaryExpression(node)) {
        const { kind } = node.operatorToken
        const { left, right } = node
        const isAnd = kind === ts.SyntaxKind.AmpersandAmpersandToken
        if (isAnd || kind === ts.SyntaxKind.BarBarToken) {
            // A true `&&` and a false `||` give the value of each side
            return isAnd === value ? next(left) || next(right) : next(left) && next(right)
        }
        const isEqual = kind === ts.SyntaxKind.EqualsEqualsEqualsToken
        if (!isEqual && kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return false
        const isOfWeb = [left, right].some(isPlatformOS)
        const isWebText = [left, right].some(
            side => ts.isStringLiteralLike(side) && side.text === 'web'
        )
        return isOfWeb && isWebText && isEqual === value
    }
    if (!ts.isIdentifier(node)) return false
    let symbol = checker.getSymbolAtLocation(node)
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    const declaration = symbol?.valueDeclaration
    if (!declaration || seen.has(declaration) || !ts.isVariableDeclaration(declaration))
        return false
    const isConst = ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const
    if (!isConst || !declaration.initializer) return false
    seen.add(declaration)
    return next(declaration.initializer)
}

function leaves(statement) {
    if (!statement) return false
    if (ts.isBlock(statement)) return leaves(statement.statements.at(-1))
    return (
        ts.isReturnStatement(statement) ||
        ts.isThrowStatement(statement) ||
        ts.isContinueStatement(statement) ||
        ts.isBreakStatement(statement)
    )
}

function isAfterNativeExit(node, parent, checker) {
    const { statements } = parent
    if (!statements) return false
    return statements
        .slice(0, statements.indexOf(node))
        .some(
            before =>
                ts.isIfStatement(before) &&
                leaves(before.thenStatement) &&
                impliesWeb(before.expression, false, checker)
        )
}

function isWebChild(node, parent, checker) {
    const when = (condition, value) => impliesWeb(condition, value, checker)
    if (ts.isIfStatement(parent)) {
        if (node === parent.thenStatement) return when(parent.expression, true)
        return node === parent.elseStatement && when(parent.expression, false)
    }
    if (ts.isConditionalExpression(parent)) {
        if (node === parent.whenTrue) return when(parent.condition, true)
        return node === parent.whenFalse && when(parent.condition, false)
    }
    if (ts.isBinaryExpression(parent) && node === parent.right) {
        const { kind } = parent.operatorToken
        if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return when(parent.left, true)
        return kind === ts.SyntaxKind.BarBarToken && when(parent.left, false)
    }
    // `Platform.select({ web: … })`
    if (ts.isPropertyAssignment(parent) && parent.name.getText() === 'web') {
        const call = parent.parent.parent
        return ts.isCallExpression(call) && call.expression.getText() === 'Platform.select'
    }
    return isAfterNativeExit(node, parent, checker)
}

function isOnlyWeb(node, checker) {
    for (let child = node; child.parent; child = child.parent) {
        if (isWebChild(child, child.parent, checker)) return true
    }
    return false
}

/** The name of a global, when `node` is a reference to it. */
function globalName(node, checker) {
    if (!ts.isIdentifier(node)) return
    const { parent } = node
    const symbol = ts.isShorthandPropertyAssignment(parent)
        ? checker.getShorthandAssignmentValueSymbol(parent)
        : checker.getSymbolAtLocation(node)
    const declaration = domDeclaration(symbol)
    const isValue = declaration && symbol.flags & ts.SymbolFlags.Value
    return isValue ? node.text : undefined
}

const isMemberName = node => ts.isPropertyAccessExpression(node.parent) && node.parent.name === node

// `setUpGlobals.js`: each is the global object, so `window.document` is `document`
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self'])

/** The global that an expression names: `document`, or `globalThis.document`. */
function namedGlobal(node, checker) {
    if (ts.isIdentifier(node)) {
        return isMemberName(node) ? undefined : globalName(node, checker)
    }
    if (!ts.isPropertyAccessExpression(node)) return
    // `globalThis` has no declaration, so `globalName` does not know it
    const isGlobalThis = node.expression.getText() === 'globalThis'
    const object = isGlobalThis ? 'globalThis' : namedGlobal(node.expression, checker)
    return GLOBAL_OBJECTS.has(object) ? globalName(node.name, checker) : undefined
}

const isObjectOfMember = node =>
    ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node

/** The text of the fault of a global, with its member if it is the object of one. */
function globalFault(node, checker) {
    const name = namedGlobal(node, checker)
    if (name === undefined) return
    // The member has its own fault, and a member that no browser has is none
    if (GLOBAL_OBJECTS.has(name)) {
        // A value that goes to other code as the window of a browser
        const isPassedOn = name !== 'globalThis' && !isObjectOfMember(node)
        return isPassedOn ? name : undefined
    }
    const text = node.getText()
    const members = MEMBERS.get(name)
    if (!members) return NATIVE_GLOBALS.has(name) ? undefined : text
    if (!isObjectOfMember(node)) return text
    const member = node.parent.name.text
    return members.has(member) ? undefined : `${text}.${member}`
}

/** The text of the fault of a method of a DOM object, such as `element.addEventListener()`. */
function callFault(node, checker) {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return
    const { expression: receiver, name } = node.expression
    // A call on a global, or on a part of one, has the fault of the global
    let root = receiver
    while (ts.isPropertyAccessExpression(root)) root = root.expression
    if (root.getText() === 'globalThis' || globalName(root, checker) !== undefined) return
    const declaration = domDeclaration(checker.getSymbolAtLocation(name))
    const owner = declaration?.parent.name?.text
    if (owner === undefined) return
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver))
    const types = type.isUnion() ? type.types : [type]
    // `EventTarget` has the methods of each target, so the type of the object decides
    const isNative =
        owner === 'EventTarget'
            ? types.every(part => NATIVE_INTERFACES.has(part.getSymbol()?.name))
            : NATIVE_INTERFACES.has(owner)
    return isNative ? undefined : `${owner}.${name.text}()`
}

function faultsOf(source, checker) {
    const faults = []
    const visit = node => {
        // `typeof window` reads nothing, and a type is not there at run time
        if (ts.isTypeNode(node) || ts.isTypeOfExpression(node)) return
        if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
        const isName = ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)
        const fault = isName ? globalFault(node, checker) : callFault(node, checker)
        if (fault && !isOnlyWeb(node, checker)) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
            faults.push({ line: line + 1, fault })
        }
        ts.forEachChild(node, visit)
    }
    visit(source)
    return faults
}

/** `file:line: fault` for each fault of the native code of `packages`, or of the whole app. */
export function nativeProblems(appDir, packages = []) {
    const reached = [...nativeFiles(appDir)]
    const isAsked = file =>
        packages.length === 0 || packages.some(name => file.startsWith(`packages/${name}/`))
    const asked = reached.filter(isAsked).sort()
    if (asked.length === 0) throw new Error(`no native file in ${packages.join(', ') || appDir}`)
    const program = programOf(appDir, reached)
    const checker = program.getTypeChecker()
    const problems = asked.flatMap(file => {
        const source = program.getSourceFile(resolve(appDir, file))
        if (!source) throw new Error(`TypeScript did not read ${relative(appDir, file)}`)
        return faultsOf(source, checker).map(({ line, fault }) => `${file}:${line}: ${fault}`)
    })
    return [...new Set(problems)]
}

if (import.meta.main) {
    const appDir = resolve(fileURLToPath(import.meta.url), '../..')
    const problems = nativeProblems(appDir, process.argv.slice(2))
    if (problems.length > 0) {
        const rule =
            'The iOS and Android app runs these lines, and it has no DOM. Move the code to a `.web` file with a `.native` file beside it, or put it in a `Platform.OS === \'web\'` branch. See "Browser code" in CONVERSION.md.'
        console.log([...problems, rule].join('\n'))
        process.exitCode = 1
    }
}
