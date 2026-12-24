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
    /** After the last failure, a new `url` shows only when the user calls `retry`. */
    isRetryByHand?: boolean
}

/**
 * An address whose file loaded, and that failed only later than this, did work and came to its end: a film can need many
 * addresses. The time starts at the load. A slow server can need minutes to fail, and a broken film can load its length and
 * then fail at its first picture: with a new address for each of the two, the loads would have no end.
 */
const WORKED_MS = 60_000

/**
 * The address that a viewer shows. It stays until it fails, also when `url` changes: a new address starts a video again,
 * and loads a PDF again. The first failure asks for a new address, one time. After the next one, the state is `failed`
 * until the user calls `retry`.
 */
export function useViewerAddress({
    url,
    isError,
    isPaused = false,
    renew,
    isRetryByHand = false,
}: FileAddress) {
    const [kept, setKept] = useState(url)
    // All of them: the caller can still give an address that failed before the present one
    const [failed, setFailed] = useState<readonly (string | null)[]>([])
    const [isRenewing, setIsRenewing] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [isOver, setIsOver] = useState(false)
    const hasRenewed = useRef(false)
    const loaded = useRef<{ key: string; at: number } | null>(null)

    const isKeptUsable = kept !== null && !failed.includes(kept)
    if (!isKeptUsable && !isOver && url !== null && !failed.includes(url)) setKept(url)

    const usable = isKeptUsable ? kept : null
    const key = `${attempt} ${usable}`

    const onLoad = () => {
        if (loaded.current?.key !== key) loaded.current = { key, at: Date.now() }
    }
    const hasWorked = () =>
        loaded.current?.key === key && Date.now() - loaded.current.at > WORKED_MS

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
        if (isRetryByHand) {
            if (hasWorked()) hasRenewed.current = false
            if (hasRenewed.current) return setIsOver(true)
        }
        // A newer address can be there already
        if (url === kept || failed.includes(url)) void askForNew()
    }

    const retry = () => {
        hasRenewed.current = false
        setIsOver(false)
        setAttempt(count => count + 1)
        // The same address first: the network can be back. When it fails, the viewer gets a new one.
        setFailed([])
        // Newer ones came while the card was there, and the old one can be at its end
        if (isRetryByHand) setKept(url)
        if (url === null) void askForNew()
    }

    // With no network, the wait can have no end, so the user sees the failure and not a spinner
    const isWaiting = !isPaused && (isRenewing || (url === null && !isError))
    const state = usable !== null ? 'ready' : isWaiting ? 'loading' : 'failed'
    return { state, url: usable, key, onLoad, onFail, retry }
}
