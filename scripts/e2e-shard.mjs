// The shards of the e2e run. `--shard` of Playwright cuts the specs into parts with the same number of tests, and the
// specs that are slow are near each other, so one shard takes much longer. Here each whole file goes to the shard with
// the least recorded time, the slowest file first. e2e-times.json has the seconds of each file. A file that is not in it
// counts its tests at the mean time of a test, so a new spec needs no change.
//   node scripts/e2e-shard.mjs <log of a full run with the list reporter>   writes e2e-times.json again
// This goes away with `ferrobase test e2e --shard`.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SHARD = '--shard'
const LISTED = /^\s+\[[^\]]+\] › (.+?\.spec\.ts):\d+:\d+ › /
const PASSED = /✓\s+\d+ \[[^\]]+\] › (.+?\.spec\.ts):\d+:\d+ › .*\(([\d.]+)(ms|s|m)\)\s*$/
const SECONDS = { ms: 0.001, s: 1, m: 60 }

export function shardArgument(args) {
    const at = args.findIndex(arg => arg === SHARD || arg.startsWith(`${SHARD}=`))
    if (at < 0) return { shard: undefined, rest: args }
    const isSplit = args[at] === SHARD
    const value = isSplit ? args[at + 1] : args[at].slice(SHARD.length + 1)
    const [index, total] = (/^(\d+)\/(\d+)$/.exec(value) ?? []).slice(1).map(Number)
    if (!(index >= 1 && index <= total)) throw new Error(`cannot read ${SHARD} "${value}"`)
    return { shard: { index, total }, rest: args.toSpliced(at, isSplit ? 2 : 1) }
}

/**
 * The count of tests of each file, from the output of `playwright test --list`. With `total`, the count of Playwright, it
 * refuses a list of which it cannot place each test: that test would be in no shard, and each shard would pass.
 */
export function filesOfList(output, total) {
    const files = new Map()
    let placed = 0
    for (const line of output.split('\n')) {
        const file = LISTED.exec(line)?.[1]
        if (!file) continue
        files.set(file, (files.get(file) ?? 0) + 1)
        placed++
    }
    if (total !== undefined && placed !== total) {
        throw new Error(`cannot shard: ${placed} of ${total} tests are in a spec file of the list`)
    }
    return files
}

export function shardFiles(files, times, { index, total }) {
    const known = [...files].filter(([file]) => file in times)
    const seconds = known.reduce((sum, [file]) => sum + times[file], 0)
    const tests = known.reduce((sum, [, count]) => sum + count, 0)
    const mean = tests > 0 ? seconds / tests : 1
    const weights = [...files].map(([file, count]) => [file, times[file] ?? count * mean])
    // The name breaks a tie: each shard of CI must get the same cut
    weights.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))

    const shards = Array.from({ length: total }, () => ({ files: [], weight: 0 }))
    for (const [file, weight] of weights) {
        const least = shards.reduce((best, shard) => (shard.weight < best.weight ? shard : best))
        least.files.push(file)
        least.weight += weight
    }
    return shards[index - 1].files.sort()
}

/** The seconds of the tests that passed, for each file of a run log. */
export function timesOfLog(log) {
    const times = {}
    for (const line of log.split('\n')) {
        const [, file, time, unit] = PASSED.exec(line) ?? []
        if (file) times[file] = (times[file] ?? 0) + Number(time) * SECONDS[unit]
    }
    if (Object.keys(times).length === 0) {
        throw new Error('the log has no test time: it must be of a run with the list reporter')
    }
    return Object.fromEntries(
        Object.entries(times)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([file, sum]) => [file, Math.round(sum)])
    )
}

if (import.meta.main) {
    const [path] = process.argv.slice(2)
    if (!path) throw new Error('Usage: node scripts/e2e-shard.mjs <log>')
    const times = timesOfLog(readFileSync(path, 'utf8'))
    const out = resolve(import.meta.dirname, 'e2e-times.json')
    writeFileSync(out, `${JSON.stringify(times, null, 4)}\n`)
    console.log(`${Object.keys(times).length} files in ${out}`)
}
