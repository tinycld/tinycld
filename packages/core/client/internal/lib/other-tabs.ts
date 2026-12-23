/**
 * Calls `listener` when another tab of this browser changes a key of `localStorage`. The value is null when the tab
 * removed the key. The tab that made the change gets no call.
 */
export function onOtherTabChange(listener: (key: string, value: string | null) => void): void {
    // Node, where the unit tests run, has no such event
    globalThis.addEventListener?.('storage', event => {
        if (event.key !== null) listener(event.key, event.newValue)
    })
}
