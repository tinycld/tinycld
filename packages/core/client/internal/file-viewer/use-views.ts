import { useState } from 'react'

/** The views that one document can end before the user sees a text in its place. */
const MAX_LOST = 3

/**
 * The view of the document with this key: a frame on web, and a web view on a device. Each new document has a new view, so
 * nothing that an old one tells or measures counts for the next document.
 */
export function useViews(key: string) {
    // The system ends the process of a web view to get memory back. The view is then empty, and only a new one shows a
    // page. A document can also be the cause itself, and then each new view would end too.
    const [last, setLast] = useState({ key, lost: 0, retries: 0 })
    const { lost, retries } = last.key === key ? last : { lost: 0, retries: 0 }
    const view = `${key} ${lost} ${retries}`
    const [silentView, setSilentView] = useState('')
    return {
        view,
        /** The document with its count of "Try again". */
        run: `${key} ${retries}`,
        isFailed: lost >= MAX_LOST,
        isSilent: silentView === view,
        onLost: () => setLast({ key, lost: lost + 1, retries }),
        onSilent: () => setSilentView(view),
        onRetry: () => setLast({ key, lost, retries: retries + 1 }),
    }
}
