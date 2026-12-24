import {
    forgetLandingStep,
    hasLandingStep,
    noteLandingStep,
} from '@tinycld/core/client/internal/lib/landing-step'
import { getResolvedAddress, probeServer } from '@tinycld/core/client/lib/server-address'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { type Href, Link, router, routerStore } from 'one'
import { useCallback, useEffect, useRef } from 'react'

/** The pauses before the next tries to load a file that did not come from a server that answers. */
const RETRY_PAUSES_MS = [1_000, 3_000]
const NO_SERVER_PAUSE_MS = 3_000
const RETURN_PAUSE_MS = 1_000

/** The path of an address, in the form of `useUrl`. */
const pathOf = (address: string) => decodeURIComponent(address.split(/[?#]/)[0])

/** One gives the same answer for a file that came and for one that failed, and keeps only the one that came. */
const isLoaded = (address: string) =>
    address in routerStore.preloadedLoaderData ||
    routerStore.normalizeLoaderPath(address) in routerStore.preloadedLoaderData

/** A request of its own: the connection notice waits some time before it shows a problem. */
const isServerThere = () =>
    probeServer(getResolvedAddress() ?? '').then(
        () => true,
        () => false
    )

/**
 * Gives a reader that is true while One loads the page that the user chose. The path of One stays at `from` in that
 * time. One does not always tell the end of a load, so a new path is an end too.
 */
function useReadIsLeaving(from: string): () => boolean {
    const isLeaving = useRef(false)
    useEffect(() => {
        const stopLoading = routerStore.subscribeToLoadingState(state => {
            isLeaving.current = state === 'loading'
        })
        const stopPath = routerStore.subscribeToRootState(() => {
            if (routerStore.routeInfo?.pathname !== from) isLeaving.current = false
        })
        return () => {
            stopLoading()
            stopPath()
        }
    }, [from])
    return useCallback(() => isLeaving.current, [])
}

/**
 * Sends the user on from a landing page (`from`, such as the start page of a package) to `href`, when the caller knows
 * where. Give null until then. It does this one time for each visit. A user who already went to another page stays
 * there, also when they went while the file of the next page was on its way. An overlay that is open, such as the user
 * menu, stays open.
 *
 * On web, a file that does not come loads again, for as long as the server does not answer. The caller must show
 * something in that time. When the server answers and the file is gone, the last way is a new document at `href`.
 */
export function useLandingRedirect(from: string, href: Href | null): void {
    const { pathname } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    const isLeaving = useReadIsLeaving(from)
    useEffect(() => {
        if (pathname === from) forgetLandingStep(from)
    }, [pathname, from])

    // An object is a new one on each render, and the effect must run one time for one target
    const target = href === null ? null : JSON.stringify(href)
    useEffect(() => {
        if (pathname !== from || target === null) return
        // One has the path of a move before its page is on the screen
        const isHere = () => (readCommittedUrl()?.pathname ?? pathname) === from
        return sendOn(from, JSON.parse(target) as Href, { isHere, isLeaving })
    }, [target, pathname, from, readCommittedUrl, isLeaving])
}

interface UserReaders {
    /** The user is on the landing page, and no move away from it is on its way to the screen. */
    isHere: () => boolean
    isLeaving: () => boolean
}

/**
 * `router.replace` waits for the file of the page and then moves the user, also one who went to another page in that
 * time. So the file comes first here, and the move has no wait. It gives the function that stops all of it.
 */
function sendOn(from: string, href: Href, { isHere, isLeaving }: UserReaders): () => void {
    const address = Link.resolveHref(href)
    let isStopped = false
    let pause: ReturnType<typeof setTimeout> | undefined
    const later = (ms: number, act: () => void) => {
        pause = setTimeout(act, ms)
    }

    // A user who is on the way to another page can still press Back before it shows, and no render tells that
    const whenHere = (act: () => void) => {
        if (isHere()) act()
        else later(RETURN_PAUSE_MS, () => whenHere(act))
    }
    // The same Back can come after the move, so a user who is here some time later needs a new one
    const watchForReturn = () =>
        later(RETURN_PAUSE_MS, () =>
            whenHere(() => {
                forgetLandingStep(from)
                load(0)
            })
        )
    const move = () => {
        noteLandingStep(from, pathOf(address))
        router.replace(href)
        watchForReturn()
    }

    const load = (failures: number) => {
        const loading = routerStore.preloadRoute(address)
        // Native has all pages, and gives no promise
        if (loading === undefined) return whenHere(move)
        void loading.then(() => {
            if (isStopped) return
            if (isLoaded(address)) whenHere(move)
            else void retry(failures)
        })
    }
    const retry = async (failures: number) => {
        const isAnswered = await isServerThere()
        if (isStopped) return
        // A document would show the error page of the browser
        if (!isAnswered) later(NO_SERVER_PAUSE_MS, () => load(failures))
        else if (failures < RETRY_PAUSES_MS.length)
            later(RETRY_PAUSES_MS[failures], () => load(failures + 1))
        // It would stop the load of the page that the user chose
        else if (!isHere() || isLeaving()) later(RETURN_PAUSE_MS, () => load(failures))
        // The server can have a new version, without this file. A new document gets the files of that version.
        else location.replace(address)
    }

    // With a noted step, the move of this visit is on its way
    if (hasLandingStep(from)) watchForReturn()
    else load(0)
    return () => {
        isStopped = true
        clearTimeout(pause)
    }
}
