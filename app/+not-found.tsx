import { trace } from '@tinycld/core/lib/debug-trace'
import { type Url, useReadCommittedUrl, useUrl } from '@tinycld/core/lib/use-url'
import { Link } from 'expo-router'
import { useEffect, useRef } from 'react'
import { Text, View } from 'react-native'

// Custom not-found route. Replaces expo-router's built-in Unmatched screen (which
// links to the Sitemap view — that view crashes on native via
// window.location.origin). More importantly it TRACES the exact path that failed
// to match, so the post-login "Unmatched Route" can be diagnosed from server logs.
//
// TEMPORARY diagnostic + a safer fallback than the default. Keep the route; strip
// the trace() once the routing bug is fixed.
export default function NotFound() {
    const url = useUrl()
    const { pathname } = url
    useTraceNotFound(url)

    return (
        <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
            <Text className="text-2xl font-bold text-foreground">Page not found</Text>
            <Text className="text-sm text-muted-foreground">{pathname}</Text>
            <Link href="/" className="text-primary">
                Go home
            </Link>
        </View>
    )
}

// Traces the committed URL, once per URL. This screen mounts as part of the
// navigation to the unmatched path, and its first render still reads the
// route being left; a trace taken there named the wrong path. Before the
// container is ready (the app opened at this URL) the rendered URL is right.
function useTraceNotFound(rendered: Url) {
    const readCommittedUrl = useReadCommittedUrl()
    const tracedRef = useRef<string | null>(null)
    // useUrl keeps the result's identity while the URL is the same, so this
    // runs once per URL change.
    useEffect(() => {
        const url = readCommittedUrl() ?? rendered
        if (url.href === tracedRef.current) return
        tracedRef.current = url.href
        trace('NOT-FOUND', { pathname: url.pathname, params: JSON.stringify(url.params) })
    }, [rendered, readCommittedUrl])
}
