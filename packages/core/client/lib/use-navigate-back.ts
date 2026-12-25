import { expectBack } from '@tinycld/core/client/internal/lib/page-focus'
import { goBack } from '@tinycld/core/client/internal/lib/page-moves'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { type Href, router } from 'one'
import { useCallback, useRef } from 'react'

/**
 * Gives a function that goes back. A page that a link, a reload or a notification opened has nothing to go back to:
 * then it goes to `getFallback()`.
 *
 *     const goBack = useNavigateBack(() => packageHref('notes'))
 */
export function useNavigateBack(getFallback: () => Href | string): () => void {
    // Read at the press, so the fallback can depend on what the page shows then
    const latest = useRef(getFallback)
    latest.current = getFallback
    return useCallback(() => {
        if (router.canGoBack()) {
            expectBack()
            goBack()
        } else openPage(latest.current() as Href, { action: 'replace' })
    }, [])
}
