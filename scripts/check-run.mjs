// The run of the steps of `check`. It holds the lock of the clone from the first step to the last: the steps read
// packages/ and write the build directory, so no e2e run and no other build can start between two of them.
import { stopIfSignalled, throughSignals } from './clone-lock.mjs'
import { devProblem, holdFixtures } from './fixture-links.mjs'

// A step that throws is a failed step, and the other steps still run
async function outcome(step) {
    try {
        return await step()
    } catch (error) {
        return { status: 'failed', output: error.message }
    }
}

/**
 * The fixture step of `check`, while the fixtures are linked. The later `ferrobase types` and `migrate check` of
 * `check` do not see a fixture, so both run here: `types` also fails for a tracked file that it wrote again.
 */
export function typesWithLinks({ types, migrate, compile }) {
    const written = types()
    if (written.status === 'failed') return written
    const outcomes = [written, migrate(), compile()]
    const output = outcomes.flatMap(outcome => outcome.output ?? []).join('\n')
    const isFailed = outcomes.some(({ status }) => status === 'failed')
    return { status: isFailed ? 'failed' : 'ok', output: output || undefined }
}

/**
 * Runs each `[name, step]`, and gives true when a step failed. It throws, before the first step, when another run holds
 * the clone or a dev server runs on it. It starts with no link of a fixture: those of a killed run go.
 */
export function runSteps(appDir, steps, log = console.log) {
    return throughSignals(async stopped => {
        const hold = holdFixtures(appDir)
        try {
            // Under the lock: `dev` needs it to start, so none can come after this
            const dev = devProblem(appDir)
            if (dev) throw new Error(dev)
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
