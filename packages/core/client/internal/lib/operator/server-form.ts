// A form of settings of the server: what each input shows, and the writes that a save makes. Each write applies at once
// and the server checks it with the stored values of its section, so the order of the writes counts.
import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    cronOf,
    type Schedule,
    scheduleOf,
} from '@tinycld/core/client/internal/lib/operator/backup-schedule'
import { NECESSARY_TEXT } from '@tinycld/core/client/internal/lib/operator/setting-errors'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

export type FormValue = string | boolean
export type FormValues = Record<string, FormValue>

export interface Option {
    value: string
    label: string
}

interface FieldBase {
    /** The name of the input. A key has dots, which a form reads as a path. */
    name: string
    key: string
    label: string
    hint?: string
    /**
     * Keys that the server checks together with this one. With one of them in the same save,
     * the server cannot check this value before the writes.
     */
    pairedWith?: readonly string[]
}

export type ServerField = FieldBase &
    (
        | { kind: 'text' | 'number' | 'secret'; rule: z.ZodType<string, string> }
        | {
              kind: 'choice'
              options: readonly Option[]
              /** The value in use when none is stored. */
              fallback: string
              /** The value that turns something on. It needs other values, so it goes last. */
              onValue?: string
              /** A higher number goes later among the values. */
              order?: Readonly<Record<string, number>>
          }
        /** A choice of two values. `isPlain` is for one that needs no other value when it is on. */
        | {
              kind: 'switch'
              on: string | boolean
              off: string | boolean
              isPlain?: boolean
              /** By the value that is written; a higher number goes later among the values. */
              order?: Readonly<Record<string, number>>
          }
        /** The hours of a backup: a cron text with inputs for how often, a time and a day. */
        | { kind: 'schedule'; timeName: string; dayName: string }
    )

/** The inputs of one field. */
const namesOf = (field: ServerField) =>
    field.kind === 'schedule' ? [field.name, field.timeName, field.dayName] : [field.name]

export interface PlannedWrite {
    name: string
    key: string
    label: string
    action: 'set' | 'remove' | 'secret'
    value?: unknown
    /** False for a value that the server cannot check before the writes before it. */
    isCheckable: boolean
}

/**
 * The value that the server has, which for a value that waits for a restart is not the one in use. Undefined while no
 * value is stored and none comes from the configuration.
 */
export function storedValueOf(entry: OperatorSetting | undefined): unknown {
    if (entry === undefined) return undefined
    if (entry.lock !== null) return entry.value
    // Also a row that the last start left out: the server checks each write with it. A user who
    // cannot change it sees the value in use
    if (entry.stored)
        return entry.stored.ignored && !entry.writable ? entry.value : entry.stored.value
    // The source is the one of the start: a value that was removed since then
    if (entry.source === 'database' || entry.source === 'default') return undefined
    return entry.value
}

/** What a choice and a switch show with no stored value: the default of the server. */
function shownValue(entry: OperatorSetting | undefined): unknown {
    return storedValueOf(entry) ?? (entry?.source === 'default' ? entry.value : undefined)
}

function inputValue(field: ServerField, value: unknown): FormValue {
    if (field.kind === 'secret') return ''
    if (field.kind === 'switch') return value === field.on
    if (field.kind === 'choice') return typeof value === 'string' ? value : field.fallback
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/** Undefined is "no stored value". */
function serverValue(field: ServerField, value: FormValue): unknown {
    if (field.kind === 'switch') return value === true ? field.on : field.off
    const text = String(value).trim()
    if (field.kind === 'secret') return String(value)
    if (field.kind === 'choice') return text
    if (text === '') return undefined
    return field.kind === 'number' ? Number(text) : text
}

export function formValuesOf(
    fields: readonly ServerField[],
    entries: readonly OperatorSetting[]
): FormValues {
    const values: FormValues = {}
    for (const field of fields) {
        const entry = entries.find(({ key }) => key === field.key)
        if (field.kind === 'schedule') {
            const { frequency, time, day } = scheduleOf(storedValueOf(entry) ?? shownValue(entry))
            Object.assign(values, {
                [field.name]: frequency,
                [field.timeName]: time,
                [field.dayName]: day,
            })
            continue
        }
        const isInput = field.kind === 'text' || field.kind === 'number'
        values[field.name] = inputValue(field, isInput ? storedValueOf(entry) : shownValue(entry))
    }
    return values
}

/** A rule across inputs, for the values as the form has them. */
export type FormCheck = (
    values: FormValues,
    refuse: (name: string, message: string) => void
) => void

/**
 * Only a value that the user changed is checked: one that was set elsewhere must not stop the save of another. The
 * server checks each write again.
 */
export function serverFormSchema(
    fields: readonly ServerField[],
    stored: FormValues,
    check?: FormCheck
) {
    const shape = Object.fromEntries(
        fields.flatMap(namesOf).map(name => [name, z.union([z.string(), z.boolean()])])
    )
    return z.object(shape).superRefine((values, context) => {
        const refuse = (name: string, message: string) =>
            context.addIssue({ code: 'custom', path: [name], message })
        for (const field of fields) {
            const value = values[field.name]
            if (!('rule' in field) || value === stored[field.name]) continue
            const message = field.rule.safeParse(value).error?.issues[0]?.message
            if (message) refuse(field.name, message)
        }
        check?.(values as FormValues, refuse)
    })
}

/** The inputs of the secrets. `missing` names those that the values need and the server lacks. */
export function secretFormSchema(missing: readonly string[]) {
    return z
        .record(z.string(), z.union([z.string(), z.boolean()]))
        .superRefine((values, context) => {
            for (const name of missing) {
                if (values[name]) continue
                context.addIssue({ code: 'custom', path: [name], message: NECESSARY_TEXT })
            }
        })
}

const SECRET_RANK = 1
const VALUE_RANK = 2
const OFF_RANK = 0
const ON_RANK = 3

const onValueOf = (field: ServerField) => {
    if (field.kind === 'switch') return field.isPlain ? undefined : field.on
    return field.kind === 'choice' ? field.onValue : undefined
}

/** The hours as the server has them after this save. A cron text of another form stays as it is. */
function nextSchedule(
    field: Extract<ServerField, { kind: 'schedule' }>,
    entry: OperatorSetting,
    changes: FormValues
) {
    const values = { ...formValuesOf([field], [entry]), ...changes }
    const frequency = values[field.name] as Schedule['frequency']
    if (frequency === 'other') return storedValueOf(entry)
    const time = String(values[field.timeName])
    return cronOf({ frequency, time, day: String(values[field.dayName]) })
}

function writeOf(field: ServerField, entry: OperatorSetting, changes: FormValues) {
    const value = changes[field.name] ?? ''
    const next =
        field.kind === 'schedule' ? nextSchedule(field, entry, changes) : serverValue(field, value)
    const base = { name: field.name, key: field.key, label: field.label, isCheckable: false }
    if (field.kind === 'secret') {
        return next === '' ? undefined : { ...base, action: 'secret' as const, value: next }
    }
    const current = storedValueOf(entry)
    if (next === current) return undefined
    // The default is not written over nothing
    if (current === undefined && field.kind !== 'schedule') {
        const shown = inputValue(field, shownValue(entry))
        if (next === serverValue(field, shown)) return undefined
    }
    if (next !== undefined) return { ...base, action: 'set' as const, value: next }
    return entry.stored ? { ...base, action: 'remove' as const } : undefined
}

function placeOf(field: ServerField, write: PlannedWrite): [number, number] {
    if (write.action === 'secret') return [SECRET_RANK, 0]
    // With hours, the server needs each value of the target and its key: they stop first and start last
    if (field.kind === 'schedule') {
        return write.action === 'remove' ? [OFF_RANK, -1] : [ON_RANK, 1]
    }
    const onValue = onValueOf(field)
    // What turns something off goes first: the server then does not need the values that the save removes
    if (onValue !== undefined) return [write.value === onValue ? ON_RANK : OFF_RANK, 0]
    const isOrdered = field.kind === 'choice' || field.kind === 'switch'
    const order = isOrdered ? field.order?.[String(write.value)] : undefined
    return [VALUE_RANK, order ?? 0]
}

/** The writes of the changes of the user that differ from the server, in the order that they must go out. */
export function planWrites(
    fields: readonly ServerField[],
    entries: readonly OperatorSetting[],
    changes: FormValues
): PlannedWrite[] {
    const planned = fields.flatMap(field => {
        const entry = entries.find(({ key }) => key === field.key)
        const isChanged = namesOf(field).some(name => Object.hasOwn(changes, name))
        if (!entry?.writable || !isChanged) return []
        const write = writeOf(field, entry, changes)
        return write ? [{ field, write, place: placeOf(field, write) }] : []
    })
    planned.sort((a, b) => a.place[0] - b.place[0] || a.place[1] - b.place[1])
    const keys = new Set(planned.map(({ write }) => write.key))
    return planned.map(({ field, write }) => ({
        ...write,
        isCheckable:
            write.action === 'set' &&
            field.kind !== 'schedule' &&
            onValueOf(field) === undefined &&
            !field.pairedWith?.some(key => keys.has(key)),
    }))
}

/** The changes of the user that a save leaves out, since the app cannot change their keys now. */
export function droppedChanges(
    fields: readonly ServerField[],
    entries: readonly OperatorSetting[],
    changes: FormValues
): string[] {
    return fields
        .filter(field => {
            if (!namesOf(field).some(name => Object.hasOwn(changes, name))) return false
            const entry = entries.find(({ key }) => key === field.key)
            if (entry?.writable) return false
            return !entry || writeOf(field, entry, changes) !== undefined
        })
        .map(field => field.label)
}

/** What must go before what, when values go away: the hours, what turns something on, the rest. */
const removalRank = (field: ServerField) => {
    if (field.kind === 'schedule') return 0
    return onValueOf(field) === undefined ? 2 : 1
}

/** The removals of the stored values that the last start of the server left out, in order. */
export function planRemovals(
    fields: readonly ServerField[],
    entries: readonly OperatorSetting[]
): PlannedWrite[] {
    return fields
        .filter(field => {
            const entry = entries.find(({ key }) => key === field.key)
            return !!entry?.writable && !!entry.stored?.ignored
        })
        .sort((a, b) => removalRank(a) - removalRank(b))
        .map(({ name, key, label }) => ({
            ...{ name, key, label, action: 'remove' as const },
            isCheckable: false,
        }))
}
