import type { RecordPickers } from '@tinycld/core/client/lib/automation/record-pickers'

/** The rule builder names a gizmo by its title. */
const pickers: RecordPickers = {
    'automationstub/gizmos': { orderBy: 'title', name: ({ title }) => String(title ?? '') },
}

export default pickers
