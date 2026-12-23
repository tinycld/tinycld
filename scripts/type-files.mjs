// Finds a generated type file that git keeps and that was not current. `ferrobase types` writes such a file again and
// passes, so without this a commit with an old file passes too.
import { spawnSync } from 'node:child_process'
import { basename, dirname, resolve } from 'node:path'

/** The paths of `printed`, the output of `ferrobase types`, that git does not ignore. */
export function writtenAgain(appDir, printed) {
    const files = printed.split('\n').filter(line => line !== '')
    return files.filter(file => {
        // The repo of a feature is inside the one of the app, which ignores all of it
        const path = resolve(appDir, file)
        const { status, stderr, error } = spawnSync(
            'git',
            ['check-ignore', '-q', '--', basename(path)],
            { cwd: dirname(path), encoding: 'utf8' }
        )
        if (error) throw error
        if (status > 1) throw new Error(stderr.trim())
        return status === 1
    })
}
