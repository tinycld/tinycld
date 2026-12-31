import type { Notice, ResultRow } from '@tinycld/core/shared/internal/reports/types'
import type { ExportWriter } from '../sheet'

type Rows = [batches: readonly (readonly ResultRow[])[], notices?: readonly Notice[]]

/** Each part of a writer that takes these batches. */
export const partsOf = <Part>(writer: ExportWriter<Part>, ...[batches, notices = []]: Rows) => [
    ...batches.flatMap(batch => [...writer.write(batch)]),
    writer.finish(notices),
]

/** The whole file of a writer that takes these batches. */
export const joined = (writer: ExportWriter, ...rows: Rows): Uint8Array =>
    Buffer.concat(partsOf(writer, ...rows))
