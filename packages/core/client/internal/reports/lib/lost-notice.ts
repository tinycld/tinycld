// What an open builder of a saved report lost since it opened. It stays open with its draft, and says this above it.
import type { RecordState } from '../hooks/use-report-record'

const KEEP = 'Your changes are kept here. “Save as…” puts them in a new report.'

export function lostNotice(input: {
    state: RecordState
    isClosed: boolean
    canEdit: boolean
    isReadable: boolean
}): string | null {
    if (input.state === 'loading') return null
    if (input.state === 'error') return `This report cannot be loaded now. ${KEEP}`
    if (input.state === 'missing' || input.isClosed)
        return `You cannot open this report any more. ${KEEP}`
    if (!input.canEdit) return `You can no longer edit this report. ${KEEP}`
    return input.isReadable ? null : `This report cannot be read any more. ${KEEP}`
}
