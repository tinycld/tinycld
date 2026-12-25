import {
    type GroupKey,
    isGroupKey,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import type { LevelPlan } from '@tinycld/core/server/internal/reports/engine/compile/levels'
import {
    badCursor,
    decoded,
    encoded,
    isKeyValue,
    type KeyValue,
    orderText,
} from '@tinycld/core/server/internal/reports/engine/run/paging'

/** A group whose first detail rows a page before had, with the sort values of the last one of them. */
export interface ShownGroup {
    readonly key: GroupKey
    readonly values: readonly KeyValue[]
}

/** Where a page of a report with groups ended. */
export interface GroupCursor {
    /** The keys of the group, then the currencies. */
    readonly key: GroupKey
    /** The order values of the group and of each one around it. */
    readonly path: readonly (readonly KeyValue[])[]
    /** The next page starts inside the group, or after it. */
    readonly isIn: boolean
    /** The sort values of the last detail row. */
    readonly detail?: readonly KeyValue[]
    /** Groups that moved after the end of the page, with rows that a page before had. */
    readonly held: readonly ShownGroup[]
}

/** The most groups that a cursor holds. */
export const MOST_HELD = 32

/** A short text for a long one. It only finds a cursor of another run, so it needs no secret. */
function shortOf(text: string): string {
    let [a, b] = [0xdeadbeef, 0x41c6ce57]
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        a = Math.imul(a ^ code, 2654435761)
        b = Math.imul(b ^ code, 1597334677)
    }
    return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}

/** What a cursor is for: the groups, their order, the open ones, and the order of the detail rows. */
export const printOf = (levels: readonly LevelPlan[], parts: readonly unknown[]) =>
    shortOf(JSON.stringify([...levels.map(({ order }) => orderText(order)), ...parts]))

export const groupCursorText = (print: string, { key, path, isIn, detail, held }: GroupCursor) =>
    encoded({
        f: print,
        g: key,
        p: path,
        ...(isIn && { i: 1 }),
        ...(detail && { d: detail }),
        ...(held.length > 0 && { h: held.map(({ key: group, values }) => [group, values]) }),
    })

const isValues = (value: unknown): value is KeyValue[] =>
    Array.isArray(value) && value.every(one => isKeyValue(one))

/** The key of a group of one level: each part has the type of its column. The key is the last sort value of its level. */
function isKeyAt(
    key: unknown,
    level: number,
    levels: readonly LevelPlan[],
    currencies: number
): key is GroupKey {
    if (!isGroupKey(key) || key.length !== level + currencies) return false
    return key.every((part, i) =>
        isKeyValue(part, i < level ? levels[i + 1]?.order.at(-1) : { kind: 'text' })
    )
}

function readHeld(value: unknown, isKey: (key: unknown) => key is GroupKey): ShownGroup[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > MOST_HELD) throw badCursor()
    return value.map((one: unknown) => {
        const [key, values]: unknown[] = Array.isArray(one) ? one : []
        if (isKey(key) && isValues(values)) return { key, values }
        throw badCursor()
    })
}

export function readGroupCursor(
    text: string,
    print: string,
    levels: readonly LevelPlan[],
    currencies: number
): GroupCursor {
    const cursor = decoded(text)
    if (typeof cursor !== 'object' || cursor === null) throw badCursor()
    const { f, g: key, p: path, i, d: detail, h }: Record<string, unknown> = { ...cursor }
    const groups = levels.length - 1
    if (f !== print || !Array.isArray(path) || path.length < 1 || path.length > groups) {
        throw badCursor()
    }
    if (!isKeyAt(key, path.length, levels, currencies)) throw badCursor()
    const values = path.map((one: unknown, n) => {
        const order = levels[n + 1]?.order ?? []
        const isPath =
            isValues(one) &&
            one.length === order.length &&
            one.every((part, j) => isKeyValue(part, order[j]))
        if (isPath) return one
        throw badCursor()
    })
    const isIn = i === 1
    const held = readHeld(h, (one): one is GroupKey => isKeyAt(one, groups, levels, currencies))
    if (detail === undefined) return { key, path: values, isIn, held }
    if (!isValues(detail) || !isIn || path.length !== groups) throw badCursor()
    return { key, path: values, isIn, detail, held }
}
