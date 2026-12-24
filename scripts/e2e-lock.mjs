// One e2e run at a time in an app directory: two runs share the links of the fixture packages, `../build` and
// `test-results/`, and the one that ends first takes the links away from the other one.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const LOCK = /^e2e-(\d+)\.lock$/
// Git and Biome ignore it
const directoryOf = appDir => join(appDir, 'tmp')

/** Another program can have the id of a run that a signal stopped. */
function isE2eRun(pid) {
    const { stdout, error } = spawnSync('ps', ['-p', pid, '-o', 'args='], { encoding: 'utf8' })
    if (error) throw error
    return /\be2e\.mjs\b/.test(stdout)
}

function locksIn(appDir) {
    try {
        return readdirSync(directoryOf(appDir)).flatMap(name => {
            const [, pid] = name.match(LOCK) ?? []
            return pid === undefined || pid === String(process.pid) ? [] : [{ name, pid }]
        })
    } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
    }
}

/** The process id of another e2e run on this app. It removes the locks of runs that are gone. */
export function otherE2eRun(appDir) {
    for (const { name, pid } of locksIn(appDir)) {
        if (isE2eRun(pid)) return pid
        rmSync(join(directoryOf(appDir), name), { force: true })
    }
    return undefined
}

/** Throws while another e2e run uses the app. */
export function refuseOtherE2eRun(appDir) {
    const pid = otherE2eRun(appDir)
    if (pid === undefined) return
    throw new Error(
        `The process ${pid} is an e2e run on this app. Wait for its end, or use another lane directory.`
    )
}

/**
 * Takes the lock, and gives the function that gives it back. Each run has a file of its own and looks for others after it
 * wrote it, so of two runs that start together at most one goes on.
 */
export function takeE2eLock(appDir) {
    const file = join(directoryOf(appDir), `e2e-${process.pid}.lock`)
    const release = () => rmSync(file, { force: true })
    mkdirSync(directoryOf(appDir), { recursive: true })
    writeFileSync(file, '')
    try {
        refuseOtherE2eRun(appDir)
    } catch (error) {
        release()
        throw error
    }
    return release
}
