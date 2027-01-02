// The one place that calls the moves of One. On web, a move of One waits for the files of its page and then moves the user,
// also one who chose another page in that time. So the files come first here, and only the newest move of the user goes on.
import { type Href, Link, router, routerStore } from 'one'
import { Platform } from 'react-native'

export type MoveAction = 'push' | 'navigate' | 'replace'

interface Move {
    address: string
    isWaiting: boolean
    /** True from the call of One until its move ends: in it, One can load one more file, and its path stays until then. */
    isOpening: boolean
    /** Gives true at the end of the wait when the move went on, and false when another act of the user took its place. */
    end: Promise<boolean> | null
}

/** The last page that the user chose. Null after a Back. */
let newest: Move | null = null

/**
 * A press in this time after the start of a load of the document takes the place of that load. The browser does not tell
 * when a load ends with no new document, so there are two limits. After a download in the same tab, or a load that the
 * user stopped, a press in this time opens its page as a document. And a document that comes later than this can take the
 * place of the page of a press.
 */
const DOCUMENT_LOAD_MS = 10_000
let documentLoadUntil = 0

// Only web opens documents
const isDocumentOnItsWay = () => Platform.OS === 'web' && performance.now() < documentLoadUntil

function openDocument(address: string, action: MoveAction): void {
    if (Platform.OS !== 'web') return
    documentLoadUntil = performance.now() + DOCUMENT_LOAD_MS
    if (action === 'replace') location.replace(address)
    else location.assign(address)
}

/** True while the page that the user chose is on its way. A move of the app itself must then wait. */
export const isPageOnItsWay = (): boolean =>
    newest?.isWaiting === true || newest?.isOpening === true || isDocumentOnItsWay()

/** The address of the page that is on its way. Null when none is. */
export const addressOnItsWay = (): string | null =>
    isPageOnItsWay() ? (newest?.address ?? null) : null

/** The `end` of the move that waits for the files of its page. Null when none does. */
export const pageOnItsWay = (): Promise<boolean> | null => (newest?.isWaiting ? newest.end : null)

export const addressOf = (href: Href): string => Link.resolveHref(href)

// One keeps a page with a query under its path or under its full address
const isIn = (pages: object, address: string): boolean =>
    address in pages || routerStore.normalizeLoaderPath(address) in pages

/**
 * Loads the files of a page. Null when there is nothing to wait for: the files are there, or the app is native. The
 * promise gives false when a file did not come. One gives the same answer for both, but it forgets the load of a page
 * that did not come. It also forgets the oldest of 200 pages, in each of its two lists by itself: a page that is in one of
 * them came.
 *
 * Without the second argument of `preloadRoute`: with it, One itself loads the document when a file is gone, also for a
 * page that the user does not want now.
 */
export function loadPage(address: string): Promise<boolean> | null {
    // One resolves an address that is not a full path, and has no file for it
    if (Platform.OS !== 'web' || !address.startsWith('/')) return null
    const isLoaded = () => isIn(routerStore.preloadedLoaderData, address)
    if (isLoaded()) return null
    const loading = routerStore.preloadRoute(address)
    return loading?.then(() => isLoaded() || isIn(routerStore.preloadingLoader, address)) ?? null
}

interface PageState {
    index?: number
    routes: { name: string; state?: PageState }[]
}
type PageNode = NonNullable<(typeof routerStore)['routeNode']>

/** The page of a state of One, in its tree of pages. The names of a state are those of the tree, one for each layout. */
function nodeOf(state: PageState | undefined, parent: PageNode | null): PageNode | undefined {
    const route = state?.routes[state.index ?? state.routes.length - 1]
    if (!route) return
    // One gives a layout the second name when a page in it has the same name
    const node = parent?.children.find(
        ({ route: name, contextKey }) =>
            name === route.name || `__one_layout:${contextKey}` === route.name
    )
    return node && route.state ? nodeOf(route.state, node) : node
}

/**
 * One itself matches the address. Its move then looks for the name of the page at each depth of the tree, and this only at
 * the depth of the page: a layout that comes before and has a page with the same name can give the move another page.
 */
function nodeAt(address: string): PageNode | undefined {
    const { linking } = routerStore.snapshot()
    return nodeOf(linking?.getStateFromPath?.(address, linking.config), routerStore.routeNode)
}

const isPromise = (thrown: unknown): thrown is PromiseLike<unknown> =>
    thrown instanceof Object && 'then' in thrown && typeof thrown.then === 'function'

/**
 * On native, loads the module of a page before a replace: One opens a page that did not load yet as the only page, and a
 * Back then closes the app. Null when there is nothing to wait for. The promise gives true also when the module did not
 * come: the user must not stay on the landing page. One then opens an empty page and writes the error to the console.
 *
 * Not in `loadPage`: a system Back does not end an `openPage` that waits.
 */
export function loadModule(address: string): Promise<boolean> | null {
    if (Platform.OS === 'web' || !address.startsWith('/')) return null
    const done = () => true
    try {
        nodeAt(address)?.loadRoute()
    } catch (thrown) {
        // The move of One throws any other error again
        if (isPromise(thrown)) return Promise.resolve(thrown).then(done, done)
    }
    return null
}

const withoutHash = (address: string) => address.split('#', 1)[0]
const addressOfOne = () => routerStore.routeInfo?.unstable_globalHref ?? ''
const addressOfBrowser = () => (Platform.OS === 'web' ? location.pathname + location.search : '')

/**
 * True when the page of `address` is open. One has a new address before the browser has it: after a push of ours the page
 * comes, and after a Back it goes.
 */
function isOpen(address: string): boolean {
    if (Platform.OS !== 'web' || address !== addressOfOne()) return false
    return address === addressOfBrowser() + location.hash || newest?.address === address
}

/**
 * The promise ends when One has the path, and at once when there is no move to make or the page opens as a new document.
 * A caller that shows nothing until then uses it.
 */
export function movePage(href: Href, action: MoveAction): Promise<void> {
    const address = addressOf(href)
    const move: Move = { address, isWaiting: false, isOpening: false, end: null }
    const isHere = isOpen(address)
    newest = move
    const go = (hasFiles: boolean): Promise<void> => {
        move.isWaiting = false
        // The server can have a new version, without the files of this one. A new document gets the files of that version.
        // And a document that already loads would take the place of the page.
        if (!hasFiles || isDocumentOnItsWay()) {
            openDocument(address, action)
            return Promise.resolve()
        }
        move.isOpening = true
        return Promise.resolve(router[action](href)).then(
            () => {
                move.isOpening = false
            },
            (error: unknown) => {
                move.isOpening = false
                throw error
            }
        )
    }

    // The older move is over, and the user is where they want to be
    if (isHere && !isDocumentOnItsWay()) return Promise.resolve()
    const loading = isDocumentOnItsWay() ? null : loadPage(address)
    move.isWaiting = loading !== null
    if (loading === null) return go(true)
    let moved = Promise.resolve()
    const end = loading.then(hasFiles => {
        if (newest !== move) return false
        moved = go(hasFiles)
        return true
    })
    move.end = end
    return end.then(() => moved)
}

// The guards of unsaved work that are on. One answers true when it holds the Back to ask the user
const backGuards = new Set<() => boolean>()

export function guardBack(holds: () => boolean): () => void {
    backGuards.add(holds)
    return () => {
        backGuards.delete(holds)
    }
}

/** The Back of One. The browser tells it only later, so it ends the older move here. */
export function goBack(): void {
    newest = null
    if (Platform.OS !== 'web') router.back()
    // Asked before the history moves: a browser with no Navigation API cannot take a step back
    else if (![...backGuards].some(holds => holds()))
        // Only the history of the browser holds the pages inside a part of the app that the user left: the navigator of
        // that part is gone, so its own Back opens the first page of the part
        globalThis.history.back()
}

// Native has none of these events. In the capture phase, because a guard of unsaved work can stop the event.
if (Platform.OS === 'web') {
    globalThis.addEventListener?.(
        'popstate',
        () => {
            // A Back of One ends here with one address for both, and the user can have pressed a link since then
            if (addressOfBrowser() !== withoutHash(addressOfOne())) newest = null
        },
        { capture: true }
    )
    globalThis.addEventListener?.('beforeunload', event => {
        // Later, because a guard can ask the user. This code goes on when the user stays.
        setTimeout(() => {
            documentLoadUntil = event.defaultPrevented ? 0 : performance.now() + DOCUMENT_LOAD_MS
        })
    })
    // A Back can show this document again, as it was when the user left it
    globalThis.addEventListener?.('pageshow', () => {
        documentLoadUntil = 0
    })
}
