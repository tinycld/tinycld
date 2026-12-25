import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import {
    AS_OF_PRESETS,
    MAX_CHOICE_VALUES,
    MAX_OPTION_GROUPS,
    MAX_TEXT_PARAM,
    RANGE_PRESETS,
} from '@tinycld/core/shared/internal/reports/params'
import type { ParamType, ResolvedParam } from '@tinycld/core/shared/internal/reports/types'
import { Refused } from './problems'
import { GROUP_LABEL_TOKEN, HEADER_LABEL_TOKEN, type OptionsFrom, type ParamDef } from './schema'
import { characters } from './text'

export const MOST_LABEL = 200
const MOST_PARAMS = 20

const ID = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
export const isId = (id: string) => ID.test(id)

/** The value of a param in one run. */
export type RunParam =
    | { type: ParamType; unset: true }
    | { type: 'date' | 'asOf'; day: string }
    | { type: 'dateRange'; from: string; to: string }
    | { type: 'text' | 'choice'; text: string }
    | { type: 'number'; number: number }
    | { type: 'amount'; cents: number; currency: string }
    | { type: 'choice'; list: string[]; groups: string[] }

export interface Period {
    /** The day of the reader, YYYY-MM-DD. */
    today: string
    /** The first month of the fiscal year, 1 to 12. */
    fiscalStart: number
}

/** The checks of a default read a preset against a day, and only its form counts. */
export const ANY_PERIOD: Period = { today: '2000-01-01', fiscalStart: 1 }

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const presetOf = (value: unknown) =>
    isObject(value) && Object.keys(value).length === 1 && typeof value.preset === 'string'
        ? value.preset
        : undefined

const isOneOf = <T extends string>(values: readonly T[], value: string | undefined): value is T =>
    values.some(one => one === value)

const pad = (value: number, length: number) => String(value).padStart(length, '0')
const monthOf = (index: number) => `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1, 2)}`
const firstDay = (index: number) => `${monthOf(index)}-01`
// Day 0 of the next month is the last day of this one
const lastDay = (index: number) =>
    `${monthOf(index)}-${new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate()}`

/** Months count from year 0, so the arithmetic of a period goes over the end of a year. */
function monthsOf({ today, fiscalStart }: Period) {
    const [year = 0, month = 1] = today.split('-').map(Number)
    const start = fiscalStart >= 1 && fiscalStart <= 12 ? fiscalStart : 1
    const now = year * 12 + month - 1
    const fiscalYear = (month < start ? year - 1 : year) * 12 + start - 1
    const quarter = fiscalYear + Math.floor((now - fiscalYear) / 3) * 3
    return { now, fiscalYear, quarter, calendarYear: year * 12 }
}

type Days = { from: string; to: string }

export function rangeOfPreset(preset: (typeof RANGE_PRESETS)[number], period: Period): Days {
    const { today } = period
    const { now, fiscalYear, quarter, calendarYear } = monthsOf(period)
    const months = (from: number, count: number): Days => ({
        from: firstDay(from),
        to: lastDay(from + count - 1),
    })
    const ranges: Record<typeof preset, () => Days> = {
        today: () => ({ from: today, to: today }),
        thisMonth: () => months(now, 1),
        thisMonthToDate: () => ({ from: firstDay(now), to: today }),
        thisQuarter: () => months(quarter, 3),
        thisQuarterToDate: () => ({ from: firstDay(quarter), to: today }),
        thisFiscalYear: () => months(fiscalYear, 12),
        thisCalendarYear: () => months(calendarYear, 12),
        thisFiscalYearToDate: () => ({ from: firstDay(fiscalYear), to: today }),
        lastMonth: () => months(now - 1, 1),
        lastQuarter: () => months(quarter - 3, 3),
        lastFiscalYear: () => months(fiscalYear - 12, 12),
        lastCalendarYear: () => months(calendarYear - 12, 12),
        last12Months: () => months(now - 12, 12),
        allDates: () => ({ from: '', to: '' }),
    }
    return ranges[preset]()
}

export function dayOfPreset(preset: (typeof AS_OF_PRESETS)[number], period: Period): string {
    const { now, fiscalYear, quarter } = monthsOf(period)
    const days: Record<typeof preset, () => string> = {
        today: () => period.today,
        endOfLastMonth: () => lastDay(now - 1),
        endOfLastQuarter: () => lastDay(quarter - 1),
        endOfLastFiscalYear: () => lastDay(fiscalYear - 1),
    }
    return days[preset]()
}

function readDay(type: 'date' | 'asOf', value: unknown, period: Period, path: string): string {
    if (typeof value === 'string') {
        if (isIsoDay(value)) return value
        throw new Refused(path, 'a date is YYYY-MM-DD')
    }
    const presets = type === 'asOf' ? AS_OF_PRESETS : (['today'] as const)
    const preset = presetOf(value)
    if (isOneOf(presets, preset)) return dayOfPreset(preset, period)
    throw new Refused(path, `the value is a date or a preset: ${presets.join(', ')}`)
}

function readRange(value: unknown, period: Period, path: string): Days {
    const preset = presetOf(value)
    if (preset !== undefined) {
        if (isOneOf(RANGE_PRESETS, preset)) return rangeOfPreset(preset, period)
        throw new Refused(path, `the preset is one of ${RANGE_PRESETS.join(', ')}`)
    }
    if (isObject(value) && Object.keys(value).length === 2) {
        const { from, to } = value
        if (typeof from === 'string' && typeof to === 'string' && isIsoDay(from) && isIsoDay(to)) {
            if (from <= to) return { from, to }
            throw new Refused(path, 'from must be on or before to')
        }
    }
    throw new Refused(
        path,
        'a date range is {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"} or {"preset": "thisMonth"}'
    )
}

function readAmount(value: unknown, path: string) {
    const given: Record<string, unknown> = isObject(value) ? value : { amount: value }
    const { amount, currency, ...others } = given
    const hasCurrency = 'currency' in given
    const isCode = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)
    if (
        typeof amount !== 'number' ||
        !Number.isSafeInteger(amount) ||
        (hasCurrency && !isCode) ||
        Object.keys(others).length > 0
    ) {
        throw new Refused(
            path,
            'an amount is a whole number of cents up to 2^53-1, or {"amount": cents, "currency": "USD"}'
        )
    }
    return { cents: amount, currency: isCode ? currency : '' }
}

function readChoice(def: ParamDef, value: unknown, path: string): RunParam {
    const from = def.optionsFrom
    const isChoice = (text: unknown): text is string => {
        if (typeof text !== 'string') return false
        if (from) return text !== '' && characters(text) <= MAX_TEXT_PARAM
        return (def.options ?? []).some(option => option.value === text)
    }
    if (!def.multiple) {
        if (isChoice(value)) return { type: 'choice', text: value }
        throw new Refused(path, "the value is one of the param's options")
    }
    const notAList = "the value is a list of the param's options"
    if (!Array.isArray(value)) throw new Refused(path, notAList)
    const list: string[] = []
    const groups: string[] = []
    for (const item of value as unknown[]) {
        if (from && isObject(item)) {
            const { group, ...others } = item
            if (
                typeof group !== 'string' ||
                Object.keys(others).length > 0 ||
                characters(group) > MAX_TEXT_PARAM
            ) {
                throw new Refused(path, 'a group is {"group": "<group value>"}')
            }
            if (!from.group) throw new Refused(path, "the param's options have no groups")
            groups.push(group)
        } else if (isChoice(item)) list.push(item)
        else throw new Refused(path, notAList)
    }
    if (list.length > MAX_CHOICE_VALUES) {
        const other = from?.group ? '; pick a whole group instead' : ''
        throw new Refused(
            path,
            `the value is a list of at most ${MAX_CHOICE_VALUES} choices${other}`
        )
    }
    if (groups.length > MAX_OPTION_GROUPS) {
        throw new Refused(path, `the value holds at most ${MAX_OPTION_GROUPS} groups`)
    }
    if (list.length === 0 && groups.length === 0) return { type: 'choice', unset: true }
    return { type: 'choice', list, groups }
}

/** Reads the value of a param: the one that a run posts, or the default of the definition. */
export function readParam(def: ParamDef, value: unknown, period: Period, path: string): RunParam {
    const { type } = def
    if (value === undefined || value === null) return { type, unset: true }
    switch (type) {
        case 'date':
        case 'asOf':
            return { type, day: readDay(type, value, period, path) }
        case 'dateRange':
            return { type, ...readRange(value, period, path) }
        case 'text':
            if (typeof value === 'string' && characters(value) <= MAX_TEXT_PARAM) {
                return { type, text: value }
            }
            throw new Refused(path, `the value is text of at most ${MAX_TEXT_PARAM} characters`)
        case 'number':
            if (typeof value === 'number' && Number.isFinite(value)) return { type, number: value }
            throw new Refused(path, 'the value is a number')
        case 'amount':
            return { type, ...readAmount(value, path) }
        case 'choice':
            return readChoice(def, value, path)
    }
}

/** The values of a run: a posted value, else the default, else no value. */
export function resolveParams(
    defs: readonly ParamDef[],
    given: Readonly<Record<string, unknown>>,
    period: Period
): Map<string, RunParam> {
    const ids = new Set(defs.map(def => def.id))
    for (const id of Object.keys(given)) {
        if (!ids.has(id)) throw new Refused(`params.${id}`, `the report has no param "${id}"`)
    }
    return new Map(
        defs.map(def => {
            const isGiven = Object.hasOwn(given, def.id)
            const path = `params.${def.id}${isGiven ? '' : '.default'}`
            return [def.id, readParam(def, isGiven ? given[def.id] : def.default, period, path)]
        })
    )
}

/** The values as the answer of a run shows them. */
export function resolvedParams(
    defs: readonly ParamDef[],
    values: ReadonlyMap<string, RunParam>
): ResolvedParam[] {
    return defs.map(({ id, type }) => {
        const value = values.get(id)
        if (!value || 'unset' in value) return { id, type, unset: true }
        if ('day' in value) return { id, type, value: value.day }
        if ('text' in value) return { id, type, value: value.text }
        if ('number' in value) return { id, type, value: value.number }
        if ('cents' in value) {
            return { id, type, value: { amount: value.cents, currency: value.currency } }
        }
        if ('list' in value) {
            return {
                id,
                type,
                ...(value.list.length > 0 && { list: value.list }),
                ...(value.groups.length > 0 && { groups: value.groups }),
            }
        }
        return {
            id,
            type,
            ...(value.from && { from: value.from }),
            ...(value.to && { to: value.to }),
        }
    })
}

function checkOptionsFrom({ group, groupLabel, groupOrder }: OptionsFrom, path: string) {
    if (groupLabel) {
        const at = `${path}.groupLabel`
        if (!group) throw new Refused(at, "a group pick's text needs optionsFrom.group")
        if (!groupLabel.includes(GROUP_LABEL_TOKEN)) {
            throw new Refused(at, `a group pick's text names the group with ${GROUP_LABEL_TOKEN}`)
        }
        if (characters(groupLabel) > MOST_LABEL) {
            throw new Refused(at, `a group pick's text has at most ${MOST_LABEL} characters`)
        }
    }
    if (!groupOrder) return
    const at = `${path}.groupOrder`
    if (!group) throw new Refused(at, 'a group order needs optionsFrom.group')
    if (groupOrder.by === 'path' && groupOrder.path.length === 0) {
        throw new Refused(`${at}.path`, 'a group order by path names the path')
    }
}

function checkHeader({ type, header }: ParamDef, path: string) {
    if (!header) return
    if (type !== 'choice') throw new Refused(path, 'only a choice param has a header line')
    if (!header.includes(HEADER_LABEL_TOKEN)) {
        throw new Refused(path, `a header line names the chosen options with ${HEADER_LABEL_TOKEN}`)
    }
    if (characters(header) > MOST_LABEL) {
        throw new Refused(path, `a header line has at most ${MOST_LABEL} characters`)
    }
}

/** Throws at the first param that is not valid. */
export function checkParamDefs(defs: readonly ParamDef[]) {
    if (defs.length > MOST_PARAMS) {
        throw new Refused('params', `a report has at most ${MOST_PARAMS} params`)
    }
    const seen = new Set<string>()
    for (const [i, def] of defs.entries()) {
        const path = `params.${i}`
        if (!isId(def.id) || seen.has(def.id)) {
            throw new Refused(`${path}.id`, 'a param needs a unique id of letters, digits and _')
        }
        seen.add(def.id)
        const hasOptions = (def.options ?? []).length > 0
        if (def.type !== 'choice') {
            if (hasOptions || def.optionsFrom || def.multiple) {
                throw new Refused(path, 'only a choice param has options')
            }
        } else if (hasOptions === (def.optionsFrom !== undefined)) {
            throw new Refused(
                `${path}.options`,
                'a choice param lists its options, or names the source they come from'
            )
        }
        if (def.optionsFrom) checkOptionsFrom(def.optionsFrom, `${path}.optionsFrom`)
        checkHeader(def, `${path}.header`)
        readParam(def, def.default, ANY_PERIOD, `${path}.default`)
    }
}
