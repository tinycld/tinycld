// The run of the steps of `check`. It holds the lock of the clone from the first step to the last: the steps read
// packages/ and write `../build`, so no e2e run and no other build can start between two of them.
import { stopIfSignalled, throughSignals } from './clone-lock.mjs'
import { holdFixtures } from './fixture-links.mjs'

// A step that throws is a failed step, and the other steps still run
async function outcome(step) {
    try {
        return await step()
    } catch (error) {
        return { status: 'failed', output: error.message }
    }
}

/**
 * Runs each `[name, step]`, and gives true when a step failed. It throws when another run holds the clone. It starts
 * with no link of a fixture: those of a killed run go.
 */
export function runSteps(appDir, steps, log = console.log) {
    return throughSignals(async stopped => {
        const hold = holdFixtures(appDir)
        try {
            let isFailed = false
            for (const [name, step] of steps) {
                await stopIfSignalled(stopped)
                const { status, reason, output } = await outcome(step)
                log(`${status.padEnd(8)}${name}${reason ? `: ${reason}` : ''}`)
                if (output) log(output.trimEnd())
                isFailed ||= status === 'failed'
            }
            return isFailed
        } finally {
            hold.release()
        }
    })
}
