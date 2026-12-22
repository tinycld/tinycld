// For scripts only: it reads files with Node, and no build of the app can hold it.
import { existsSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'

export interface LoadEnvOptions {
    /** The directory where the search starts. The default is the current one. */
    cwd?: string
    /** The number of directories above `cwd` to look in. */
    maxLevels?: number
}

/**
 * Loads each `.env` from `cwd` upward, the nearest first, and gives the paths that it loaded. A variable that is already
 * set stays: the shell wins over each file, and a near file wins over one above it.
 */
export function loadEnv({ cwd = process.cwd(), maxLevels = 4 }: LoadEnvOptions = {}): string[] {
    const loaded: string[] = []
    const { root } = parse(cwd)
    let dir = cwd
    for (let level = 0; level <= maxLevels; level++) {
        const path = join(dir, '.env')
        if (existsSync(path)) {
            process.loadEnvFile(path)
            loaded.push(path)
        }
        if (dir === root) break
        dir = dirname(dir)
    }
    return loaded
}
