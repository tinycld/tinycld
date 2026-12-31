import { useReducer, useState } from 'react'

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
 * A player gives `played` when the file played for a minute, or to its end, before the failure: only that proves that the
 * file works. A slow server can need minutes to fail, and a broken film can load its length and then stand still.
 */
export type OnFail = (proof?: 'played') => void

const MOST_LOADS = 2

interface Shown {
    /** The address in the element. Null after its failure. */
    address: string | null
    /** How many addresses the element got since the last proof, or since the last press of "Try again". */
    loads: number
    /** All of them: the page can still give an address that failed before the present one. */
    failed: readonly string[]
    attempt: number
}

type Change =
    | { type: 'offer'; address: string | null }
    | { type: 'fail'; key: string; hasWorked: boolean }
    | { type: 'retry' }

const keyOf = ({ attempt, address }: Shown) => `${attempt} ${address}`

/** The one place that gives an address to the element, so each origin of an address counts. */
function offer(shown: Shown, address: string | null): Shown {
    const isFree = shown.address === null && shown.loads < MOST_LOADS
    if (!isFree || address === null || shown.failed.includes(address)) return shown
    return { ...shown, address, loads: shown.loads + 1 }
}

function change(shown: Shown, next: Change): Shown {
    if (next.type === 'offer') return offer(shown, next.address)
    if (next.type === 'retry') {
        return { address: null, loads: 0, failed: [], attempt: shown.attempt + 1 }
    }
    // An element that is gone can still tell its failure
    if (shown.address === null || keyOf(shown) !== next.key) return shown
    return {
        ...shown,
        address: null,
        loads: next.hasWorked ? 0 : shown.loads,
        failed: [...shown.failed, shown.address],
    }
}

const start = (url: string | null): Shown =>
    offer({ address: null, loads: 0, failed: [], attempt: 0 }, url)

/**
 * The address that a viewer shows. It stays until it fails, also when `url` changes: a new address starts a video again,
 * and loads a PDF again.
 *
 * Between two proofs that the file works, the element loads at most two addresses, from any origin: asked for, or there
 * already. Then the state is `failed` until the user calls `retry`. So a broken file has no loop, and a film can use as many
 * addresses as it needs.
 */
export function useViewerAddress({ url, isError, isPaused = false, renew }: FileAddress) {
    const [kept, dispatch] = useReducer(change, url, start)
    const [requests, setRequests] = useState(0)

    const shown = offer(kept, url)
    if (shown !== kept) dispatch({ type: 'offer', address: url })
    const key = keyOf(shown)

    const askForNew = async () => {
        if (renew === undefined) return
        setRequests(count => count + 1)
        const address = await renew()
        // Together, so that no render between the two shows the failure
        dispatch({ type: 'offer', address })
        setRequests(count => count - 1)
    }

    const onFail: OnFail = proof => {
        const failure = { type: 'fail', key, hasWorked: proof === 'played' } as const
        dispatch(failure)
        const after = change(shown, failure)
        // A newer address can be there already
        const hasNewer = offer(after, url) !== after
        if (after.loads < MOST_LOADS && !hasNewer) void askForNew()
    }

    const retry = () => {
        // The address of the page first: the network can be back. When it fails, the viewer gets a new one.
        dispatch({ type: 'retry' })
        if (url === null) void askForNew()
    }

    // With no network, the wait can have no end, so the user sees the failure and not a spinner
    const isWaiting =
        !isPaused && shown.loads < MOST_LOADS && (requests > 0 || (url === null && !isError))
    const noAddressState = isWaiting ? 'loading' : 'failed'
    const state = shown.address !== null ? 'ready' : noAddressState
    return { state, url: shown.address, key, onFail, retry }
}
