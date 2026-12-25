// The rows of an export and what its writer needs before the first one, with the rights of the reader.
import type { RouteContext } from 'ferrobase:server'
import type { ReadDefinition } from '@tinycld/core/server/internal/reports/definition'
import type { Read } from '@tinycld/core/server/internal/reports/engine/read'
import { openReport, type ReportFile } from '@tinycld/core/server/internal/reports/engine/run/file'
import type { RunOptions } from '@tinycld/core/server/internal/reports/engine/run/run'
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { choiceLabels } from '@tinycld/core/server/internal/reports/export/labels'
import type { ExportReader } from '@tinycld/core/server/internal/reports/export/sheet'
import { factsOf } from '@tinycld/core/server/internal/reports/run-facts'
import type { ChoiceLabels } from '@tinycld/core/shared/internal/reports/params'

/** The most time of one statement that the server gives. */
const STATEMENT_MS = 30_000

export interface ExportInput {
    readonly definition: ReadDefinition
    readonly params: Readonly<Record<string, unknown>>
    readonly options: RunOptions & { readonly today: string }
    /** The file has at most this many rows. With more, `openExportRows` throws `PastRows`. */
    readonly mostRows: number
    /** For a file that names the choices of the params. */
    readonly labelsFor?: ExportReader
    /** Its end also ends the read, for a caller that did not get the rows. */
    readonly signal: AbortSignal
}

export interface ExportRows extends ReportFile {
    readonly labels: ReadonlyMap<string, ChoiceLabels>
    /** Ends the read. Call it one time, also when not all rows were taken. */
    close(): Promise<void>
}

async function openIn(reading: Read, input: ExportInput) {
    const { definition, params, options, mostRows, labelsFor, signal } = input
    const { spec, sources, reader } = definition
    const limits = { timeoutMs: STATEMENT_MS, signal }
    const file = await openReport(
        { spec, params, options, reader, reading, sources, limits, signal },
        mostRows
    )
    if (!labelsFor) return { file, labels: new Map<string, ChoiceLabels>() }
    const ask = { params, today: options.today, zone: options.zone }
    const facts = await factsOf(definition, ask, reading, limits)
    return { file, labels: await choiceLabels(facts, file.head.params, labelsFor) }
}

/** Opens the report. Its read stays open until `close`: the writer takes the rows after this function has ended. */
export async function openExportRows(
    { db }: Pick<RouteContext, 'db'>,
    input: ExportInput
): Promise<ExportRows> {
    const opened = Promise.withResolvers<Awaited<ReturnType<typeof openIn>>>()
    const finished = Promise.withResolvers<void>()
    input.signal.addEventListener('abort', () => finished.resolve(), { once: true })
    const reading = db.read(async read => {
        opened.resolve(await openIn(serverRead(read), input))
        await finished.promise
    })
    reading.catch(opened.reject)
    const { file, labels } = await opened.promise
    return {
        ...file,
        labels,
        async close() {
            finished.resolve()
            await reading
        },
    }
}
