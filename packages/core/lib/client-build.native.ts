import type { ConnectBase } from '@ferrobase/client'
import { checkUpdates } from '@ferrobase/client/updates'
import { log } from '@tinycld/core/lib/logger'
import { runningBuild } from '@tinycld/core/lib/running-build'
import { Platform } from 'react-native'

function onStale(): void {
    checkUpdates().catch((error: unknown) => log.error('core.client-build.update', error))
}

/** What the app tells the server about its own version. When the server has a new one, the app asks for the update. */
export const clientBuild = (): Pick<ConnectBase, 'build' | 'platform' | 'onStale'> => ({
    build: runningBuild,
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    onStale,
})
