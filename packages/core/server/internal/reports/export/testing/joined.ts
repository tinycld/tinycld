import type { ResultRow } from '@tinycld/core/shared/internal/reports/types'
import type { ExportWriter } from '../sheet'

/** The whole file of a writer that takes these batches. */
export function joined(
    writer: ExportWriter,
    batches: readonly (readonly ResultRow[])[]
): Uint8Array {
    const parts = [...batches.map(batch => writer.write(batch)), writer.finish()]
    return Buffer.concat(parts)
}
