/**
 * Calls `listener` when the user leaves the page: another tab, a reload, a close. It can be the last moment of the page,
 * so the listener must end its work in the call. It can come two times. The result ends it.
 */
export function onAppHide(listener: () => void): () => void {
    const follow = () => {
        if (document.visibilityState === 'hidden') listener()
    }
    document.addEventListener('visibilitychange', follow)
    // Safari gives only this one for a page that it leaves by a link
    window.addEventListener('pagehide', listener)
    return () => {
        document.removeEventListener('visibilitychange', follow)
        window.removeEventListener('pagehide', listener)
    }
}
