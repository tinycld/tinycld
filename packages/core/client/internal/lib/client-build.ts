import type { ConnectBase } from '@ferrobase/client'
import { runningBuild } from '@tinycld/core/client/internal/lib/running-build'

/**
 * What the app tells the server about its own version. When the server has a new one, the client loads the page again.
 * The client can read the build from the page itself, but only when it connects, and One has removed it by then.
 */
export const clientBuild = (): Pick<ConnectBase, 'build' | 'platform' | 'onStale'> => ({
    build: runningBuild,
})
