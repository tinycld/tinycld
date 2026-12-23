import { fileIdOf } from '@tinycld/core/shared/lib/editor/rich/authed-image'
import type { NodeViewRenderer } from '@tiptap/core'

/** A picture that is broken or has no address asks for a new one, but not again and again. */
const RETRY_AFTER_MS = 60_000

/**
 * The images of the page. The text has only the id of a stored file. The page asks the host for the signed address, so
 * no credential of the user comes into the page. `AuthedImageView.tsx` does the same on the web.
 */
export function createPageImages(ask: (id: string, isRetry: boolean) => void) {
    const addresses = new Map<string, string | null>()
    const askedAt = new Map<string, number>()
    const views = new Set<() => void>()

    function want(id: string, isRetry: boolean) {
        if (addresses.get(id) && !isRetry) return
        const last = askedAt.get(id)
        if (last !== undefined && Date.now() - last < RETRY_AFTER_MS) return
        askedAt.set(id, Date.now())
        ask(id, isRetry)
    }

    const nodeView: NodeViewRenderer = ({ node }) => {
        const text = (name: string) => String(node.attrs[name] ?? '')
        const dom = document.createElement('span')
        dom.style.display = 'inline-block'
        const id = fileIdOf(text('src'))

        function draw() {
            const address = id === null ? text('src') : addresses.get(id)
            if (!address) {
                // Also with no text of its own, so that the reader knows that a picture is there
                dom.textContent = text('alt').trim() || 'Picture'
                return
            }
            const picture = document.createElement('img')
            picture.alt = text('alt')
            if (text('title')) picture.title = text('title')
            picture.draggable = false
            if (id !== null) picture.addEventListener('error', () => want(id, true))
            picture.src = address
            dom.replaceChildren(picture)
        }

        draw()
        views.add(draw)
        if (id !== null) want(id, false)
        return {
            dom,
            // What `draw` changes is not an edit of the user
            ignoreMutation: () => true,
            destroy: () => {
                views.delete(draw)
            },
        }
    }

    return {
        nodeView,
        setAddress(id: string, address: string | null) {
            if (addresses.get(id) === address) return
            addresses.set(id, address)
            for (const draw of views) draw()
        },
    }
}
