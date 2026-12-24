import type { Locator, Page } from '@playwright/test'

/**
 * A drag of files or folders from outside the browser. Chromium makes the events of the page itself, as for a drag of the
 * user, so also a leave and the default action of a drop. An event that a script makes has none of that.
 */
export async function dragFiles(page: Page, paths: string[]) {
    const browser = await page.context().newCDPSession(page)
    const data = { items: [], files: paths, dragOperationsMask: 1 }
    let at = { x: 0, y: 0 }
    const send = (type: 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel') =>
        browser.send('Input.dispatchDragEvent', { type, ...at, data })
    let isInPage = false
    return {
        /** Moves the pointer to a place in the element, from its top left corner. */
        async moveTo(target: Locator, { x, y } = { x: 8, y: 8 }) {
            const box = await target.boundingBox()
            if (box === null) throw new Error('The target is not on the page')
            at = { x: box.x + x, y: box.y + y }
            if (!isInPage) await send('dragEnter')
            isInPage = true
            // The first one only enters a new element. The system repeats it while the user holds the drag, also with a
            // pointer that does not move, and only then does the page get `dragover`.
            await send('dragOver')
            await send('dragOver')
        },
        /** The pointer stays. A part that stops the events of the page shows only at the next `dragover`. */
        hold: () => send('dragOver'),
        /** The page gets a `dragleave`. The HTML standard has the same event for Escape, which this protocol cannot send. */
        async leavePage() {
            at = { x: -20, y: -20 }
            await send('dragOver')
        },
        /** Ends the drag, and the page gets no event at all: the protocol of Chromium does not do what Escape does. */
        async endWithNoEvent() {
            await send('dragCancel')
            isInPage = false
        },
        async drop() {
            await send('drop')
            isInPage = false
        },
    }
}
