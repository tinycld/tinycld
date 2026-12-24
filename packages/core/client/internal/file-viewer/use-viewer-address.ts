import { useRef, useState } from 'react'

interface FileAddress {
    /** Null while there is none that works. */
    url: string | null
    /** The request for the address failed. */
    isError: boolean
    /** The request for the address, or for a new one, waits for the network. It goes on by itself. */
    isPaused?: boolean
    /** Asks for a new address and gives it, or null. Not there for an address that has no end. */
    renew?: () => Promise<string | null>
}

/**
 * The address that a viewer shows. It stays until it fails, also when `url` changes: a new address starts a video again,
 * and loads a PDF again. The first failure asks for a new address, one time. After the next one, the state is `failed`
 * until the user calls `retry`.
 */
export function useViewerAddress({ url, isError, isPaused = false, renew }: FileAddress) {
    const [kept, setKept] = useState(url)
    // All of them: the caller can still give an address that failed before the present one
    const [failed, setFailed] = useState<readonly (string | null)[]>([])
    const [isRenewing, setIsRenewing] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const hasRenewed = useRef(false)

    const isKeptUsable = kept !== null && !failed.includes(kept)
    if (!isKeptUsable && url !== null && !failed.includes(url)) setKept(url)

    const askForNew = async () => {
        if (renew === undefined || hasRenewed.current) return
        hasRenewed.current = true
        setIsRenewing(true)
        const next = await renew()
        // Together, so that no render between the two shows the failure
        if (next !== null) setKept(next)
        setIsRenewing(false)
    }

    const onFail = () => {
        setFailed([...failed, kept])
        // A newer address can be there already
        if (url === kept || failed.includes(url)) void askForNew()
    }

    const retry = () => {
        hasRenewed.current = false
        setAttempt(count => count + 1)
        // The same address first: the network can be back. When it fails, the viewer gets a new one.
        setFailed([])
        if (url === null) void askForNew()
    }

    const shown = isKeptUsable ? kept : null
    // With no network, the wait can have no end, so the user sees the failure and not a spinner
    const isWaiting = !isPaused && (isRenewing || (url === null && !isError))
    const state = shown !== null ? 'ready' : isWaiting ? 'loading' : 'failed'
    return { state, url: shown, key: `${attempt} ${shown}`, onFail, retry }
}
