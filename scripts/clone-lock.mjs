// One lock for `packages/` and `../build` of this clone. Each build and each run of the scripts holds it from its start
// to its end: an e2e run links the fixture packages into packages/, and a build at the same time would hold them, or
// write over `../build`. The lock is a file with the process that holds it, so a process that was killed blocks nobody.
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { setImmediate } from 'node:timers/promises'

export const LOCK_FILE = '.ferrobase/fixtures.pid'

export function runs(pid) {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        // A process of another user is there, but takes no signal
        return error.code === 'EPERM'
    }
}

/** When the process started, as `ps` says it on macOS and Linux. Nothing where `ps` cannot say it. */
function startOf(pid) {
    const { status, stdout } = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
    })
    return status === 0 ? stdout.trim() : undefined
}

// Linux works the start time out from the time of the boot, which a clock change can move by a second
function isSameStart(first, second) {
    return Math.abs(Date.parse(`${first} UTC`) - Date.parse(`${second} UTC`)) <= 2000
}

/** The holder in the file, when its process runs. A pid that another process got later does not count. */
function liveHolder(content) {
    let holder
    try {
        holder = JSON.parse(content)
    } catch {
        return undefined
    }
    if (!Number.isInteger(holder?.pid) || holder.pid <= 0 || !runs(holder.pid)) return undefined
    const started = holder.started && startOf(holder.pid)
    return !started || isSameStart(started, holder.started) ? holder : undefined
}

function readIfThere(file) {
    try {
        return readFileSync(file, 'utf8')
    } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return undefined
    }
}

/** Gives true when `from` got the new name `to`, and false when that name was taken. */
function linkNew(from, to) {
    try {
        linkSync(from, to)
        return true
    } catch (error) {
        if (error.code !== 'EEXIST') throw error
        return false
    }
}

function refusal(content) {
    const holder = content === undefined ? undefined : liveHolder(content)
    const who = holder
        ? `another run holds packages/ and ../build of this clone: process ${holder.pid}, \`${holder.command}\`. Wait for its end, or run in another lane.`
        : 'another run takes the lock of this clone at the same time. Start again.'
    return new Error(`${who} If you know that no run is alive, delete ${LOCK_FILE}.`)
}

/**
 * Replaces a lock whose holder is gone with `own`. Of all that saw the same stale content, one gets the claim on it,
 * and only that one replaces the file. So no run removes the lock that another one has just taken.
 */
function takeOver(file, own, beforeClaim) {
    const stale = readIfThere(file)
    if (stale !== undefined && liveHolder(stale)) throw refusal(stale)
    beforeClaim?.()
    if (stale === undefined) {
        if (linkNew(own, file)) return
        throw refusal(readIfThere(file))
    }
    const claim = `${file}.after-${createHash('sha256').update(stale).digest('hex')}`
    if (!linkNew(own, claim)) throw refusal(readIfThere(file))
    try {
        if (readIfThere(file) !== stale) throw refusal(readIfThere(file))
        renameSync(own, file)
    } finally {
        rmSync(claim, { force: true })
    }
}

/** Takes the lock of the app, or throws with the holder. Returns `release`. `beforeClaim` is for the test. */
export function takeLock(appDir, { beforeClaim } = {}) {
    const file = join(appDir, LOCK_FILE)
    mkdirSync(dirname(file), { recursive: true })
    const [, script = '', ...args] = process.argv
    const command = ['node', script && relative(appDir, script), ...args].join(' ')
    const content = `${JSON.stringify({ pid: process.pid, command, started: startOf(process.pid) })}\n`

    // Written beside the lock and then linked to its name, so that the lock is never there without its content
    const own = `${file}.${randomUUID()}`
    writeFileSync(own, content)
    try {
        if (!linkNew(own, file)) takeOver(file, own, beforeClaim)
    } finally {
        rmSync(own, { force: true })
    }
    return () => {
        if (readIfThere(file) === content) rmSync(file)
    }
}

/**
 * Runs `use`, and lets a signal end the process only after it, so that what `use` holds is released first.
 * `spawnSync` hands a signal over after its command.
 */
export async function throughSignals(use) {
    let signal
    const stop = received => {
        signal = received
    }
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
    for (const name of signals) process.on(name, stop)
    try {
        return await use()
    } finally {
        // A signal that waits arrives now, while the handler is still there
        await setImmediate()
        for (const name of signals) process.off(name, stop)
        if (signal) process.kill(process.pid, signal)
    }
}

/** Holds the lock of the app for the whole of `use`. */
export function withLock(appDir, use) {
    return throughSignals(async () => {
        const release = takeLock(appDir)
        try {
            return await use()
        } finally {
            release()
        }
    })
}
