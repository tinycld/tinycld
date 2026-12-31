/**
 * Says when the browser takes the page away, and when it gives it back. A tab that is only hidden is not away: the user
 * still has the document open. The result ends it.
 */
export function followPageAway(listener: (isAway: boolean) => void): () => void {
    const away = () => listener(true)
    const back = () => listener(false)
    // A page of the back cache comes back with `pageshow`
    window.addEventListener('pagehide', away)
    window.addEventListener('pageshow', back)
    return () => {
        window.removeEventListener('pagehide', away)
        window.removeEventListener('pageshow', back)
    }
}
