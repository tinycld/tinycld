import {
    endLandingMove,
    forgetLandingStep,
    hasLandingStep,
    isOnTheWay,
    noteLandingStep,
} from '@tinycld/core/client/internal/lib/landing-step'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { type Href, Link, router, routerStore } from 'one'
import { useEffect } from 'react'

/** The pauses before the next tries to load a file that did not come. */
const RETRY_PAUSES_MS = [1_000, 3_000]
const RETURN_PAUSE_MS = 1_000

/** The path of an address, in the form of `useUrl`. */
const pathOf = (address: string) => decodeURIComponent(address.split(/[?#]/)[0])

/** One gives the same answer for a file that came and for one that failed, and keeps only the one that came. */
const isLoaded = (address: string) =>
    address in routerStore.preloadedLoaderData ||
    routerStore.normalizeLoaderPath(address) in routerStore.preloadedLoaderData

/**
 * Sends the user on from a landing page (`from`, such as the start page of a package) to `href`, when the caller knows
 * where. Give null until then. It does this one time for each visit. A user who already went to another page stays
 * there, also when they went while the file of the next page was on its way. An overlay that is open, such as the user
 * menu, stays open.
 */
export function useLandingRedirect(from: string, href: Href | null): void {
    const { pathname } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    useEffect(() => {
        if (pathname === from) forgetLandingStep(from)
    }, [pathname, from])

    // An object is a new one on each render, and the effect must run one time for one target
    const target = href === null ? null : JSON.stringify(href)
    useEffect(() => {
        // With a noted step, the move of this visit is on its way
        if (pathname !== from || target === null || hasLandingStep(from)) return
        // The router has the path of a move before its page is on the screen
        const readPath = () => readCommittedUrl()?.pathname ?? pathname
        return sendOn(from, JSON.parse(target) as Href, readPath)
    }, [target, pathname, from, readCommittedUrl])
}

/** Notes the move until the router has the full path, or another one. The landing page is gone before that. */
function noteMove(from: string, to: string, readPath: () => string): void {
    noteLandingStep(from, to)
    const stop = router.subscribe(() => {
        const path = readPath()
        if (path === from || isOnTheWay(path, to)) return
        endLandingMove(to)
        stop()
    })
}

/**
 * `router.replace` waits for the file of the page and then moves the user, also one who went to another page in that
 * time. So the file comes first here, and the move has no wait. It gives the function that stops all of it.
 */
function sendOn(from: string, href: Href, readPath: () => string): () => void {
    const address = Link.resolveHref(href)
    let isStopped = false
    let pause: ReturnType<typeof setTimeout> | undefined

    // A user who is on the way to another page can still press Back before it shows, and no render tells that
    const whenHere = (act: () => void) => {
        if (readPath() === from) act()
        else pause = setTimeout(whenHere, RETURN_PAUSE_MS, act)
    }
    const move = () => {
        noteMove(from, pathOf(address), readPath)
        router.replace(href)
    }
    // The server can have a new version, without this file. A new document gets the files of that version.
    const openDocument = () => location.replace(address)

    const load = (failures: number) => {
        const loading = routerStore.preloadRoute(address)
        // Native has all pages, and gives no promise
        if (loading === undefined) return whenHere(move)
        void loading.then(() => {
            if (isStopped) return
            if (isLoaded(address)) whenHere(move)
            else if (failures === RETRY_PAUSES_MS.length) whenHere(openDocument)
            else pause = setTimeout(load, RETRY_PAUSES_MS[failures], failures + 1)
        })
    }
    load(0)
    return () => {
        isStopped = true
        clearTimeout(pause)
    }
}
