// The values of a record in a test and in the history. Pure functions.

import { isRecord } from '@tinycld/core/client/lib/errors'
import type { CatalogField } from '@tinycld/core/shared/internal/lib/automation/api'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'

export interface RecordValue {
    key: string
    label: string
    text: string
}

// The form of `newId`: a ULID
const RECORD_ID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/

const isRecordId = (value: unknown) => typeof value === 'string' && RECORD_ID.test(value)

/**
 * The stored value of a condition whose field nothing describes, such as one of a removed package. It can be the id of a
 * record, which no person must read.
 */
export const storedValueText = (value: unknown) =>
    isRecordId(value) ? 'Unknown record' : String(value)

/** The values that name a record in one line. */
const MAX_VALUES = 2

/** One match of a test of a rule. Never the id of the record, which no person can read. */
export function matchLine(summary: unknown, fields: CatalogField[]): string {
    const values = recordValues(summary, fields).slice(0, MAX_VALUES)
    return values.map(({ text }) => text).join(' · ') || 'Unknown record'
}

function textOf(value: unknown, type: CatalogField['type'] | undefined): string {
    if (type === undefined && isRecordId(value)) return ''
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
