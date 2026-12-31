import {
    type GroupKey,
    keyText,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import {
    groupKeyOf,
    LEVEL,
    PLACE,
} from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import type { LevelSource } from '@tinycld/core/server/internal/reports/engine/run/assemble'
import type { RawRow } from '@tinycld/core/server/internal/reports/engine/run/result'
import { PackedList } from '@tinycld/core/server/internal/reports/packed'
import type { CellValue } from '@tinycld/core/shared/internal/reports/types'

/**
 * The most memory for the groups of a report. The detail rows need some too, and on Linux a call has less memory left than
 * on a Mac. With this limit, the largest report has its file also in a call with 1 MiB less.
 */
const MOST_BYTES = 2 * 1024 * 1024

/** The places of a row and the values that it sorts by. Only the statement and a cursor read them. */
const isUnread = (name: string) =>
    ['seen', 'upplace', 'upopen', PLACE].includes(name) || /^(pos|order)\d+$/.test(name)

/** A shorter text can be the same as another one by chance, and an id is in a row many times. */
const ID_LENGTH = 10

/** The names of the values of a row that are not null, and the place of each value. */
type Names = readonly { readonly name: string; readonly at: number }[]

/** The place of the names, and each value one time. */
type PackedRow = [number, ...CellValue[]]

/** One byte for each row: a list of numbers takes 16. */
class Levels {
    #bytes = new Uint8Array(1024)
    length = 0

    push(level: number) {
        if (this.length === this.#bytes.length) {
            const bytes = new Uint8Array(2 * this.length)
            bytes.set(this.#bytes)
            this.#bytes = bytes
        }
        this.#bytes[this.length] = level
        this.length += 1
    }

    at(index: number) {
        return this.#bytes[index] ?? 0
    }
}

/** The rows of all levels, each parent before its children: a report for a file has many of them. */
export class PackedRows implements LevelSource {
    readonly totals: RawRow[] = []
    readonly #rows = new PackedList<PackedRow>(MOST_BYTES)
    #levels = new Levels()
    /** The rows of a level have the same names, or one of a few lists of them. */
    readonly #names: Names[] = []
    readonly #places = new Map<string, number>()
    /** The names that the assembly reads. */
    #read: readonly string[] | undefined
    /** The place of the row that `under` gave last. */
    #last = -1

    constructor(readonly currencies: number) {}

    push(row: RawRow) {
        const level = Number(row[LEVEL])
        if (level === 0) {
            this.totals.push(row)
            return
        }
        const values: CellValue[] = []
        const names: Names[number][] = []
        for (const name of this.#namesOf(row)) {
            const value = row[name] ?? null
            if (value === null) continue
            const isId = typeof value === 'string' && value.length >= ID_LENGTH
            const same = isId ? values.indexOf(value) : -1
            names.push({ name, at: same < 0 ? values.push(value) - 1 : same })
        }
        this.#rows.push([this.#placeOf(names), ...values])
        this.#levels.push(level)
    }

    /** All rows are of one statement, so they have the same names. */
    #namesOf(row: RawRow): readonly string[] {
        this.#read ??= Object.keys(row).filter(name => !isUnread(name))
        return this.#read
    }

    #placeOf(names: Names): number {
        const text = JSON.stringify(names)
        const known = this.#places.get(text)
        if (known !== undefined) return known
        this.reserve(2 * text.length)
        const place = this.#names.push(names) - 1
        this.#places.set(text, place)
        return place
    }

    /** Counts the text that the statement of the detail rows gets from these groups. */
    reserve(bytes: number) {
        this.#rows.reserve(bytes)
    }

    /** Lets the groups go, not the totals. A writer that makes its file after the last row needs their memory. */
    release() {
        this.#rows.clear()
        this.#levels = new Levels()
    }

    /** The groups of the first level. */
    *outer(): Generator<RawRow> {
        for (let i = 0; i < this.#levels.length; i++) {
            if (this.#levels.at(i) === 1) yield this.#at(i)
        }
    }

    #at(index: number): RawRow {
        const [place = 0, ...values] = this.#rows.at(index) ?? []
        const names = this.#names[place] ?? []
        return Object.fromEntries(names.map(({ name, at }) => [name, values[at] ?? null]))
    }

    #isOf(index: number, level: number, parent: GroupKey) {
        return keyText(groupKeyOf(this.#at(index), level, this.currencies)) === keyText(parent)
    }

    /** The place of the first row under `parent`. */
    #start(level: number, parent: GroupKey): number {
        const last = this.#last
        // The report goes down from the row that it got last. Only a section of a layout is at another place
        if (level > 0 && this.#levels.at(last) === level && this.#isOf(last, level, parent)) {
            return last + 1
        }
        const wanted = Math.max(level, 1)
        for (let i = 0; i < this.#levels.length; i++) {
            const isFound = this.#levels.at(i) === wanted && this.#isOf(i, level, parent)
            if (isFound) return level === 0 ? i : i + 1
        }
        return this.#levels.length
    }

    *under(parent: GroupKey): Generator<RawRow> {
        const level = parent.length - this.currencies
        const text = keyText(parent)
        for (let i = this.#start(level, parent); i < this.#levels.length; i++) {
            const own = this.#levels.at(i)
            if (own <= level) return
            if (own > level + 1) continue
            const row = this.#at(i)
            // The groups of the next currency
            if (level === 0 && keyText(groupKeyOf(row, 0, this.currencies)) !== text) return
            this.#last = i
            yield row
        }
    }
}
