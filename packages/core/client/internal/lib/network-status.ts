/** Tells `onChange` now and at each change if the device has a network. The result ends it. */
export function watchNetwork(onChange: (isOnline: boolean) => void): () => void {
    const goOnline = () => onChange(true)
    const goOffline = () => onChange(false)
    onChange(navigator.onLine)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
        window.removeEventListener('online', goOnline)
        window.removeEventListener('offline', goOffline)
    }
}
