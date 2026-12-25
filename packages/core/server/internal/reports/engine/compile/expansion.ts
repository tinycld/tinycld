import { currencyName, keyName } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import {
    alias,
    type Expression,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { Plan } from '@tinycld/core/shared/internal/reports/definition/plan'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import type { CellValue } from '@tinycld/core/shared/internal/reports/types'

export interface FoldOptions {
    /** Each group is open. */
    readonly expandAll?: boolean
    /** The open groups, each by the `groupKey` of its row. */
    readonly expand?: readonly (readonly unknown[])[]
    /** The closed groups. */
    readonly collapse?: readonly (readonly unknown[])[]
}

export type GroupKey = readonly CellValue[]

/** The most groups that a run opens or closes by their keys. */
const MOST_FOLDS = 5000

const isScalar = (value: unknown): value is CellValue =>
    value === null || ['string', 'number', 'boolean'].includes(typeof value)

export const isGroupKey = (key: unknown): key is GroupKey =>
    Array.isArray(key) && key.every(isScalar)

export const keyText = (key: GroupKey) => JSON.stringify(key)

class KeySet {
    readonly #texts: ReadonlySet<string>

    constructor(
        readonly keys: readonly GroupKey[],
        readonly at: string
    ) {
        this.#texts = new Set(keys.map(keyText))
    }

    static from(given: FoldOptions['expand'] = [], at: string, verb: string, most: number) {
        if (given.length > most) {
            throw new Refused(at, `a run ${verb} at most ${most} groups`)
        }
        const keys = given.map((key, i) => {
            const isList = Array.isArray(key) && key.length > 0
            if (!isList) throw new Refused(`${at}.${i}`, "a group key is a group row's groupKey")
            if (isGroupKey(key)) return key
            throw new Refused(`${at}.${i}`, 'a group key holds text, numbers, true, false or null')
        })
        return new KeySet(keys, at)
    }

    has(key: GroupKey) {
        return this.#texts.has(keyText(key))
    }

    get text() {
        return [...this.#texts].sort().join()
    }

    /**
     * The row has one of the keys. `IN` never finds a blank, so the keys with blanks in the same places are one list. Each
     * list is one bound value, which SQLite reads one time. The result is never blank, also for a row with a blank key: a
     * `NOT` around a blank would close the group.
     */
    test(names: readonly string[]): Expression | null {
        const lists = new Map<string, CellValue[][]>()
        for (const key of this.keys) {
            if (key.length !== names.length) continue
            const blanks = key.map(value => (value === null ? '1' : '0')).join('')
            const list = lists.get(blanks) ?? []
            lists.set(blanks, list)
            list.push(key.filter(value => value !== null))
        }
        const tests = [...lists].map(([blanks, keys]) => {
            const blank = names.filter((_, i) => blanks[i] === '1')
            const known = names.filter((_, i) => blanks[i] === '0')
            const parts = blank.map(name => sql`${alias(name)} IS NULL`)
            if (known.length > 0) {
                const row = known.map(name => sql`${alias(name)}`)
                const values = known.map((_, i) => sql`value ->> ${i}`)
                parts.push(
                    sql`(${sql.join(row, ', ')}) IN (SELECT ${sql.join(values, ', ')} FROM json_each(${JSON.stringify(keys)}))`
                )
            }
            return sql`(${sql.join(parts, ' AND ')})`
        })
        return tests.length > 0 ? sql`coalesce((${sql.join(tests, ' OR ')}), 0)` : null
    }
}

/** Which groups are open. */
export class Expansion {
    readonly #isAll: boolean
    readonly #opened: KeySet
    readonly #closed: KeySet
    /** The levels that are open because the run does not tell. */
    readonly #levels = new Set<number>()

    constructor(
        readonly plan: Plan,
        { expandAll = false, expand, collapse }: FoldOptions,
        most = MOST_FOLDS
    ) {
        this.#isAll = expandAll
        this.#opened = KeySet.from(expand, 'options.expand', 'expands', most)
        this.#closed = KeySet.from(collapse, 'options.collapse', 'folds', most)
        if (expandAll || (expand && !collapse)) return
        for (const [i, { group }] of plan.groups.entries()) {
            // A group under a closed one shows nothing
            if (!group.open) break
            this.#levels.add(i + 1)
        }
    }

    /** A cursor is only for a run with the same open groups. */
    get text() {
        const levels = [...this.#levels].join()
        return `${this.#isAll ? 'all' : levels};${this.#opened.text};${this.#closed.text}`
    }

    #skips(level: number) {
        return this.plan.groups[level - 1]?.group.blank === 'skip'
    }

    has(key: GroupKey, level: number): boolean {
        if (this.#closed.has(key)) return false
        if (this.#isAll || this.#levels.has(level) || this.#opened.has(key)) return true
        // The rows of a blank key belong to the group above it
        if (!this.#skips(level) || key[level - 1] !== null) return false
        return this.has(key.toSpliced(level - 1, 1), level - 1)
    }

    /** A row of this level is open. `parent`: its parent is. `isInlined`: its rows take its place. */
    test(
        level: number,
        currencies: number,
        parent: Expression,
        isInlined?: Expression
    ): Expression {
        const names = [
            ...Array.from({ length: level }, (_, i) => keyName(i)),
            ...Array.from({ length: currencies }, (_, i) => currencyName(i)),
        ]
        const isOpened =
            this.#isAll || this.#levels.has(level) ? sql`1` : (this.#opened.test(names) ?? sql`0`)
        const isClosed = this.#closed.test(names)
        let isOpen = isClosed ? sql`(${isOpened} AND NOT ${isClosed})` : isOpened
        if (this.#skips(level)) {
            isOpen = sql`(${isOpen} OR (${alias(keyName(level - 1))} IS NULL AND ${parent}))`
        }
        return isInlined ? sql`(CASE WHEN ${isInlined} THEN ${parent} ELSE ${isOpen} END)` : isOpen
    }

    /**
     * A row with these keys can show rows under it. A condition of `inline` can read the totals of the rows below, so it is not
     * known here: a group that could be inlined counts as one.
     */
    canShowUnder(level: number, currencies: number): Expression {
        let isOpen = sql`1`
        const tests: Expression[] = [isOpen]
        for (let above = 1; above <= level; above += 1) {
            const own = this.test(above, currencies, isOpen)
            const isInline = this.plan.groups[above - 1]?.group.inline !== undefined
            isOpen = isInline ? sql`(${own} OR ${isOpen})` : own
            tests.push(isOpen)
        }
        return sql.join(tests, ' AND ')
    }
}
