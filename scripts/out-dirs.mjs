// The directories that the scripts write beside the clone. They are not in the app, because `ferrobase dev` watches its
// files. Each name starts with the name of the clone, so two clones or worktrees below one directory share none of them.
// No other module makes these paths (scripts/out-dirs.test.mjs).
import { basename } from 'node:path'

/** Relative to the app directory `appDir`, where the commands run. */
export function outDirsOf(appDir) {
    const beside = kind => `../${basename(appDir)}-${kind}`
    return {
        build: beside('build'),
        maps: beside('build-maps'),
        aloneBuild: beside('build-alone'),
        aloneMaps: beside('build-alone-maps'),
        data: beside('data'),
        nativeLogs: beside('native-logs'),
    }
}
