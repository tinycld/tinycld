import { nextStep, RETURN_PAUSE_MS } from '@tinycld/core/client/internal/lib/landing-retry'
import {
    endLandingMove,
    forgetLandingStep,
    hasLandingStep,
    hasLeftLanding,
    isOnTheWay,
    noteLandingLeft,
    noteLandingStep,
} from '@tinycld/core/client/internal/lib/landing-step'
import { getResolvedAddress, probeServer } from '@tinycld/core/client/lib/server-address'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { type Href, Link, router, routerStore } from 'one'
import { useCallback, useEffect, useRef } from 'react'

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
 *
 * A limit: when a load throws, One tells no end and the path stays. The reader is then true until the next load or the
 * end of the visit. The landing page still loads its file again, but it opens no document.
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
        const readPath = () => readCommittedUrl()?.pathname ?? pathname
        return sendOn(from, JSON.parse(target) as Href, { readPath, isLeaving })
    }, [target, pathname, from, readCommittedUrl, isLeaving])
}

interface UserReaders {
    /** One has the path of a move before its page is on the screen. */
    readPath: () => string
    isLeaving: () => boolean
}

/**
 * Makes the move, and notes it until the router has the full path, or another one, or is back. The landing page is gone
 * before that.
 */
function moveOn(from: string, to: string, href: Href, readPath: () => string): void {
    noteLandingStep(from, to)
    // Not only in the step: the next visit forgets that one
    let hasLeft = false
    const look = () => {
        const path = readPath()
        if (path !== from) {
            hasLeft = true
            noteLandingLeft(from)
        }
        if (hasLeft && !isOnTheWay(path, to)) {
            endLandingMove(to)
            stop()
        }
    }
    const stop = router.subscribe(look)
    // One tells a move before it has its path, and then only the path that shows. A Back can come before that one. The
    // promise ends when One has the path, or when it loads the document in place of the move and the path stays.
    void Promise.resolve(router.replace(href)).then(look)
}

/**
 * `router.replace` waits for the file of the page and then moves the user, also one who went to another page in that
 * time. So the file comes first here, and the move has no wait. It gives the function that stops all of it.
 */
function sendOn(from: string, href: Href, { readPath, isLeaving }: UserReaders): () => void {
    const isHere = () => readPath() === from
    const address = Link.resolveHref(href)
    let isStopped = false
    let pause: ReturnType<typeof setTimeout> | undefined
    const later = (ms: number, act: () => void) => {
        // A move can stop all of it before it returns
        if (!isStopped) pause = setTimeout(act, ms)
    }

    // A user who is on the way to another page can still press Back before it shows, and no render tells that
    const whenHere = (act: () => void) => {
        if (isHere()) act()
        else later(RETURN_PAUSE_MS, () => whenHere(act))
    }
    // The same Back can come after the move, and the user then needs a new one
    const watchForReturn = () =>
        later(RETURN_PAUSE_MS, () => {
            if (!hasLeftLanding(from) || !isHere()) return watchForReturn()
            forgetLandingStep(from)
            load(0)
        })
    const move = () => {
        moveOn(from, pathOf(address), href, readPath)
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
        const step = nextStep({
            isAnswered,
            failures,
            isHere: isHere(),
            isLeaving: isLeaving(),
        })
        if (step === 'document') location.replace(address)
        else later(step.pauseMs, () => load(step.failures))
    }

    // With a noted step, the move of this visit is on its way
    if (hasLandingStep(from)) watchForReturn()
    else load(0)
    return () => {
        isStopped = true
        clearTimeout(pause)
    }
}
