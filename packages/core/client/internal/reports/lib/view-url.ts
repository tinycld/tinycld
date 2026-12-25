import { appHref } from '@tinycld/core/client/lib/org-routes'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    DEFAULT_DISPLAY,
    type DisplayOptions,
    headingText,
    type NumberFormat,
} from '@tinycld/core/shared/internal/reports/format'
import { centsFromText, textFromCents } from '@tinycld/core/shared/internal/reports/money'
import { paramKey } from '@tinycld/core/shared/internal/reports/param-key'
import {
    amountValue,
    defaultValueOf,
    isDateParam,
    type ParamValue,
    presetsFor,
    rangeValue,
    valueFromJson,
    valueToJson,
} from '@tinycld/core/shared/internal/reports/params'
import type { ResultColumn } from '@tinycld/core/shared/internal/reports/types'
import type { ViewSort } from './run-client'

// A run's params and Customize options live in the route's search params, so a
// copied link reopens the report as the reader left it. Each value is checked on
// its own: a bad one falls back to its default and no other. Defaults are left
// out, so an untouched report has a clean URL.

export { PARAM_KEY_PREFIX, paramKey } from '@tinycld/core/shared/internal/reports/param-key'
export const EDIT_KEY = 'edit'
const FLAG_ON = '1'
const FLAG_OFF = '0'
const RANGE_SEPARATOR = '..'
const LIST_SEPARATOR = ','
const COLUMN_ID = /^[A-Za-z][A-Za-z0-9_.]*$/

/** The reader's sort: `s=<column>:<asc|desc>` (F8). */
export const SORT_KEY = 's'
const SORT_SEPARATOR = ':'

/** The report a drilled report was opened from (D3); never part of a copied link. */
export const FROM_KEY = 'from'
/** The report the drill panel shows (D4); its view options carry `DRILL_PREFIX`. */
export const DRILL_KEY = 'd'
export const DRILL_PREFIX = 'd.'
/** The record a package panel shows beside the report (D5): an app path. Never part of a copied link. */
export const RECORD_KEY = 'dr'

export type SearchParams = Record<string, string | string[] | undefined>

export interface ViewOptions {
    params: Record<string, ParamValue>
    display: DisplayOptions
    /** The reader's sort of the detail rows; null: the report's own order. */
    sort: ViewSort | null
}

function first(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value
}

export function encodeParamValue(def: ParamDef, value: ParamValue): string {
    switch (value.kind) {
        case 'preset':
            return value.preset
        case 'day':
            return value.day
        case 'range':
            return `${value.from}${RANGE_SEPARATOR}${value.to}`
        case 'choice':
            // An option value may hold a comma, so a list is written as JSON, its
            // whole groups as the group references the run endpoint reads.
            return def.multiple ? JSON.stringify(valueToJson(def, value)) : (value.values[0] ?? '')
        case 'text':
            return value.text
        case 'number':
            return String(value.number)
        case 'amount':
            return value.currency === ''
                ? textFromCents(value.cents)
                : `${textFromCents(value.cents)} ${value.currency}`
    }
}

// An amount is written "1500.00 USD", or "1500.00" in any currency.
const AMOUNT_TEXT = /^(\S+)(?: ([A-Z]{3}))?$/

function decodeAmount(raw: string): ParamValue | null {
    const match = AMOUNT_TEXT.exec(raw)
    const cents = match ? centsFromText(match[1]) : null
    return match && cents !== null ? amountValue(cents, match[2] ?? '') : null
}

function jsonList(raw: string): unknown {
    try {
        return JSON.parse(raw)
    } catch {
        return null
    }
}

export function decodeParamValue(def: ParamDef, raw: string): ParamValue | null {
    if (isDateParam(def)) {
        const preset = presetsFor(def).find(p => p === raw)
        if (preset) return { kind: 'preset', preset }
        if (def.type === 'dateRange') {
            const [from, to, extra] = raw.split(RANGE_SEPARATOR)
            return from && to && extra === undefined ? rangeValue(from, to) : null
        }
        return isIsoDay(raw) ? { kind: 'day', day: raw } : null
    }
    if (def.type === 'choice') return valueFromJson(def, def.multiple ? jsonList(raw) : raw)
    if (def.type === 'number') return raw.trim() === '' ? null : valueFromJson(def, Number(raw))
    if (def.type === 'amount') return decodeAmount(raw)
    return valueFromJson(def, raw)
}

function parseFlag(value: string | undefined, fallback: boolean): boolean {
    if (value === FLAG_ON) return true
    if (value === FLAG_OFF) return false
    return fallback
}

function parseHidden(raw: string | undefined): string[] {
    if (!raw) return []
    return [...new Set(raw.split(LIST_SEPARATOR).filter(id => COLUMN_ID.test(id)))]
}

export function encodeSort(sort: ViewSort): string {
    return `${sort.col}${SORT_SEPARATOR}${sort.dir}`
}

// A sort of another shape is ignored, as a bad param value is: the report then
// runs in its own order. A column the report no longer has is the server's to
// refuse (the view offers Clear sort, R8).
export function decodeSort(raw: string | undefined): ViewSort | null {
    const [col, dir, extra] = (raw ?? '').split(SORT_SEPARATOR)
    if (!col || !COLUMN_ID.test(col) || extra !== undefined) return null
    if (dir !== 'asc' && dir !== 'desc') return null
    return { col, dir }
}

/**
 * With a prefix it reads only that view's keys (the drill panel's, `DRILL_PREFIX`),
 * so two views on one route never read each other's.
 */
export function parseViewOptions(
    defs: readonly ParamDef[],
    search: SearchParams,
    prefix = ''
): ViewOptions {
    const params: Record<string, ParamValue> = {}
    for (const def of defs) {
        const raw = first(search[`${prefix}${paramKey(def.id)}`])
        const value = raw === undefined ? null : decodeParamValue(def, raw)
        if (value) params[def.id] = value
    }
    return {
        params,
        display: {
            divideBy1000: parseFlag(
                first(search[`${prefix}div1000`]),
                DEFAULT_DISPLAY.divideBy1000
            ),
            withoutCents: parseFlag(
                first(search[`${prefix}nocents`]),
                DEFAULT_DISPLAY.withoutCents
            ),
            negative: first(search[`${prefix}negative`]) === 'parens' ? 'parens' : 'minus',
            negativeRed: parseFlag(first(search[`${prefix}red`]), DEFAULT_DISPLAY.negativeRed),
            hidden: parseHidden(first(search[`${prefix}hide`])),
        },
        sort: decodeSort(first(search[`${prefix}${SORT_KEY}`])),
    }
}

function flag(on: boolean, fallback: boolean): string | undefined {
    if (on === fallback) return undefined
    return on ? FLAG_ON : FLAG_OFF
}

// Every key is present; a default is undefined so useSetPageParams removes it.
export function serializeViewOptions(
    defs: readonly ParamDef[],
    options: ViewOptions,
    prefix = ''
): Record<string, string | undefined> {
    const out: Record<string, string | undefined> = {}
    for (const def of defs) {
        const value = options.params[def.id]
        const fallback = defaultValueOf(def)
        const text = value ? encodeParamValue(def, value) : undefined
        const isDefault = fallback !== null && text === encodeParamValue(def, fallback)
        out[paramKey(def.id)] = isDefault ? undefined : text
    }
    const { display } = options
    out.div1000 = flag(display.divideBy1000, DEFAULT_DISPLAY.divideBy1000)
    out.nocents = flag(display.withoutCents, DEFAULT_DISPLAY.withoutCents)
    out.negative = display.negative === 'parens' ? 'parens' : undefined
    out.red = flag(display.negativeRed, DEFAULT_DISPLAY.negativeRed)
    out.hide = display.hidden.length > 0 ? display.hidden.join(LIST_SEPARATOR) : undefined
    out[SORT_KEY] = options.sort ? encodeSort(options.sort) : undefined
    return Object.fromEntries(Object.entries(out).map(([key, value]) => [`${prefix}${key}`, value]))
}

/**
 * Every key of the side panel, cleared (a drill's and a record's: one side surface
 * at a time, R7). useSetPageParams removes an undefined key.
 */
export function clearedDrillKeys(search: SearchParams): Record<string, undefined> {
    const out: Record<string, undefined> = {}
    for (const key of Object.keys(search)) {
        if (key === DRILL_KEY || key === RECORD_KEY || key.startsWith(DRILL_PREFIX)) {
            out[key] = undefined
        }
    }
    return out
}

/**
 * The full link to a report as the reader sees it; `origin` is the server's address.
 * It writes no prefix, so no `from`, `d`, `d.` or `dr` key can reach a copied link.
 */
export function reportLink(
    origin: string,
    reportId: string,
    defs: readonly ParamDef[],
    options: ViewOptions
): string {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(serializeViewOptions(defs, options))) {
        if (value !== undefined) query.set(key, value)
    }
    const text = query.toString()
    return `${origin}${appHref(`reports/${reportId}`)}${text ? `?${text}` : ''}`
}

/** The sort after a press on a column's heading: ascending, then descending, then the report's own order. */
export function nextSort(current: ViewSort | null, col: string): ViewSort | null {
    if (current?.col !== col) return { col, dir: 'asc' }
    return current.dir === 'asc' ? { col, dir: 'desc' } : null
}

export type SortChoice = { key: string; label: string; sort: ViewSort | null }

const SORT_WORDS = { asc: 'ascending', desc: 'descending' } as const

/** The Sort menu's choices (D10): the report's own order, then each sortable column both ways. */
export function sortChoices(columns: readonly ResultColumn[], format: NumberFormat): SortChoice[] {
    const choices: SortChoice[] = [{ key: 'none', label: 'Report order', sort: null }]
    for (const column of columns) {
        if (!column.sortable) continue
        const text = headingText(column, format)
        for (const dir of ['asc', 'desc'] as const) {
            choices.push({
                key: `${column.id}-${dir}`,
                label: `${text}, ${SORT_WORDS[dir]}`,
                sort: { col: column.id, dir },
            })
        }
    }
    return choices
}

const SORT_ARROW = { asc: '↑', desc: '↓' } as const

export function sortChipText(
    columns: readonly ResultColumn[],
    format: NumberFormat,
    sort: ViewSort | null
): string {
    const column = sort ? columns.find(c => c.id === sort.col) : undefined
    if (!sort || !column) return 'Sort'
    return `Sort: ${headingText(column, format)} ${SORT_ARROW[sort.dir]}`
}

/** The chip's name for a screen reader: the sort in words, not the arrow glyph. */
export function sortChipLabel(
    columns: readonly ResultColumn[],
    format: NumberFormat,
    sort: ViewSort | null
): string {
    const column = sort ? columns.find(c => c.id === sort.col) : undefined
    if (!sort || !column) return 'Sort'
    return `Sort: ${headingText(column, format)}, ${SORT_WORDS[sort.dir]}`
}
