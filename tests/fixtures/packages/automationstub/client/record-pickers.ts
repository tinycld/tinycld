import type { RecordPickers } from '@tinycld/core/client/lib/automation/record-pickers'

/** The rule builder names a gizmo by its title, and shows its twin below it. */
const pickers: RecordPickers = {
    'automationstub/gizmos': {
        orderBy: 'title',
        name: ({ title }) => String(title ?? ''),
        search: 'title',
        within: 'twin',
        detail: (_gizmo, twin) => (twin ? `Twin of ${String(twin.title)}` : ''),
    },
}

export default pickers
