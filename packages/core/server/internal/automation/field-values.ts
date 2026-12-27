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
import { isReadTooLarge } from '@tinycld/core/server/internal/automation/error-kind'
import { BYTES_OF_CHARACTER, sizeOfRow } from '@tinycld/core/server/internal/automation/memory-cost'
import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import { type OfOwner, readAsOwner } from '@tinycld/core/server/internal/automation/owner-reads'
import type { ActionContext, Row } from '@tinycld/core/server/internal/automation/parts'
import { shortText } from '@tinycld/core/server/internal/automation/run-bounds'
import {
    type CutField,
    type PlannedField,
    startOf,
} from '@tinycld/core/server/internal/automation/runs'

/**
 * The bytes in memory of the texts that one step gets, as JSON: each text that takes the place of a placeholder, and each
 * long text that it reads from the row. An action makes copies of them, such as the body of a webhook, and a job has
 * 16 MiB. Measured at `c3f57962b` on a Mac: the steps of `long-text.test.ts`, with texts at this bound, pass with 13 MiB
 * for a call, and end with `out_of_memory` with 12.
 *
 * Each character counts two bytes, also a Latin one: all params of an action go into one JSON text, and one character
 * that is not Latin gives two bytes to each other one in it. So the bound is 1,000,000 characters.
 *
 * A step that reads a full text holds the full row, so the fields that the action does not use count too.
 */
export const MAX_STEP_TEXT = 2_000_000

/** Only for short texts, beside the bound: a long text in one param must not take the place of a name in the next one. */
const ROOM_OF_SHORT = 50_000

const SLICE = 64 * 1024

/**
 * A control character has six characters in JSON. It counts in slices, because the JSON of the full text could fill the
 * memory.
 */
function bytesAsJson(text: string) {
    let characters = 0
    for (let from = 0; from < text.length; from += SLICE) {
        characters += JSON.stringify(text.slice(from, from + SLICE)).length - 2
    }
    return BYTES_OF_CHARACTER * characters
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

interface TextUse {
    /** The number of placeholders. */
    copies?: number
    /** The escapes that the value needs in its param. */
    makeSafe?: (value: string) => string
    /** False for a param that gets only the start of a long text. */
    hasFull?: boolean
}

interface FieldsOfStep extends OfOwner {
    trigger: { ref: string }
    fields: readonly PlannedField[] | null
    /** The `sizeOfRow` of what `readRecord` gives, at the event. */
    rowSize: number
}

/**
 * Reads the values of the fields, each related record one time. `readRecord` gives the record as it is now, as the rule
 * may see it now. It runs one time at most, and only when an action uses a text that is cut in the plan, and this text
 * and the row have room.
 */
export function fieldValues(step: FieldsOfStep, readRecord: () => Promise<Row | null>) {
    const { trigger, fields, rowSize } = step
    const found = findTrigger(trigger.ref)
    const names = new Map<string, Promise<string | null>>()
    let current: Promise<Row | null> | undefined

    let room = MAX_STEP_TEXT
    let roomOfShort = ROOM_OF_SHORT
    function hasTaken(cost: number, isShort = false) {
        if (cost <= room) room -= cost
        else if (isShort && cost <= roomOfShort) roomOfShort -= cost
        else return false
        return true
    }
    /** The long texts that the step has in full. */
    const given = new Set<string>()
    /** The bytes of the row, without the texts in `given`. They take room only when the step has read the row. */
    let unused = rowSize
    let isRead = false

    /** The part of `unused` that is this text: a text of the row counts by its use, and not a second time. */
    const ownPart = ({ key, length }: CutField) =>
        given.has(key) ? 0 : Math.min(unused, BYTES_OF_CHARACTER * length)
    const roomOfFull = (field: CutField) => room - (isRead ? 0 : unused) + ownPart(field)

    async function readRow() {
        const row = await readRecord()
        // The row of now: another write can have made it larger
        unused = row === null ? 0 : sizeOfRow(row)
        room -= unused
        isRead = true
        return row
    }

    /** All of a cut text. Null when it has no room, or when the row does not have the text of the event any more. */
    async function fullText(field: CutField, copies: number): Promise<string | null> {
        const { key, value, length } = field
        // Before the read: a text that is too large in any case needs no memory
        if (copies * BYTES_OF_CHARACTER * length > roomOfFull(field)) return null
        current ??= readRow()
        const now = (await current)?.[key]
        const isOfEvent = typeof now === 'string' && now.length === length && now.startsWith(value)
        return isOfEvent ? now : null
    }
    function hasTakenFull(field: CutField, cost: number) {
        if (cost > roomOfFull(field)) return false
        const own = ownPart(field)
        unused -= own
        room += own - cost
        given.add(field.key)
        return true
    }

    /**
     * For the row and for the body of a webhook, which share the text that the step has already. For a cut text, all of
     * it when the step has room for it, and else its start.
     */
    async function sharedValue(field: PlannedField): Promise<unknown> {
        if (!field.cut) return field.value
        const isGiven = given.has(field.key)
        const text = await fullText(field, isGiven ? 0 : 1)
        const hasRoom = text !== null && (isGiven || hasTakenFull(field, bytesAsJson(text)))
        return hasRoom ? text : startOf(field)
    }

    /**
     * The largest text that fits with all its copies: the full one, the start of the plan, or a short one. Another
     * person can choose the value, and a step with too little memory counts as a failure of the rule.
     */
    async function fittedText(
        field: PlannedField,
        { copies = 1, makeSafe = text => text, hasFull = true }: TextUse
    ): Promise<string> {
        const costOf = (text: string) => copies * bytesAsJson(text)
        const full = field.cut && hasFull ? await fullText(field, copies) : null
        // First without the escapes, which make a text longer
        if (field.cut && full !== null && costOf(full) <= roomOfFull(field)) {
            const escaped = makeSafe(full)
            if (hasTakenFull(field, costOf(escaped))) return escaped
        }
        const known = field.cut ? startOf(field) : await plainText(field)
        const short = shortText(known)
        for (const text of [known, short]) {
            const isShort = text === short
            if (!isShort && costOf(text) > room) continue
            const escaped = makeSafe(text)
            if (hasTaken(costOf(escaped), isShort)) return escaped
        }
        return makeSafe('…')
    }

    /** Null for a record that is gone, that the owner of the rule may not see, or that is too large to read. */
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
            const record: Row | null = await reader
                .get(shape.target as Address, id)
                .catch((error: unknown) => {
                    // Another person can choose the size of this record, and the action can go on with no name
                    if (isReadTooLarge(error)) return null
                    throw error
                })
            return record && (await nameOf(shape.target, record, owner))
        })
    }

    async function cellOf(field: PlannedField): Promise<Cell> {
        const { key, type } = field
        const value = await sharedValue(field)
        if (value === null || value === undefined || value === '') return null
        if (type === 'relation') return (await relatedName(key, String(value))) || null
        if (typeof value === 'number' || typeof value === 'boolean') return value
        return Array.isArray(value) ? value.join(', ') : String(value)
    }

    async function plainText(field: PlannedField): Promise<string> {
        const value = await cellOf(field)
        if (field.type === 'date' && typeof value === 'number') return dateText(value)
        return value === null ? '' : String(value)
    }

    return {
        /** By key, as they are in the record. */
        async all(): Promise<Record<string, unknown>> {
            const values: [string, unknown][] = []
            for (const field of fields ?? []) values.push([field.key, await sharedValue(field)])
            return Object.fromEntries(values)
        },
        async row() {
            const cells: { label: string; type: PlannedField['type']; value: Cell }[] = []
            for (const field of fields ?? []) {
                cells.push({ label: field.label, type: field.type, value: await cellOf(field) })
            }
            return cells
        },
        /** The text for a placeholder, with its escapes. It is empty for a field that the rule does not see. */
        async text(key: string, use: TextUse = {}): Promise<string> {
            const field = fields?.find(candidate => candidate.key === key)
            return field === undefined ? '' : await fittedText(field, use)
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
