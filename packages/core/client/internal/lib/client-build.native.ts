import type { ConnectBase } from '@ferrobase/client'
import { runningBuild } from '@tinycld/core/client/internal/lib/running-build'
import { signalStale } from '@tinycld/core/client/internal/lib/stale-signal'
import { Platform } from 'react-native'

/** What the app tells the server about its own version. `stale-recovery.ts` acts when the server refuses it. */
export const clientBuild = (): Pick<ConnectBase, 'build' | 'platform' | 'onStale'> => ({
    build: runningBuild,
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    onStale: signalStale,
})
