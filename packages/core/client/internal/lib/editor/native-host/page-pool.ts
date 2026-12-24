import { isPageAddress } from '@tinycld/core/client/internal/lib/is-page-address'

/** The part of a web view that the host of an editor uses. */
export interface PageView {
    postMessage(data: string): void
    /** `isFirst` until the page had the focus in this edit. After that, the user can be typing. */
    requestFocus(isFirst: boolean): void
}

export interface PageSource {
    /** Also the name of the place on the screen where the page shows. */
    key: string
    html: string
    scrollEnabled: boolean
    backgroundColor?: string
    onMessage: (data: string) => void
    /** The page stopped, and all that it had is gone. It starts again by itself. */
    onLost: () => void
    /** The web view got the size of its place on the screen. */
    onLayout?: () => void
}

export interface PooledPage {
    source: PageSource
    /**
     * Another number for each start of a page, and never the same one again. A web view with a new number is a new one,
     * also when a page goes away and comes back with the same key in one render.
     */
    boot: number
}

/**
 * The pages of the native editors. `EditorPages` keeps their web views at the root of the app, so that a page stays when
 * its editor goes from one place on the screen to another. A new page is slow to start.
 */
export function createPagePool() {
    // One object until a change: `useSyncExternalStore` compares it by identity
    let pages: readonly PooledPage[] = []
    let boots = 0
    const views = new Map<string, PageView>()
    const edits = new Set<object>()
    const listeners = new Set<() => void>()

    const find = (key: string) => pages.find(page => page.source.key === key)
    const isCurrent = (key: string, boot: number) => find(key)?.boot === boot

    function tell() {
        for (const listener of [...listeners]) listener()
    }

    function change(next: readonly PooledPage[]) {
        pages = next
        tell()
    }

    return {
        get: () => pages,
        subscribe(listener: () => void) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        add(source: PageSource): () => void {
            change([...pages, { source, boot: ++boots }])
            return () => {
                views.delete(source.key)
                change(pages.filter(page => page.source.key !== source.key))
            }
        },
        /** The user can write in a page. Returns the end of that. */
        startEdit(): () => void {
            const edit = {}
            edits.add(edit)
            tell()
            return () => {
                if (edits.delete(edit)) tell()
            }
        },
        isEditing: () => edits.size > 0,
        /** Another look of the web view. The page stays. */
        restyle(key: string, backgroundColor: string | undefined) {
            const page = find(key)
            if (!page || page.source.backgroundColor === backgroundColor) return
            const next = { ...page, source: { ...page.source, backgroundColor } }
            change(pages.map(other => (other === page ? next : other)))
        },
        /** The web view of one start of the page, or null when it goes away. */
        attach(key: string, boot: number, view: PageView | null) {
            if (!isCurrent(key, boot)) return
            if (view) views.set(key, view)
            else views.delete(key)
        },
        /** False when there is no web view that gets the message. */
        post(key: string, data: string): boolean {
            const view = views.get(key)
            view?.postMessage(data)
            return view !== undefined
        },
        focus(key: string, isFirst: boolean) {
            views.get(key)?.requestFocus(isFirst)
        },
        /** A message counts only when it comes from the page itself, and from its last start. */
        receive(key: string, boot: number, url: string, data: string) {
            if (isCurrent(key, boot) && isPageAddress(url)) find(key)?.source.onMessage(data)
        },
        noteLayout(key: string) {
            find(key)?.source.onLayout?.()
        },
        /** A web view that ends also says that its page stopped, and then the page is in the pool no more. */
        lose(key: string, boot: number) {
            const lost = find(key)
            if (lost?.boot !== boot) return
            views.delete(key)
            const next = { ...lost, boot: ++boots }
            change(pages.map(page => (page === lost ? next : page)))
            lost.source.onLost()
        },
    }
}

export const editorPages = createPagePool()
