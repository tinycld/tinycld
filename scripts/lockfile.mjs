// Asks pnpm if the pnpm-lock.yaml of `cwd` is current for the manifests there. It writes nothing and uses no network.
import { spawnSync } from 'node:child_process'

export function checkLockfile(cwd) {
    return spawnSync(
        'pnpm',
        [
            // The release age of a version needs registry data. Nothing is installed here.
            '--config.minimum-release-age=0',
            'install',
            '--frozen-lockfile',
            '--lockfile-only',
            '--offline',
            '--ignore-scripts',
        ],
        { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
    )
}
