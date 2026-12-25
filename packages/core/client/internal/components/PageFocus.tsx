import {
    isLandingStep,
    isOnTheWay,
    landingPathOf,
} from '@tinycld/core/client/internal/lib/landing-step'
import {
    keepPressesOf,
    pageChanged,
    pageLoaded,
    pageStayed,
    setPageReader,
} from '@tinycld/core/client/internal/lib/page-focus'
import { dropUsedNestedParams } from '@tinycld/core/client/internal/lib/used-nested-params'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/client/lib/use-url'
import { useNavigationContainerRef } from 'one'
import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'

/**
 * Tells `page-focus.ts` about each change of the address. With another path, the page is a new one. The landing page of
 * the first load sends the user on, and this is a part of the first load.
 */
export function PageFocus() {
    const { pathname, href } = useUrl()
    const readCommittedUrl = useReadCommittedUrl()
    /** The path that the app started with, until its page is there. */
    const loading = useRef<string | null>(pathname)
    const known = useRef<{ path: string; href: string } | null>(null)
    const isFirstLoad = useRef(true)
    useEffect(() => {
        const readPath = () => landingPathOf(readCommittedUrl()?.pathname ?? pathname)
        setPageReader({ isKnown: () => known.current?.path === readPath(), readPath })
        const path = readPath()
        // In a load, One can have the outer layouts before the page
        if (loading.current !== null && isOnTheWay(path, loading.current)) return
        loading.current = null
        const before = known.current
        known.current = { path, href }
        const isLanding = isFirstLoad.current && isLandingStep(before?.path ?? path, path)
        if (before === null || isLanding) return pageLoaded()
        if (before.path === path) {
            if (before.href !== href) pageStayed()
            return
        }
        isFirstLoad.current = false
        pageChanged()
    }, [pathname, href, readCommittedUrl])

    const { user } = useAuth({ throwIfAnon: false })
    const userId = user?.id ?? null
    useEffect(() => keepPressesOf(userId), [userId])

    // Each new state can have a route whose page to open is open now. Only web has a history that holds those routes
    const navigation = useNavigationContainerRef()
    useEffect(() => {
        if (Platform.OS !== 'web') return
        return navigation.addListener('state', () => {
            dropUsedNestedParams(navigation.current?.getRootState())
        })
    }, [navigation])
    return null
}
