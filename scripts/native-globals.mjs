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
const TEST_TOOL = /^(vitest|@testing-library\/)/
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

/** The files that import each file when the app runs: an `import type` is not there then. */
function importersOn(platform, graph) {
    const importers = new Map()
    for (const [file, imports] of graph) {
        for (const { isType, targets } of imports) {
            if (isType) continue
            for (const target of importedOn(platform, targets)) {
                if (target === file) continue
                const from = importers.get(target) ?? []
                importers.set(target, from.concat(file))
            }
        }
    }
    return importers
}

/**
 * The files of the app that the native code of `platform` can hold. Each file of `graph` counts, also one that no route
 * reaches yet, but not: a `.web` file, the variant that Metro does not take, the script of a page in a WebView, and a
 * file that only such files import. A route of `app/` is a start, so no importer takes it out. `graph` holds the app
 * only, so a test or a fixture that imports a file says nothing.
 */
function nativeOn(platform, graph, testHelpers) {
    const variants = Map.groupBy(graph.keys(), withoutPlatform)
    const isTaken = file =>
        platformOf(file) !== 'web' &&
        !PAGE_ENTRY.test(file) &&
        !testHelpers.has(file) &&
        variantFor(platform, variants.get(withoutPlatform(file))) === file
    const native = new Set([...graph.keys()].filter(isTaken))
    const importers = importersOn(platform, graph)
    const isLeftOut = file =>
        !file.startsWith('app/') && importers.get(file)?.every(from => !native.has(from))
    // A file that leaves can be the only native importer of another one
    let size
    do {
        size = native.size
        for (const file of native) if (isLeftOut(file)) native.delete(file)
    } while (native.size < size)
    return native
}

/** Tells if an import gives a value. `import type` and `import { type X }` give only types. */
function takesValue(clause) {
    // `import 'vitest'`
    if (!clause) return true
    if (clause.isTypeOnly) return false
    const { name, namedBindings } = clause
    if (name || ts.isNamespaceImport(namedBindings)) return true
    return namedBindings.elements.some(element => !element.isTypeOnly)
}

/** A helper of the tests with another name: a file that takes a value from the tools of a test is not in the app. */
const isTestHelper = (file, content) =>
    ts
        .createSourceFile(file, content, ts.ScriptTarget.Latest)
        .statements.some(
            node =>
                ts.isImportDeclaration(node) &&
                TEST_TOOL.test(node.moduleSpecifier.text) &&
                takesValue(node.importClause)
        )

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
    const sources = glob(`{*,{app,lib,packages}/**/*}.{${KINDS}}`).filter(
        file => !file.endsWith('.d.ts') && isApp(file)
    )
    const names = new Map(
        glob('packages/*/package.json').map(file => [
            JSON.parse(read(file)).name,
            file.split('/')[1],
        ])
    )
    const contents = new Map(sources.map(file => [file, read(file)]))
    const graph = importsOf(contents, names)
    const testHelpers = new Set(sources.filter(file => isTestHelper(file, contents.get(file))))
    return new Set(PLATFORMS.flatMap(platform => [...nativeOn(platform, graph, testHelpers)]))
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

const isPlatform = node => node && ts.isIdentifier(node) && node.text === 'Platform'

function declarationOf(node, checker) {
    let symbol = checker.getSymbolAtLocation(node)
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    return symbol?.valueDeclaration
}

/** `Platform.OS`, or `OS` of `const { OS } = Platform`. */
function isPlatformOS(node, checker) {
    if (ts.isPropertyAccessExpression(node)) {
        return node.name.text === 'OS' && isPlatform(node.expression)
    }
    const declaration = ts.isIdentifier(node) && declarationOf(node, checker)
    if (!declaration || !ts.isBindingElement(declaration)) return false
    const name = declaration.propertyName ?? declaration.name
    return name.getText() === 'OS' && isPlatform(declaration.parent.parent.initializer)
}

const unwrapped = node => (ts.isParenthesizedExpression(node) ? unwrapped(node.expression) : node)

const APP_SYSTEMS = ['web', ...PLATFORMS]

/** The systems on which `OS === text`, or with `isEqual` false `OS !== text`. Undefined for another comparison. */
function comparedSystems(node, isEqual, checker) {
    const sides = [node.left, node.right]
    const text = sides.find(ts.isStringLiteralLike)
    if (!text || !sides.some(side => isPlatformOS(side, checker))) return
    return APP_SYSTEMS.filter(system => (system === text.text) === isEqual)
}

/**
 * The systems on which `condition` can have the value `value`. It knows `Platform.OS`, `!`, `&&`, `||`, and a `const`
 * with one of these. Each other condition can have each value on each system.
 */
function systemsWhen(condition, value, checker, seen = new Set()) {
    const node = unwrapped(condition)
    const next = (part, partValue = value) => systemsWhen(part, partValue, checker, seen)
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
        return next(node.operand, !value)
    }
    if (ts.isBinaryExpression(node)) {
        const { kind } = node.operatorToken
        const isAnd = kind === ts.SyntaxKind.AmpersandAmpersandToken
        if (isAnd || kind === ts.SyntaxKind.BarBarToken) {
            const left = next(node.left)
            const right = next(node.right)
            // A true `&&` and a false `||` give the value of each side
            if (isAnd === value) return left.filter(system => right.includes(system))
            return APP_SYSTEMS.filter(system => left.includes(system) || right.includes(system))
        }
        const isEqual = kind === ts.SyntaxKind.EqualsEqualsEqualsToken
        if (!isEqual && kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return APP_SYSTEMS
        return comparedSystems(node, isEqual === value, checker) ?? APP_SYSTEMS
    }
    const declaration = ts.isIdentifier(node) && declarationOf(node, checker)
    if (!declaration || seen.has(declaration) || !ts.isVariableDeclaration(declaration)) {
        return APP_SYSTEMS
    }
    const isConst = ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const
    if (!isConst || !declaration.initializer) return APP_SYSTEMS
    return systemsWhen(declaration.initializer, value, checker, new Set([...seen, declaration]))
}

/** Tells if the code runs only on the web when `condition` has the value `value`. */
const impliesWeb = (condition, value, checker) =>
    systemsWhen(condition, value, checker).every(system => system === 'web')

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

// The name of a member, or of a part of a destructure, is no reference to a global
const isMemberName = node =>
    (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
    (ts.isBindingElement(node.parent) && ts.isObjectBindingPattern(node.parent.parent))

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

const isReadonly = member =>
    member.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ReadonlyKeyword)

const partsCache = new WeakMap()

/**
 * The names of the interfaces of `lib` that an interface with a constructor extends, through each step, with these
 * interfaces: `Element`, and its mixin `ARIAMixin`.
 */
function partsOfObjects(lib, checker) {
    const cached = partsCache.get(lib)
    if (cached) return cached
    const interfaces = lib.statements.filter(ts.isInterfaceDeclaration)
    const bases = new Map()
    for (const { name, heritageClauses = [] } of interfaces) {
        const own = heritageClauses.flatMap(clause =>
            clause.types.map(type => type.expression.getText(lib))
        )
        bases.set(name.text, (bases.get(name.text) ?? []).concat(own))
    }
    const hasValue = node => checker.getSymbolAtLocation(node.name).flags & ts.SymbolFlags.Value
    const parts = new Set(interfaces.filter(hasValue).map(node => node.name.text))
    // A `Set` gives also the values that the loop adds
    for (const name of parts) for (const base of bases.get(name) ?? []) parts.add(base)
    partsCache.set(lib, parts)
    return parts
}

/**
 * A dictionary of `lib.dom`, such as `RequestInit`: the code makes the object, so each member is what the code gave. Its
 * interface is no part of an object of the browser, and has only plain properties. An object of the browser has a
 * constructor, a method, an accessor or a `readonly` member.
 */
function isDictionary(owner, checker) {
    if (partsOfObjects(owner.getSourceFile(), checker).has(owner.name.text)) return false
    return owner.members.every(member => ts.isPropertySignature(member) && !isReadonly(member))
}

/** The interface of `lib.dom` and the name of `member`, when an object of `type` does not have it on a phone. */
function domMember(type, member, checker) {
    const owner = domDeclaration(member)?.parent
    if (!owner || !ts.isInterfaceDeclaration(owner) || isDictionary(owner, checker)) return
    const name = owner.name.text
    const object = checker.getNonNullableType(type)
    const types = object.isUnion() ? object.types : [object]
    // `EventTarget` has the methods of each target, so the type of the object decides
    const isNative =
        name === 'EventTarget'
            ? types.every(part => NATIVE_INTERFACES.has(part.getSymbol()?.name))
            : NATIVE_INTERFACES.has(name)
    return isNative ? undefined : `${name}.${member.name}`
}

/** A member of a global, or of a part of one, has the fault of the global. */
function isOfGlobal(node, checker) {
    let root = node
    while (ts.isPropertyAccessExpression(root)) root = root.expression
    return root.getText() === 'globalThis' || globalName(root, checker) !== undefined
}

/** A read, a write or a reference: `element.style`, `element.focus()`. */
function accessFault(node, checker) {
    const { expression: receiver, name } = node
    if (isOfGlobal(receiver, checker)) return
    // The first DOM member of a chain is the fault: `element.style`, and not also `style.color`
    if (ts.isPropertyAccessExpression(receiver) && accessFault(receiver, checker)) return
    const type = checker.getTypeAtLocation(receiver)
    const fault = domMember(type, checker.getSymbolAtLocation(name), checker)
    const isCalled = ts.isCallExpression(node.parent) && node.parent.expression === node
    return fault && isCalled ? `${fault}()` : fault
}

/** A destructure: `const { style } = element`. */
function bindingFault(node, checker) {
    if (node.dotDotDotToken || !ts.isObjectBindingPattern(node.parent)) return
    // A destructure of a global has the fault of the global
    const { initializer } = node.parent.parent
    if (initializer && isOfGlobal(initializer, checker)) return
    const type = checker.getNonNullableType(checker.getTypeAtLocation(node.parent))
    const name = (node.propertyName ?? node.name).getText()
    return domMember(type, type.getProperty(name), checker)
}

function memberFault(node, checker) {
    if (ts.isPropertyAccessExpression(node)) return accessFault(node, checker)
    if (ts.isBindingElement(node)) return bindingFault(node, checker)
}

function faultsOf(source, checker) {
    const faults = []
    const visit = node => {
        // `typeof window` reads nothing, and a type is not there at run time
        if (ts.isTypeNode(node) || ts.isTypeOfExpression(node)) return
        if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
        const isName = ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)
        const ofGlobal = isName ? globalFault(node, checker) : undefined
        const fault = ofGlobal ?? memberFault(node, checker)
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
