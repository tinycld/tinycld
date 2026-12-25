import type {
    ReportSource,
    ShippedReport,
} from '@tinycld/core/server/internal/reports/source-types'

// Each start of the server code makes the same lists, so they are no state that one call leaves for the next. The server
// loads this file for each call that needs a new runtime, so it checks only the key. `engine/sources` checks the rest.
const sources = new Map<string, ReportSource>()
const shipped = new Map<string, ShippedReport>()
let isLoaded = false

const KEY = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/

function add<T extends { key: string }>(list: Map<string, T>, kind: string, entry: T): void {
    const name = `the ${kind} ${JSON.stringify(entry.key)}`
    if (isLoaded) throw new Error(`reports: give ${name} while the server code loads`)
    if (!KEY.test(entry.key)) throw new Error(`reports: the key of ${name} is not <package>.<name>`)
    if (list.has(entry.key)) throw new Error(`reports: ${name} is registered`)
    list.set(entry.key, entry)
}

export const addSource = (source: ReportSource) => add(sources, 'source', source)

/** Adds a report that comes with a package. */
export const addShippedReport = (report: ShippedReport) => add(shipped, 'report', report)

/**
 * The keys of the sources until now. For `scripts/report-sources.mjs`, which loads one package after the other: here
 * nobody can see which package gives a source. It does not end the registration.
 */
export const sourceKeys = () => [...sources.keys()]

/**
 * What all packages gave. Call it only in a function, a hook or a job. It ends the registration, so a call at the top of a
 * file makes the registration of the next package fail.
 */
export function providedReports() {
    isLoaded = true
    return { sources: [...sources.values()], shipped: [...shipped.values()] }
}
