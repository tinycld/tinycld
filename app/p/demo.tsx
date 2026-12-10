import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import {
    DEMO_SERVER,
    getResolvedAddress,
    setResolvedAddress,
} from '@tinycld/core/lib/server-address'
import { setActiveServer } from '@tinycld/core/lib/servers'
import { useAuthStore } from '@tinycld/core/lib/stores/auth-store'
import { useThemeColor } from '@tinycld/core/lib/use-app-theme'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Linking, Platform, Pressable, Text, View } from 'react-native'

// A demo tap on tinycld.org (universal/app link) lands here on devices with the
// app installed — the AASA/assetlinks on demo.tinycld.org claim /demo, which
// +native-intent rewrites to this pre-auth public route (/p/demo). On native we
// always pin the public production server (DEMO_SERVER): the demo link signals
// wanting the hosted demo, not any self-hosted server the user may have
// configured. The server-address gate seeds the same DEMO_SERVER synchronously
// for /p/demo so this screen mounts inside the provider tree on a fresh install.
//
// On web the page runs against the server that served it (app/demo.tsx sends
// /demo here), so the demo is that server's. __DEV__ keeps whatever dev server
// is already resolved so local testing of `tinycld://p/demo` hits localhost.

// pinnedDemoServer is the server to switch to before the demo starts, or null to
// stay on the resolved one.
function pinnedDemoServer(): string | null {
    if (__DEV__ || Platform.OS === 'web') return null
    return DEMO_SERVER
}

type DemoState = { status: 'starting' } | { status: 'error'; message: string }

function useStartDemo() {
    // The package a /demo/<slug> link asks for; the landing at / checks it.
    const { to } = useLocalSearchParams<{ to?: string }>()
    const [state, setState] = useState<DemoState>({ status: 'starting' })
    const startDemo = useAuthStore(s => s.startDemo)
    const started = useRef(false)

    const run = useCallback(async () => {
        if (started.current) return
        started.current = true
        setState({ status: 'starting' })

        const server = pinnedDemoServer()
        if (server) {
            setResolvedAddress(server)
            // Via setActiveServer, not writeCached: a raw cache write would make
            // the demo server active WITHOUT a saved-list entry, so it would
            // never show up in the server switcher the user can reach it from.
            await setActiveServer(server)
        }

        const target = server ?? getResolvedAddress() ?? DEMO_SERVER
        const { error } = await startDemo(target)
        if (error) {
            started.current = false
            setState({ status: 'error', message: error })
            return
        }
        router.push(to ? { pathname: '/', params: { landing: to } } : '/')
    }, [startDemo, to])

    // Kick off in an effect (not during render): starting the demo fires a
    // network request + navigation, so a discarded / strict-mode render must
    // not trigger it for a tree that never commits. The started.current ref
    // still guards against a second invocation (incl. strict-mode's double
    // effect), so the demo starts exactly once when status becomes 'starting'.
    useEffect(() => {
        if (state.status === 'starting') void run()
    }, [state.status, run])

    return { state, retry: run, browserUrl: demoBrowserUrl(to) }
}

// The demo link to open in a browser when the app cannot start the demo. It
// keeps the package of a /demo/<slug> link. `web=1` keeps iOS from handing the
// link back to the app (the AASA excludes it).
function demoBrowserUrl(to: string | undefined): string {
    const slug = to ? `/${encodeURIComponent(to)}` : ''
    return `${DEMO_SERVER}/demo${slug}?web=1`
}

export default function StartDemo() {
    const { state, retry, browserUrl } = useStartDemo()

    return (
        <View className="flex-1 items-center justify-center p-5 bg-background">
            <DocumentTitle title="Starting demo" includeOrg={false} />
            {state.status === 'starting' ? <StartingCard /> : null}
            {state.status === 'error' ? (
                <ErrorCard message={state.message} onRetry={retry} browserUrl={browserUrl} />
            ) : null}
        </View>
    )
}

function StartingCard() {
    const muted = useThemeColor('muted-foreground')
    return (
        <View className="items-center gap-4">
            <ActivityIndicator size="large" color={muted} />
            <Text className="text-sm text-muted-foreground">Starting your demo…</Text>
        </View>
    )
}

function ErrorCard({
    message,
    onRetry,
    browserUrl,
}: {
    message: string
    onRetry: () => void
    browserUrl: string
}) {
    return (
        <View
            className="gap-4 p-6 rounded-xl border border-border items-center bg-surface-secondary"
            style={{ maxWidth: 400, width: '100%' }}
        >
            <Text className="text-lg font-semibold text-foreground">Couldn't start the demo</Text>
            <Text className="text-center text-sm text-muted-foreground">{message}</Text>
            <Pressable
                onPress={onRetry}
                className="rounded-xl bg-foreground px-5 py-3 items-center w-full"
            >
                <Text className="text-sm font-semibold text-background">Try again</Text>
            </Pressable>
            <Pressable onPress={() => Linking.openURL(browserUrl)}>
                <Text className="text-sm text-primary">Open the demo in your browser</Text>
            </Pressable>
        </View>
    )
}
