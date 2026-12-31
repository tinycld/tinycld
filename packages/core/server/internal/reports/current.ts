// The key `reports.build` in `kv` holds a hash of what the packages gave. While it is another one, a job ships their
// reports and then checks each saved one. The hook of a new build enqueues that job. A package has at most one build hook,
// and this is the one of core. The routes look too: a request can come before the hook ends, `ferrobase dev` has one
// build id for all code, and a first start has no owner or admin yet, so the first read after that ships the reports.
import { type Db, hooks, jobs, kv, log } from 'ferrobase:server'
import { buildHash, digestOf } from '@tinycld/core/server/internal/reports/build-hash'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'

const BUILT = 'reports.build'
/**
 * With the hash after it, the key of who does the work now: a large check takes more than a minute, and must not run two
 * times. The work of other server code holds nothing back.
 */
const BUILDING = 'reports.building.'
const BUILD_JOB = 'core-reports-build'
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

/**
 * Starts the work when the packages give other reports or sources than at the last build. It does not wait for it: a
 * screen on the reports is live. While a job does the work, calls start no other one.
 */
export async function ensureReportsCurrent(): Promise<void> {
    const hash = await buildHash()
    if ((await kv.get(BUILT)) === hash || (await kv.get(BUILDING + hash)) !== null) return
    await jobs.enqueue(BUILD_JOB, { hash } satisfies Build, { key: hash })
}

/** `ensureReportsCurrent` for a route: when it fails, the route still answers, and the next call tries again. */
export async function startReportsCurrent(): Promise<void> {
    try {
        await ensureReportsCurrent()
    } catch (error) {
        const message = 'the work on a new build did not start'
        log.warn('reports.current', message, { error: String(error) })
    }
}

const keyOf = async (...parts: (string | number)[]) =>
    (await digestOf(parts.join(' '))).slice(0, 48)

/** Each part is a new job with new input: a run that starts again skips no write of another part. */
async function goOn(db: Db, next: Build) {
    const key = await keyOf('next', next.ship ?? '', next.check ?? '')
    await db.transaction(async () => void (await jobs.enqueue(BUILD_JOB, next)), { key })
}

/**
 * Takes the work for this run, or keeps it for its next part. After some failed tries the hold ends before the next try,
 * and then another run can take the work and begin it again. Many jobs can start at one time after a new build,
 * and two of them at work compete for the writer until their transactions have no time left.
 */
async function claim(hash: string, run: string): Promise<boolean> {
    const key = BUILDING + hash
    const isFree = await kv.set(key, run, { ttl: HOLD_MS, ifAbsent: true })
    if (!isFree && (await kv.get(key)) !== run) return false
    // Another run can have ended the work after this job looked
    if ((await kv.get(BUILT)) === hash) {
        await kv.delete(key)
        return false
    }
    await kv.set(key, run, { ttl: HOLD_MS })
    return true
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
    if (!(await claim(hash, run))) return
    // This work changes marks. If it does not end, and the server code of the build before comes back, its hash must
    // not say that its marks are still there
    await kv.delete(BUILT)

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
        hash,
        after: check ?? '',
        isLate,
        writeOptions: async (step, id, version) => ({ key: await keyOf(step, id, version) }),
    })
    if (next !== null) return goOn(db, { hash, run, check: next })
    // Last: a job that stops before this starts the work again
    await db.transaction(
        async () => {
            await kv.set(BUILT, hash)
            await kv.delete(BUILDING + hash)
        },
        { key: await keyOf('done', hash) }
    )
}

jobs.define<Build>(BUILD_JOB, ({ payload, job, db }) => build(payload, job.id, db), { attempts: 5 })

// So the shipped reports are ready before the first person opens the reports. When the job fails each time, the next
// request of a reader starts it again
hooks.build(() => ensureReportsCurrent())
