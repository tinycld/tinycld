import { keyText } from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { groupKeyOf, LEVEL } from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import type { LevelSource } from '@tinycld/core/server/internal/reports/engine/run/assemble'
import type { RawRow } from '@tinycld/core/server/internal/reports/engine/run/result'

// The group rows of a report as their statement gives them: the totals, then each group before the groups in it. A report
// with more groups than a call can keep goes into its file from here.

/**
 * Rows with a row of the file that are there before the assembly goes on: it reads at most one of them for each level for
 * one row that it gives.
 */
const AHEAD = 16

/** An inlined group has no row in the file, and any number of them can come one after another. */
const isInlined = (row: RawRow) => Boolean(row.inl)

export class GroupStream implements LevelSource {
    readonly totals: RawRow[] = []
    #rows: RawRow[] = []
    #at = 0
    /** The pending rows that are not inlined. */
    #shown = 0
    #isDone = false
    #textRead = 0
    readonly #answers: AsyncIterator<RawRow[]>

    constructor(
        answers: AsyncIterable<RawRow[]>,
        readonly currencies: number,
        /** Sees each row one time, and gives the length of its texts. */
        readonly check: (row: RawRow) => number
    ) {
        this.#answers = answers[Symbol.asyncIterator]()
    }

    /** The number of group rows that are read and not taken. */
    get pending() {
        return this.#rows.length - this.#at
    }

    get isDone() {
        return this.#isDone
    }

    /** The length of the texts of all rows that are read. */
    get textRead() {
        return this.#textRead
    }

    async #more() {
        const { value, done } = await this.#answers.next()
        if (done) {
            this.#dropEmpty(0)
            this.#isDone = true
            return
        }
        // The rows that are taken go
        if (this.#at > AHEAD) {
            this.#rows = this.#rows.slice(this.#at)
            this.#at = 0
        }
        for (const row of value) {
            this.#textRead += this.check(row)
            if (Number(row[LEVEL]) === 0) this.totals.push(row)
            else {
                this.#dropEmpty(Number(row[LEVEL]))
                this.#rows.push(row)
                if (!isInlined(row)) this.#shown += 1
            }
        }
    }

    /**
     * An inlined group gives only what is under it, and it is never of the last level. So one with no group under it gives
     * nothing, and goes: any number of them can come one after another. `level` is that of the row after them.
     */
    #dropEmpty(level: number) {
        for (;;) {
            const last = this.#rows[this.#rows.length - 1]
            if (this.#rows.length === this.#at || !last) return
            if (!isInlined(last) || level > Number(last[LEVEL])) return
            this.#rows.pop()
        }
    }

    /** Reads until at least `count` group rows are there, or all of them. */
    async fill(count = AHEAD) {
        while (!this.#isDone && this.pending < count) await this.#more()
    }

    /** Reads the rows that the assembly needs for its next row of the file. */
    async ahead() {
        while (!this.#isDone && this.#shown < AHEAD) await this.#more()
    }

    #take(row: RawRow) {
        this.#at += 1
        if (!isInlined(row)) this.#shown -= 1
    }

    /** Gives all group rows to `keep`, as they are read. None is taken before. */
    async drain(keep: (row: RawRow) => void) {
        for (;;) {
            for (const row of this.#rows) keep(row)
            this.#rows = []
            if (this.#isDone) return
            await this.#more()
        }
    }

    async close() {
        await this.#answers.return?.()
    }

    *under(parent: readonly unknown[]): Generator<RawRow> {
        const level = parent.length - this.currencies
        const text = keyText(parent as Parameters<typeof keyText>[0])
        for (;;) {
            const row = this.#rows[this.#at]
            if (!row) return
            const own = Number(row[LEVEL])
            if (own <= level) return
            if (own > level + 1) {
                this.#take(row)
                continue
            }
            if (keyText(groupKeyOf(row, level, this.currencies)) !== text) return
            this.#take(row)
            yield row
        }
    }
}
