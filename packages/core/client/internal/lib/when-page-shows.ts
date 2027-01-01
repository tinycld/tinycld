/**
 * Runs `show` now, or when the user comes to a hidden page again: a message that shows for some seconds in a hidden tab
 * ends before anyone reads it. A phone has no page, so `show` runs at once.
 */
export function whenPageShows(show: () => void): void {
    const page = globalThis.document
    if (page?.visibilityState !== 'hidden') {
        show()
        return
    }
    const follow = () => {
        if (page.visibilityState === 'hidden') return
        page.removeEventListener('visibilitychange', follow)
        show()
    }
    page.addEventListener('visibilitychange', follow)
}
