import { appHref } from '@tinycld/core/lib/org-routes'
import { useReadCommittedUrl, useUrl } from '@tinycld/core/lib/use-url'
import { router, useFocusEffect } from 'expo-router'
import { useCallback } from 'react'

// A focus effect, not <Redirect>. Since expo-router 58 a router call is queued and runs
// after the next effects, so a replace asked for here could land after the person had
// already moved to another package and pull them back. The replace runs only while the
// committed URL is still the one this screen was opened at.
export function HostedRedirect({ path }: { path: string }) {
    const from = useUrl().pathname
    const readCommitted = useReadCommittedUrl()
    const href = appHref(path)
    useFocusEffect(
        useCallback(() => {
            const committed = readCommitted()
            if (!committed || committed.pathname === from) router.replace(href)
        }, [href, from, readCommitted])
    )
    return null
}
