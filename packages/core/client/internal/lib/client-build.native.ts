import type { ConnectBase } from '@ferrobase/client'
import { checkAfterStale } from '@ferrobase/client/updates'
import { runningBuild } from '@tinycld/core/client/internal/lib/running-build'
import { log } from '@tinycld/core/client/lib/logger'
import { Platform } from 'react-native'

function onStale(): void {
    checkAfterStale().catch((error: unknown) => log.error('core.client-build.update', error))
}

/** What the app tells the server about its own version. When the server has a new one, the app asks for the update. */
export const clientBuild = (): Pick<ConnectBase, 'build' | 'platform' | 'onStale'> => ({
    build: runningBuild,
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    onStale,
})
