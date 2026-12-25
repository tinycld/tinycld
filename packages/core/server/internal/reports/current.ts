// Ferrobase runs nothing at a start (G67). So the key `reports.build` in `kv` holds a hash of what the packages gave.
// While it is another one, a job ships their reports and then checks each saved one.
import { cron, type Db, jobs, kv } from 'ferrobase:server'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'

/** Raise it when the check of a definition accepts more or less, so that each saved report is checked again. */
const CHECK_VERSION = 1
const BUILT = 'reports.build'
/** Who does the work now: a large check takes more than a minute, and must not run two times. */
const BUILDING = 'reports.building'
const BUILD_JOB = 'core-reports-build'
const LOOK_JOB = 'core-reports-current'
/** A job has 10 s, and one check of a definition can take more than 1 s on a slow server. */
const PART_MS = 4_000
/** Longer than a part and the start of the next one. A job that is lost holds the work this long. */
const HOLD_MS = 60_000

interface Build {
    hash: string
    /** The id of the first job of the work, which each part has. */
    run?: string
    /** The shipped reports up to this key are done. */
    ship?: string
    /** The shipped reports are done, and the saved reports up to this id. */
    check?: string
}

async function digestOf(text: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function buildHash() {
    const { sources, shipped } = providedReports()
    return digestOf(JSON.stringify([CHECK_VERSION, sources, shipped]))
}

/**
 * Starts the work when the packages give other reports or sources than at the last build. It does not wait for it: a
 * screen on the reports is live. Calls at one time give one job.
 */
export async function ensureReportsCurrent(): Promise<void> {
    const hash = await buildHash()
    if ((await kv.get(BUILT)) === hash) return
    await jobs.enqueue(BUILD_JOB, { hash } satisfies Build, { key: hash })
}

const keyOf = async (...parts: (string | number)[]) =>
    (await digestOf(parts.join(' '))).slice(0, 48)

/** Each part is a new job with new input: a run that starts again skips no write of another part. */
async function goOn(db: Db, next: Build) {
    const key = await keyOf('next', next.ship ?? '', next.check ?? '')
    await db.transaction(async () => void (await jobs.enqueue(BUILD_JOB, next)), { key })
}

async function build(payload: Build, jobId: string, db: Db) {
    const { hash, run = jobId, ship = '', check } = payload
    // The work of other server code, or a second job when the first one is done
    if (hash !== (await buildHash()) || (await kv.get(BUILT)) === hash) return
    const [{ firstManager, shipReports }, { checkSaved }, { reportSources }, { shippedParams }] =
        await Promise.all([
            import('@tinycld/core/server/internal/reports/shipped'),
            import('@tinycld/core/server/internal/reports/broken'),
            import('@tinycld/core/server/internal/reports/engine/sources'),
            import('@tinycld/core/server/internal/reports/shipped-check'),
        ])
    // With no owner and no admin there is nobody to own a report, and the next call tries again
    const owner = await firstManager(db)
    if (owner === null) return
    const holder = `${hash}.${run}`
    const held = await kv.get<string>(BUILDING)
    if (held !== null && held !== holder && held.startsWith(`${hash}.`)) return
    await kv.set(BUILDING, holder, { ttl: HOLD_MS })

    const { sources } = reportSources()
    const { shipped } = providedReports()
    const params = shippedParams(shipped)
    const end = Date.now() + PART_MS
    const isLate = () => Date.now() >= end

    if (check === undefined) {
        const reports = shipped
        const work = { db, owner, reports, sources, params, after: ship, isLate, keyOf }
        const next = await shipReports(work)
        if (next !== null) return goOn(db, { hash, run, ship: next })
        if (isLate()) return goOn(db, { hash, run, check: '' })
    }
    const { next } = await checkSaved({
        db,
        sources,
        params,
        after: check ?? '',
        isLate,
        writeOptions: async (id, version) => ({ key: await keyOf('mark', id, version) }),
    })
    if (next !== null) return goOn(db, { hash, run, check: next })
    // Last: a job that stops before this starts the work again
    await db.transaction(
        async () => {
            await kv.set(BUILT, hash)
            await kv.delete(BUILDING)
        },
        { key: await keyOf('done', hash) }
    )
}

jobs.define<Build>(BUILD_JOB, ({ payload, job, db }) => build(payload, job.id, db), { attempts: 5 })

// Also for a server that nobody opens the reports of: a scheduled report needs the shipped ones
jobs.define(LOOK_JOB, ensureReportsCurrent)
cron.schedule(LOOK_JOB, '* * * * *', LOOK_JOB)
