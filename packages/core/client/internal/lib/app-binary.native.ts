import { runningBuild } from '@tinycld/core/client/internal/lib/running-build'
import { One } from 'one'

/** What runs on the device: the name of the app bundle, and the build number of the app from the store. */
export const appBinary = (): { bundle: string | null; build: string | null } => ({
    bundle: runningBuild,
    build: One.AppInfo.build,
})
