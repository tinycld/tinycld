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
import type { ActionContext, Row } from '@tinycld/core/server/internal/automation/parts'
import { type PlannedField, startOf } from '@tinycld/core/server/internal/automation/runs'

/**
 * The bytes in memory of all the long texts that one step gets in full, as JSON. An action makes copies of them, such as
 * the body of a webhook, and a job has 16 MiB. The step ended with `out_of_memory` with these texts, at `6fcd7676`:
 * - Latin: 3.4 million characters in a webhook, and 2.6 million in a notification;
 * - not Latin, or Latin with one other character: 1 million, and 840,000 to 890,000;
 * - Latin, when another field of the webhook is not Latin: 1.5 million. This is the smallest distance from the bound.
 *
 * It can rise when Ferrobase has G118 and G123.
 */
export const MAX_STEP_TEXT = 1_250_000

const SLICE = 64 * 1024

/**
 * The engine keeps a text with one byte for each character only while all of them are Latin-1. A control character has six
 * characters in JSON. It counts in slices, because the JSON of the full text could fill the memory.
 */
function bytesAsJson(text: string) {
    let characters = 0
    for (let from = 0; from < text.length; from += SLICE) {
        characters += JSON.stringify(text.slice(from, from + SLICE)).length - 2
    }
    return (/[\u0100-\uffff]/.test(text) ? 2 : 1) * characters
}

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

interface FieldsOfStep {
    trigger: { ref: string }
    owner: Actor
    fields: readonly PlannedField[] | null
}

/**
 * Reads the values of the fields, each related record one time. `readRecord` gives the record as it is now, as the rule
 * may see it now. It runs one time at most, and only when an action uses a text that is cut in the plan.
 */
export function fieldValues(
    { trigger, owner, fields }: FieldsOfStep,
    readRecord: () => Promise<Row | null>
) {
    const found = findTrigger(trigger.ref)
    const names = new Map<string, Promise<string | null>>()
    let current: Promise<Row | null> | undefined

    let room = MAX_STEP_TEXT
    const given = new Set<string>()
    /** Each placeholder makes a copy. The row and the body of a webhook share the text that the step has already. */
    const usesOf = (key: string, copies: number) => copies || (given.has(key) ? 0 : 1)

    /**
     * For a cut text, all of it when the row still has the text of the event and the step has room for it, and else its
     * start.
     */
    async function fullValue(field: PlannedField, copies = 0): Promise<unknown> {
        if (!field.cut) return field.value
        const { key, length } = field
        // Before the read: a text that is too large in any case needs no memory
        if (usesOf(key, copies) * length > room) return startOf(field)
        current ??= readRecord()
        const now = (await current)?.[key]
        const isOfEvent =
            typeof now === 'string' && now.length === length && now.startsWith(field.value)
        if (!isOfEvent) return startOf(field)
        const cost = usesOf(key, copies) * bytesAsJson(now)
        if (cost > room) return startOf(field)
        room -= cost
        given.add(key)
        return now
    }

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
        const reader: ReadDb = server.db.as(owner)
        const record: Row | null = await reader.get(shape.target as Address, id)
        return record && (await nameOf(shape.target, record, owner))
    }

    async function cellOf(field: PlannedField, copies?: number): Promise<Cell> {
        const { key, type } = field
        const value = await fullValue(field, copies)
        if (value === null || value === undefined || value === '') return null
        if (type === 'relation') return (await relatedName(key, String(value))) || null
        if (typeof value === 'number' || typeof value === 'boolean') return value
        return Array.isArray(value) ? value.join(', ') : String(value)
    }

    return {
        /** By key, as they are in the record. */
        async all(): Promise<Record<string, unknown>> {
            const values: [string, unknown][] = []
            for (const field of fields ?? []) values.push([field.key, await fullValue(field)])
            return Object.fromEntries(values)
        },
        async row() {
            const cells: { label: string; type: PlannedField['type']; value: Cell }[] = []
            for (const field of fields ?? []) {
                cells.push({ label: field.label, type: field.type, value: await cellOf(field) })
            }
            return cells
        },
        /**
         * The text for `copies` placeholders. It is empty for a field that the rule does not see. `Infinity` gives only
         * the start of a long text.
         */
        async text(key: string, copies = 1): Promise<string> {
            const field = fields?.find(candidate => candidate.key === key)
            const value = field === undefined ? null : await cellOf(field, copies)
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
