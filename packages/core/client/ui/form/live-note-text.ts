import type { FieldNotes } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { rowsOf } from '@tinycld/core/shared/internal/lib/forms/sent-changes'
import type { HostTableColumn, SelectOption } from '@tinycld/core/shared/lib/forms/definition'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'

const CHANGED_TO = 'Another person changed this to '

// A long text at once would push the form away, and a screen reader would read all of it while the user types
const MAX_VALUE_LENGTH = 60

const isBlank = (value: unknown) =>
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)

/** The value as its control shows it. Undefined when this file cannot name it (a person, a file, a formatted text). */
function shownValue(
    kind: string,
    value: unknown,
    options: readonly SelectOption[]
): string | undefined {
    switch (kind) {
        case 'text':
        case 'textarea':
        case 'number':
            return String(value)
        case 'date':
            return String(value).replace('T', ' ')
        case 'toggle':
            return value ? 'on' : 'off'
        case 'select': {
            const chosen = Array.isArray(value) ? value : [value]
            return chosen.map(v => options.find(o => o.value === v)?.label ?? String(v)).join(', ')
        }
        case 'user': {
            // The names come from the caller. An id is never shown
            if (options.length === 0) return undefined
            const chosen = Array.isArray(value) ? value : [value]
            return chosen
                .map(v => options.find(o => o.value === v)?.label ?? 'Unknown person')
                .join(', ')
        }
        default:
            return undefined
    }
}

function otherValueText(
    kind: string,
    mine: unknown,
    theirs: unknown,
    options: readonly SelectOption[] = []
): string | undefined {
    if (sameValue(mine, theirs) || (isBlank(mine) && isBlank(theirs))) return undefined
    if (isBlank(theirs)) return 'Another person cleared this.'
    const shown = shownValue(kind, theirs, options)
    if (shown === undefined) return 'Another person changed this.'
    return `${CHANGED_TO}${shown}`
}

/** The text with a long value cut. The note shows all of it when the user asks. */
export function shortNote(text: string): string {
    const limit = CHANGED_TO.length + MAX_VALUE_LENGTH
    return text.startsWith(CHANGED_TO) && text.length > limit ? `${text.slice(0, limit)}…` : text
}

/** The text under a cell that the user and another person changed. */
export function cellNoteText(
    column: HostTableColumn,
    mine: unknown,
    theirs: unknown,
    /** The names of the persons of a column of the kind `user`. */
    persons?: readonly SelectOption[]
) {
    // Only the component knows what its value means: it can be an id
    const kind = column.component ? 'custom' : column.kind
    const options = column.kind === 'select' ? column.options : persons
    return otherValueText(kind, mine, theirs, options)
}

/** The text of a row: another person removed it, or changed a cell of it that `drawn` lacks. */
export function rowNoteText(
    notes: FieldNotes | undefined,
    row: TableRow,
    drawn: readonly HostTableColumn[]
): string | undefined {
    if (!notes) return undefined
    if (notes.goneRows.includes(row.id))
        return 'Another person removed this line. A save adds it again.'
    const changed = Object.entries(notes.cells[row.id] ?? {})
    const isUnseen = changed.some(
        ([cell, theirs]) => !drawn.some(c => c.key === cell) && !sameValue(row[cell], theirs)
    )
    return isUnseen ? 'Another person changed this line.' : undefined
}

/**
 * The text of a whole field. `kind` is `table` only for a table that core draws: it shows the notes of its lines
 * itself, so this tells only of the lines that are gone from it.
 */
export function fieldNoteText(
    kind: string,
    notes: FieldNotes,
    mine: unknown,
    options?: readonly SelectOption[]
): string | undefined {
    if (notes.theirs) return otherValueText(kind, mine, notes.theirs.value, options)
    const present = new Set(rowsOf(mine)?.map(row => row.id))
    const changed = Object.keys(notes.cells)
    if (changed.some(id => !present.has(id)))
        return 'Another person changed a line that you removed.'
    if (kind === 'table') return undefined
    if (notes.goneRows.some(id => present.has(id)))
        return 'Another person removed a line that you changed. A save adds it again.'
    return changed.length > 0 ? 'Another person changed a line that you changed.' : undefined
}
