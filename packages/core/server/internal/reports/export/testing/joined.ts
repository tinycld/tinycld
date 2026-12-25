import type { Notice, ResultRow } from '@tinycld/core/shared/internal/reports/types'
import type { ExportWriter } from '../sheet'

/** The whole file of a writer that takes these batches. */
export function joined(
    writer: ExportWriter,
    batches: readonly (readonly ResultRow[])[],
    notices: readonly Notice[] = []
): Uint8Array {
    const parts = [...batches.flatMap(batch => [...writer.write(batch)]), writer.finish(notices)]
    return Buffer.concat(parts)
}
