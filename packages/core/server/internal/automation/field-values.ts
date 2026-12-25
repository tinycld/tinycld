// The values of the trigger record as a person reads them: in a text of a rule, and in a row of a table. The plan has
// only the fields that the rule may see.

import type { Address, ReadDb } from 'ferrobase:server'
import {
    fieldOf,
    NAME_FIELDS,
    ownValue,
    packageOf,
} from '@tinycld/core/server/internal/automation/checks'
import { allEntries, findTrigger } from '@tinycld/core/server/internal/automation/entries'
import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import { type OfOwner, readAsOwner } from '@tinycld/core/server/internal/automation/owner-reads'
import type { ActionContext, Row } from '@tinycld/core/server/internal/automation/parts'
import type { PlannedField } from '@tinycld/core/server/internal/automation/runs'

type Cell = Awaited<ReturnType<ActionContext['row']>>[number]['value']

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** The name of a record that `reader` gave. `reader` has the rules of the owner of the rule. */
async function nameOf(address: string, record: Row, owner: Actor): Promise<string> {
    const entry = allEntries().find(({ pkg }) => pkg === packageOf(address))
    const give = ownValue(entry?.parts.recordLabels, address)
    // The objects of the package that has the collection: another one may not reach what the name needs
    if (entry && give) return await give(record, { db: entry.parts.server.db.as(owner) })
    return NAME_FIELDS.map(key => record[key]).find(isText) ?? record.id
}

interface FieldsOfStep extends OfOwner {
    trigger: { ref: string }
    fields: readonly PlannedField[] | null
}

/** Reads the values of the fields, each related record one time. */
export function fieldValues(step: FieldsOfStep) {
    const { trigger, fields } = step
    const found = findTrigger(trigger.ref)
    const names = new Map<string, Promise<string | null>>()

    /** Null for a record that is gone, or that the owner of the rule may not see. */
    function relatedName(key: string, id: string) {
        const known = names.get(key)
        if (known !== undefined) return known
        const name = readName(key, id)
        names.set(key, name)
        return name
    }
    async function readName(key: string, id: string) {
        if (found === undefined || !('collection' in found.trigger)) return null
        const { schema, server } = found.entry.parts
        const shape = fieldOf(schema, found.trigger.collection, key)
        // A value that is no field of the record does not say of which collection it is
        if (shape?.type !== 'relation') return null
        return await readAsOwner(step, async owner => {
            const reader: ReadDb = server.db.as(owner)
            const record: Row | null = await reader.get(shape.target as Address, id)
            return record && (await nameOf(shape.target, record, owner))
        })
    }

    async function cellOf({ key, type, value }: PlannedField): Promise<Cell> {
        if (value === null || value === undefined || value === '') return null
        if (type === 'relation') return (await relatedName(key, String(value))) || null
        if (typeof value === 'number' || typeof value === 'boolean') return value
        return Array.isArray(value) ? value.join(', ') : String(value)
    }

    return {
        async row() {
            const cells: { label: string; type: PlannedField['type']; value: Cell }[] = []
            for (const field of fields ?? []) {
                cells.push({ label: field.label, type: field.type, value: await cellOf(field) })
            }
            return cells
        },
        /** The text for a placeholder. It is empty for a field that the rule does not see. */
        async text(key: string): Promise<string> {
            const field = fields?.find(candidate => candidate.key === key)
            const value = field === undefined ? null : await cellOf(field)
            if (field?.type === 'date' && typeof value === 'number') return dateText(value)
            return value === null ? '' : String(value)
        },
    }
}

/** A form that `dateOf` reads. A day with no time is its midnight in UTC. */
function dateText(time: number): string {
    const date = new Date(time)
    if (Number.isNaN(date.getTime())) return ''
    return date.toISOString().replace('T00:00:00.000Z', '').replace('.000Z', 'Z')
}

/** The keys of the fields of the trigger that hold markdown. */
export function markdownFields(ref: string): ReadonlySet<string> {
    const trigger = findTrigger(ref)?.trigger
    const fields = trigger && 'collection' in trigger ? (trigger.fields ?? []) : []
    return new Set(
        fields.flatMap(field => (typeof field === 'object' && field.markdown ? [field.key] : []))
    )
}
