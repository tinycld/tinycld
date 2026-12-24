import {
    isLandingStep,
    isOnTheWay,
    landingPathOf,
} from '@tinycld/core/client/internal/lib/landing-step'
import {
    keepPressesOf,
    pageChanged,
    setPageReader,
} from '@tinycld/core/client/internal/lib/page-focus'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { useEffect, useRef } from 'react'

/**
 * Tells `page-focus.ts` about each change of page. A change of only the query is none: the page stays, and the focus too.
 * The landing page of the first load sends the user on, and this is a part of the first load.
 */
export function PageFocus() {
    const { pathname } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    /** The path that the app started with, until its page is there. */
    const loading = useRef<string | null>(pathname)
    const known = useRef<string | null>(null)
    const isFirstLoad = useRef(true)
    useEffect(() => {
        const readPath = () => landingPathOf(readCommittedUrl()?.pathname ?? pathname)
        setPageReader({ isKnown: () => known.current === readPath(), readPath })
        const path = readPath()
        // In a load, One can have the outer layouts before the page
        if (loading.current !== null && isOnTheWay(path, loading.current)) return
        loading.current = null
        const before = known.current
        known.current = path
        if (before === null || before === path) return
        if (isFirstLoad.current && isLandingStep(before, path)) return
        isFirstLoad.current = false
        pageChanged()
    }, [pathname, readCommittedUrl])

    const { user } = useAuth({ throwIfAnon: false })
    const userId = user?.id ?? null
    useEffect(() => keepPressesOf(userId), [userId])
    return null
}
