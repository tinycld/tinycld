// The run of the steps of `check`. It holds the lock of the clone from the first step to the last: the steps read
// packages/ and write the build directory, so no e2e run and no other build can start between two of them.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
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
 * The steps that the CI runs in another job than `check-run`, to make that job shorter: the name of the step, and the
 * job. `import-proof` makes the builds of its step and the native builds, with a command of its own. `unit-tests` is one
 * job for each shard of Vitest. The job `check` of the workflow needs each job that is here.
 */
export const OTHER_JOBS = new Map([
    ['vitest run', 'unit-tests'],
    ['imports of the features', 'import-proof'],
    ['imports of configs and specs', 'import-proof-testing'],
])

/** The steps of one job of the CI. With no job, all steps: only the CI divides them. */
export function stepsOfJob(steps, job) {
    if (job === undefined) return steps
    const ofJob = steps.filter(([name]) => (OTHER_JOBS.get(name) ?? 'check-run') === job)
    // No step would pass
    if (ofJob.length === 0) throw new Error(`no step of \`check\` is in the CI job ${job}`)
    return ofJob
}

/**
 * The arguments of Vitest for `--shard <n>/<total>`. Only the job of Vitest has shards: with one, a run of all steps would
 * pass without most of the tests.
 */
export function shardArgs(shard, job) {
    if (shard === undefined) return []
    if (job !== OTHER_JOBS.get('vitest run')) {
        throw new Error('--shard is only for the CI job of Vitest')
    }
    const [, index, total] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard) ?? []
    if (index === undefined || Number(index) > Number(total)) {
        throw new Error(`--shard is <n>/<total>, with n from 1 to the total: ${shard}`)
    }
    return ['--shard', shard]
}

/**
 * The TypeScript projects of a feature, from the root of the app. The recipe of CONVERSION.md gives the first two: client
 * code has no types of Node, and its tests, specs and configs have them. `ferrobase types` writes the third.
 */
export function featureProjects(appDir, name) {
    const own = ['tsconfig.json', 'tests/tsconfig.json'].map(file => `packages/${name}/${file}`)
    const all = [...own, `packages/${name}/server/tsconfig.json`]
    return {
        missing: own.filter(project => !existsSync(join(appDir, project))),
        projects: all.filter(project => existsSync(join(appDir, project))),
    }
}

/** The tests of core that read each package of packages/, so they also judge a feature. */
export const APP_WIDE_TESTS = ['packages/core/server/entry-imports.test.ts']

/**
 * The files of Vitest for `check`, as its filters. With no `--package`, Vitest runs all. A run of one feature also has the
 * tests of core that judge it: its CI runs no other test of core.
 */
export function testFilters(only) {
    if (only === undefined) return []
    return [`packages/${only}/`, ...APP_WIDE_TESTS]
}

/**
 * The outcome of a run of Vitest with a shard. It names the number of files, which `tests/shard-sequencer.ts` prints.
 * Without that line, Vitest did not divide the files. The output shows also after a pass: the log of the CI is the only
 * place with the time of each file.
 */
export function shardOutcome(outcome) {
    if (outcome.status === 'failed') return outcome
    const reason = /^shard \d+\/\d+: \d+ of \d+ test files$/m.exec(outcome.stdout)?.[0]
    if (reason) return { ...outcome, reason, output: outcome.output ?? outcome.stdout }
    return { status: 'failed', output: `Vitest did not name its shard.\n${outcome.stdout}` }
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
 * A step that starts Vitest loads the source of the fixture packages, and stops at one whose `tsconfig.json` extends a
 * file that is not there. The CI runs such a step alone, in a new clone, so it writes the type files itself. The step also
 * runs when that failed, so one run shows both problems.
 */
export function withTypes(types, step) {
    const written = types()
    const outcome = step()
    if (written.status !== 'failed') return outcome
    return {
        status: 'failed',
        output: [written.output, outcome.output].filter(Boolean).join('\n'),
    }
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
