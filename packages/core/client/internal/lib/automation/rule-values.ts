// The values of a record in a test and in the history. Pure functions.

import { isRecord } from '@tinycld/core/client/lib/errors'
import type { CatalogField } from '@tinycld/core/shared/internal/lib/automation/api'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'

export interface RecordValue {
    key: string
    label: string
    text: string
}

function textOf(value: unknown, type: CatalogField['type'] | undefined): string {
    if (typeof value === 'boolean') return value ? 'yes' : 'no'
    if (type === 'date' && typeof value === 'number') return formatDate(value)
    if (Array.isArray(value)) return value.map(String).join(', ')
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/**
 * The values that `summary` has for the fields of the trigger, in their order, and then the others. An empty value and a
 * relation, whose value is an id, are left out.
 */
export function recordValues(summary: unknown, fields: readonly CatalogField[]): RecordValue[] {
    if (!isRecord(summary)) return []
    const known = new Map(fields.map(field => [field.key, field]))
    const others = Object.keys(summary).filter(key => !known.has(key))
    return [...known.keys(), ...others].flatMap(key => {
        const field = known.get(key)
        const text = field?.type === 'relation' ? '' : textOf(summary[key], field?.type)
        if (text === '') return []
        // The answer of a web form that has no field for it now
        return [{ key, label: field?.label ?? key.replace(/^fields\./, ''), text }]
    })
}
