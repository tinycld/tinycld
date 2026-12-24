// For the tests of scripts that start processes: which ones a process started, and the wait for their end. No wait has a
// limit: give the test one.
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { runs } from './clone-lock.mjs'

export async function until(check) {
    while (!check()) await delay(20)
}

/** The ids of the processes that `pid` started, and of those that these started. */
export function childrenOf(pid) {
    const lines = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
    const all = lines
        .trim()
        .split('\n')
        .map(line => line.trim().split(/\s+/).map(Number))
    const found = [pid]
    for (const parent of found) {
        found.push(...all.filter(([, ppid]) => ppid === parent).map(([child]) => child))
    }
    return found.slice(1)
}

export const untilGone = pids => until(() => !pids.some(runs))
