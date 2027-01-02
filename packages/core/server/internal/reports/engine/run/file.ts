import { shortTurns } from '@tinycld/core/server/internal/new-turn'
import {
    type GroupKey,
    keyText,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    type CodesPlan,
    compilePage,
    LEAF,
    type LeafRows,
    type PagePlan,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import {
    compileClasses,
    compileGroups,
    compileStream,
    groupKeyOf,
    LEVEL,
} from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import { ROW_ID } from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    Assembly,
    type Entry,
    type GroupedShape,
    type OpenGroup,
} from '@tinycld/core/server/internal/reports/engine/run/assemble'
import { GroupStream } from '@tinycld/core/server/internal/reports/engine/run/group-stream'
import { PastRows, readOpenings } from '@tinycld/core/server/internal/reports/engine/run/grouped'
import { readLayout, sectionKeyOf } from '@tinycld/core/server/internal/reports/engine/run/layout'
import { type ChildRows, readChildren } from '@tinycld/core/server/internal/reports/engine/run/nest'
import {
    markedPlaces,
    pivotNotices,
} from '@tinycld/core/server/internal/reports/engine/run/notices'
import { PackedRows } from '@tinycld/core/server/internal/reports/engine/run/packed-rows'
import { keyValuesOf } from '@tinycld/core/server/internal/reports/engine/run/paging'
import { readPivot } from '@tinycld/core/server/internal/reports/engine/run/pivot'
import { type RawRow, wholesOf } from '@tinycld/core/server/internal/reports/engine/run/result'
import {
    columnsOf,
    headerOf,
    noticesFor,
    type RunInput,
    runError,
    startRun,
} from '@tinycld/core/server/internal/reports/engine/run/run'
import { textLength } from '@tinycld/core/server/internal/reports/engine/run/text-length'
import { TooLarge, TooManyChildRows } from '@tinycld/core/server/internal/reports/packed'
import { foldedSections } from '@tinycld/core/shared/internal/reports/row-cells'
import type {
    Notice,
    ResultColumn,
    ResultRow,
    RunResult,
} from '@tinycld/core/shared/internal/reports/types'

// A whole report for a file. All that comes before the first row in the file is known from the groups and the totals. Then
// one statement gives the detail rows, and only some of them are in memory at one time.

export interface ReportFile {
    readonly head: Pick<RunResult, 'columns' | 'heading' | 'headerLines' | 'params'>
    /** The ids of the money columns whose rows have more than one currency, without those with `mixedCurrency`. */
    readonly twoCurrencies: ReadonlySet<string>
    /** False when the report has no detail row and no group row. */
    readonly hasRows: boolean
    /** The number of rows, without those that a folded section hides. */
    readonly count: number
    /** The rows in the order of the report. Call it one time. */
    rows(): AsyncGenerator<readonly ResultRow[]>
    /** Call it after the last row: some notices are known only then. */
    notices(): Notice[]
}

/** The most rows and cells of a batch: a call has little memory beside the groups. */
const BATCH_ROWS = 200
const BATCH_CELLS = 1500
/** A batch whose texts have this length is full. */
const BATCH_TEXT = 128 * 1024
/** The most rows of one answer of the server. It can have long texts, and nobody knows before it comes. */
const ANSWER_ROWS = 20
/** The text of one row is in the memory about five times: as JSON, as a value, in a line, and as bytes. */
const MOST_ROW_TEXT = 512 * 1024
const FEW_KEYS = 500
const KEYS_TEXT = 64 * 1024
/** A report with groups and detail rows that has more group rows than this takes them from the stream of its groups. */
const MANY_GROUPS = 2000
/** The most detail rows, and the most items, of one statement of a report with many groups. */
const WINDOW_ROWS = 600
const WINDOW_ITEMS = 450
const GROUP_ANSWER = 500
/** The text of one answer of detail rows of such a report, and the row that goes past it. */
const WINDOW_TEXT = 1024 * 1024
/** The most text of group rows that wait for the choice between the two ways. */
const BUFFER_TEXT = 1024 * 1024
/** The most child rows of one level in memory, and the most bytes of all levels. */
const CHILD_ROWS = 4000
const CHILD_BYTES = 1024 * 1024

/** The length of the texts of a row that the server gave. */
function lengthOf(row: RawRow): number {
    const length = textLength(row)
    if (length > MOST_ROW_TEXT) throw new TooLarge()
    return length
}

/** What the rows tell of the file around them. */
class Tally {
    readonly mixed = new Set<string>()
    readonly conditions = new Set<string>()
    readonly twoCurrencies = new Set<string>()
    /** All rows, also the hidden ones. */
    size = 0
    shown = 0
    hasRows = false
    readonly #codes = new Map<string, unknown>()
    readonly #isFolded: (row: ResultRow) => boolean
    /** The names of the cells with a currency, by the id of their column. */
    readonly #amounts: ReadonlyMap<string, string>

    /** `hasLayout`: only a layout has computed rows, so only then are the names of closed groups kept. */
    constructor(columns: readonly ResultColumn[], hasLayout: boolean) {
        this.#isFolded = hasLayout ? foldedSections() : () => false
        const amounts = columns.flatMap(column => {
            const { id, type, totalType, currencyCell: cell, mixedCurrency } = column
            const isAmount = [type, totalType].includes('money')
            return cell && isAmount && !mixedCurrency ? [[id, cell] as const] : []
        })
        this.#amounts = new Map(amounts)
    }

    /** `times`: this many rows are like this one. Not for a row of a layout. */
    add({ row, mixed }: Entry, times = 1) {
        this.size += times
        if (!this.#isFolded(row)) this.shown += times
        if (row.kind === 'detail' || row.kind === 'group') this.hasRows = true
        for (const id of mixed) this.mixed.add(id)
        for (const [id, cell] of this.#amounts) this.addCode(id, row.cells[cell])
    }

    addCode(id: string, code: unknown) {
        if (!code || !this.#amounts.has(id)) return
        const first = this.#codes.get(id)
        if (first === undefined) this.#codes.set(id, code)
        else if (first !== code) this.twoCurrencies.add(id)
    }
}

/** The open groups in the order of the file. A long list of them is text, because the call has little memory. */
class OpenKeys {
    #few: GroupKey[] = []
    /** The JSON of each of them. */
    #texts: string[] = []
    #length = 0
    readonly #parts: string[] = []

    /** `reserve` counts the text of a long list. */
    constructor(readonly reserve: (bytes: number) => void) {}

    push(key: GroupKey) {
        const text = JSON.stringify(key)
        this.#few.push(key)
        this.#texts.push(text)
        this.#length += text.length
        if (this.#few.length < FEW_KEYS && this.#length < KEYS_TEXT) return
        this.reserve(this.#length)
        this.#parts.push(this.#texts.join(','))
        this.#few = []
        this.#texts = []
        this.#length = 0
    }

    get list(): LeafRows['leaves'] {
        if (this.#parts.length === 0) return this.#few
        return `[${[...this.#parts, ...this.#texts].join(',')}]`
    }
}

/** Some detail rows with the rows under them. */
interface Details {
    readonly rows: readonly RawRow[]
    readonly children?: ChildRows
}

/** The detail rows of one statement, taken by the open group that they are in. */
class DetailRows {
    readonly #parts: AsyncIterator<Details>
    #part: Details = { rows: [] }
    #at = 0
    #taken = 0

    constructor(parts: AsyncIterable<Details>) {
        this.#parts = parts[Symbol.asyncIterator]()
    }

    async #read(): Promise<boolean> {
        while (this.#at === this.#part.rows.length) {
            // The next rows need the memory of these
            this.#part = { rows: [] }
            this.#at = 0
            const { value, done } = await this.#parts.next()
            if (done) return false
            this.#part = value
        }
        return true
    }

    /** The next rows of the group with this place, or nothing when it has no more. */
    async take(leaf: number): Promise<Details | undefined> {
        if (!(await this.#read())) return
        const { rows, children } = this.#part
        const start = this.#at
        while (this.#at < rows.length && Number(rows[this.#at]?.[LEAF] ?? 0) === leaf) this.#at += 1
        this.#taken += this.#at - start
        return this.#at > start ? { rows: rows.slice(start, this.#at), children } : undefined
    }

    /** The groups told how many rows there are. A file with another number of them is wrong. */
    async check(wanted: number) {
        if (this.#taken !== wanted || (await this.#read())) {
            throw new Error(`the file has ${this.#taken} detail rows, and the groups ${wanted}`)
        }
    }

    async close() {
        await this.#parts.return?.()
    }
}

const isRow = (item: Entry | OpenGroup): item is Entry => 'row' in item
const FLAT: OpenGroup = { key: [], place: { depth: 0 }, trail: [] }

type Started = Awaited<ReturnType<typeof startRun>>

class FileRun {
    readonly #batch: number
    /** The stream of the groups, from its start: an error closes it. */
    #held?: GroupStream
    readonly #answer: number

    constructor(
        readonly input: RunInput,
        readonly started: Started,
        readonly mostRows: number,
        readonly manyGroups: number
    ) {
        const { length } = input.spec.plan.columns
        this.#batch = Math.max(1, Math.min(BATCH_ROWS, Math.floor(BATCH_CELLS / length)))
        this.#answer = Math.min(ANSWER_ROWS, this.#batch)
    }

    #compileDetails(
        leaves: LeafRows['leaves'] | undefined,
        limit: number,
        wholes?: Wholes,
        { after = new Map(), mostText }: NonNullable<Parameters<PageOf>[2]> = {}
    ) {
        const { report } = this.started
        const rows = leaves === undefined ? undefined : { leaves, after }
        const input = { viewSort: report.viewSort, limit, rows, wholes, isFile: true, mostText }
        return withFacts(() => compilePage(report.rows(), input))
    }

    async #flat() {
        const { facts, report, parts } = this.started
        const { rows: totals, level, currencies, wholes, probes } = await report.readTotals()
        const count = totals.reduce((sum, row) => sum + Number(row.cnt ?? 0), 0)
        const known = wholesOf(wholes, currencies.length, totals)
        const page = await this.#compileDetails(undefined, count, known)
        const shape: GroupedShape = {
            ...report.shape(page, { levels: [level], currencies }, parts),
            openings: new Map(),
            isFilled: () => false,
        }
        return {
            shape,
            totals,
            assembly: new Assembly(shape, { totals, under: () => [] }),
            conditions: markedPlaces(probes, totals),
            notices: [],
            streamed: undefined,
            // The detail rows are in no group
            flat: { group: { ...FLAT, trail: [{ cnt: count }] }, page },
            pageOf: async () => page,
            reserve: () => {},
            release: () => {},
            facts,
        }
    }

    async #readLevels(pivot: Awaited<ReturnType<typeof readPivot>>, isEmpty: boolean) {
        const { facts, report } = this.started
        const input = {
            expansion: report.expansion,
            isEmpty,
            pivot: pivot?.columns,
            limit: this.mostRows,
            readCursor: () => undefined,
        }
        const plan = await withFacts(() => compileGroups(report.rows(), input))
        const rows = new PackedRows(plan.currencies.length)
        for await (const batch of facts.stream<RawRow>(plan.statement, this.#answer)) {
            for (const row of batch) {
                const isOver = Number(row[LEVEL]) > 0 && Number(row.seen) > this.mostRows
                if (isOver) throw new PastRows({ topics: [] })
                lengthOf(row)
                rows.push(row)
            }
        }
        return { plan, rows }
    }

    /** The groups as a stream. Only a report with groups and detail rows has this form. */
    async #openStream(isEmpty: boolean): Promise<OpenedStream> {
        const { facts, report } = this.started
        const input = { expansion: report.expansion, isEmpty }
        const plan = await withFacts(() => compileStream(report.rows(), input))
        // A group row has no long text, and with few rows in an answer the many groups take many turns with the server
        const answers = facts.stream<RawRow>(plan.statement, GROUP_ANSWER)
        const stream = new GroupStream(answers, plan.currencies.length, lengthOf)
        this.#held = stream
        /** Reads the same statement one more time. */
        const again = () => this.#openStream(isEmpty)
        /** One row for each class of the groups of the stream. */
        const classes = async () =>
            facts.all<RawRow>(await withFacts(() => compileClasses(report.rows(), input)))
        return { plan, stream, again, classes }
    }

    /**
     * The groups of a report with groups and detail rows. A few are kept, as those of each other report. With more of them,
     * the rows of the file come from the stream of the groups, and the memory does not grow with their number.
     */
    async #readPlain() {
        /** Reads the totals, and group rows until there are enough to tell that they are many. */
        const start = async (isEmpty: boolean) => {
            const found = await this.#openStream(isEmpty)
            const { stream } = found
            const isFew = () => stream.pending <= this.manyGroups && stream.textRead < BUFFER_TEXT
            while (!stream.isDone && isFew()) await stream.fill(stream.pending + 1)
            return found
        }
        let found = await start(false)
        // With no row at all, the sources tell the currency of the total
        if (found.stream.totals.length === 0) {
            await found.stream.close()
            found = await start(true)
        }
        const { plan, stream } = found
        const rows = new PackedRows(plan.currencies.length)
        // A stream gives the groups of one currency after those of another, in the order of SQL. The assembly takes the
        // currencies in the order of their texts, which differs for a few unusual codes: then the groups are kept
        const codes = stream.totals.map(row => keyText(groupKeyOf(row, 0, plan.currencies.length)))
        const isInOrder = codes.every((code, i) => i === 0 || (codes[i - 1] ?? '') < code)
        const isLong = stream.textRead >= BUFFER_TEXT
        const isMany = stream.pending > this.manyGroups && !isLong && isInOrder
        // Groups with long texts are kept packed, and are refused when they do not fit
        if (!isMany) await stream.drain(row => rows.push(row))
        for (const total of stream.totals) rows.push(total)
        const { again, classes } = found
        const streamed = isMany ? { open: stream, again, classes } : undefined
        return { plan, rows, streamed }
    }

    async #grouped() {
        const { facts, report, parts } = this.started
        const openings = await readOpenings(facts)
        const pivot = await readPivot(facts)
        const { layout: sections } = this.input.spec.plan.spec
        const isPlain = !pivot && !sections && this.input.spec.plan.nest.length === 0
        const read = async () => {
            if (isPlain) return this.#readPlain()
            const found = await this.#readLevels(pivot, false)
            // With no row at all, the sources tell the currency of the total
            const filled =
                found.rows.totals.length > 0 ? found : await this.#readLevels(pivot, true)
            return { ...filled, streamed: undefined }
        }
        const { plan, rows, streamed } = await read()
        const { totals } = rows
        const { levels, currencies, isFilled } = plan
        const count = currencies.length
        const layout = await readLayout(facts, plan, [...totals, ...this.#sections(rows)])
        const page = await this.#compileDetails([], 0)
        const shape: GroupedShape = {
            ...report.shape(page, { levels, currencies, layout }, parts),
            openings,
            isFilled,
            pivot,
        }
        return {
            shape,
            totals,
            assembly: new Assembly(shape, rows),
            /** Set for a report with many groups. */
            streamed,
            conditions: [...markedPlaces(plan.probes, totals), ...(layout?.conditions ?? [])],
            notices: pivotNotices(pivot),
            flat: undefined,
            pageOf: ((leaves, limit, options?) => {
                const wholes = wholesOf(plan.wholes, count, totals)
                return this.#compileDetails(leaves, limit, wholes, options)
            }) satisfies PageOf,
            reserve: (bytes: number) => rows.reserve(bytes),
            release: () => rows.release(),
            facts,
        }
    }

    /** The groups that a layout shows. */
    *#sections(rows: PackedRows): Generator<RawRow> {
        const { layout } = this.input.spec.plan.spec
        if (!layout) return
        const textOf = (key: GroupKey) => JSON.stringify(key)
        const named = new Set(
            rows.totals.flatMap(total =>
                layout.flatMap(({ section, key }) =>
                    section ? [textOf(sectionKeyOf(key, total, rows.currencies))] : []
                )
            )
        )
        for (const row of rows.outer()) {
            if (named.has(textOf(groupKeyOf(row, 1, rows.currencies)))) yield row
        }
    }

    /**
     * What the file of a report with many groups holds, from a statement that has one row for each class of groups. A
     * pass over all the groups would hold back the first byte of the file.
     */
    #tallyOf(
        classes: readonly RawRow[],
        shape: GroupedShape,
        totals: readonly RawRow[],
        tally: Tally
    ) {
        const alone = new Assembly(shape, { totals, under: () => [] })
        let details = 0
        // With no groups under them, these are the rows of the totals
        for (const item of alone.items()) if (isRow(item)) tally.add(item)
        for (const row of classes) {
            for (const item of alone.ownItems(row, Number(row[LEVEL]))) {
                if (isRow(item)) tally.add(item, Number(row.tally_groups))
                else details += Number(row.tally_rows)
            }
        }
        return { tally, leaves: undefined, details }
    }

    async open(): Promise<ReportFile> {
        try {
            return await this.#file()
        } catch (error) {
            // The rows of the file close it, and they did not start
            await this.#held?.close()
            throw error
        }
    }

    async #file(): Promise<ReportFile> {
        const { input, mostRows } = this
        const { plan } = input.spec
        const parts = plan.groups.length > 0 ? await this.#grouped() : await this.#flat()
        const { shape, totals, assembly, facts, flat, streamed } = parts
        const columns = await columnsOf(shape, totals)
        let first = streamed?.open
        const items = (): Items => {
            if (!streamed) {
                return (function* () {
                    if (flat) yield flat.group
                    yield* assembly.items()
                })()
            }
            const open = first
            first = undefined
            return this.#fromStream(shape, open ?? streamed.again)
        }
        const rowsIn = (group: OpenGroup) =>
            shape.pivot ? 0 : Number(group.trail.at(-1)?.cnt ?? 0)

        // With a closed group, the classes do not tell which groups show
        const { expandAll, collapse } = input.options
        const classes = expandAll && !collapse?.length ? await streamed?.classes() : undefined

        const hasLayout = Boolean(plan.spec.layout)
        // The groups in the order of the file. The facts that their cells need are read here, so no later pass stops for one
        const groups = await withFacts(async () => {
            const turn = shortTurns()
            const tally = new Tally(columns, hasLayout)
            if (classes) {
                const counted = this.#tallyOf(classes, shape, totals, tally)
                if (tally.size + counted.details > mostRows) throw new PastRows({ topics: [] })
                return counted
            }
            // A report with many groups keeps no list of them
            const leaves = streamed ? undefined : new OpenKeys(parts.reserve)
            let details = 0
            for await (const item of items()) {
                await turn()
                if (isRow(item)) tally.add(item)
                else if (rowsIn(item) > 0) {
                    leaves?.push(item.key)
                    details += rowsIn(item)
                }
                if (tally.size + details > mostRows) throw new PastRows({ topics: [] })
            }
            return { tally, leaves: leaves?.list, details }
        })
        const { leaves, details } = groups
        // With many groups, this page tells only what all detail rows have
        const page = await parts.pageOf(leaves, details)
        const whole = async function* (this: FileRun) {
            const rows = this.#parts(page, details)
            yield { items: items(), details, probes: page.probes, parts: rows }
        }.bind(this)
        const windows = streamed ? () => this.#windows(items(), rowsIn, parts.pageOf) : whole
        const walk = () => this.#walk({ windows, rowsIn, assembly })

        let { tally } = groups
        let [count, hasRows] = [tally.shown + details, tally.hasRows || details > 0]
        if (plan.nest.length > 0 && details > 0) {
            // Only the child rows tell how many they are, so they are read two times
            tally = new Tally(columns, hasLayout)
            for await (const { entries } of walk()) {
                for (const entry of entries) tally.add(entry)
                if (tally.size > mostRows) throw new PastRows({ topics: [] })
            }
            ;[count, hasRows] = [tally.shown, tally.hasRows]
        } else if (details > 0) {
            // With many groups, a hidden one can have rows: only the windows have just the rows of the file
            // The windows take the stream of the groups, so they start only when they are read
            const inWindows = streamed && { windows, pageOf: parts.pageOf }
            await this.#addCodes(tally, page, shape, inWindows)
        }
        const { twoCurrencies } = tally
        const last = new Tally(columns, hasLayout)
        for (const at of parts.conditions) last.conditions.add(at)
        return {
            head: { columns, ...(await headerOf(input, facts)) },
            twoCurrencies,
            hasRows,
            count: hasRows ? count : 0,
            async *rows() {
                try {
                    for await (const { entries, conditions } of walk()) {
                        for (const entry of entries) last.add(entry)
                        for (const at of conditions) last.conditions.add(at)
                        yield entries.map(({ row }) => row)
                    }
                } catch (error) {
                    throw runError(error)
                } finally {
                    parts.release()
                }
            },
            notices: () => {
                const { mixed, conditions } = last
                const { notices } = parts
                return noticesFor(input.spec, { shape, columns }, { mixed, conditions, notices })
            },
        }
    }

    /** The currencies of the detail rows that no total tells. */
    async #addCodes(
        tally: Tally,
        { codes, cells }: PagePlan,
        shape: GroupedShape,
        inWindows?: { windows: () => AsyncIterable<Window>; pageOf: PageOf }
    ) {
        const { facts } = this.started
        for (const { plan, code } of cells) {
            const { id } = plan.column
            if (!code || !('source' in code) || !shape.carried.has(id)) continue
            if (plan.column.detail === 'blank') continue
            tally.addCode(id, await withFacts(() => facts.currencyOf(code.source)))
        }
        if (!codes) return
        const add = async ({ statement, columns }: CodesPlan) => {
            const [row = {}] = await facts.all<RawRow>(statement)
            for (const { id, names } of columns) {
                for (const name of names) tally.addCode(id, row[name])
            }
        }
        if (!inWindows) return add(codes)
        for await (const { leaves, details } of inWindows.windows()) {
            if (!leaves || details === 0) continue
            const page = await inWindows.pageOf(leaves, details)
            if (page.codes) await add(page.codes)
        }
    }

    async *#parts({ statement }: PagePlan, count: number): AsyncGenerator<Details> {
        if (count === 0) return
        const { facts } = this.started
        let rows: RawRow[] = []
        let length = 0
        for await (const answer of facts.stream<RawRow>(statement, this.#answer)) {
            for (const row of answer) {
                rows.push(row)
                length += lengthOf(row)
            }
            if (rows.length < this.#batch && length < BATCH_TEXT) continue
            yield* this.#withChildren(rows)
            rows = []
            length = 0
        }
        if (rows.length > 0) yield* this.#withChildren(rows)
    }

    /**
     * All child rows of these parents, or nothing when they are too many or too long. The rows of a cut read end with this
     * function: `#withChildren` calls itself, and would have those of each call in memory.
     */
    async #childrenOf(rows: readonly RawRow[]): Promise<ChildRows | undefined> {
        const { facts } = this.started
        const mostBytes = Math.floor(CHILD_BYTES / facts.plan.nest.length)
        const children = await readChildren(facts, rows, { cap: CHILD_ROWS, mostBytes })
        return children.notices.length === 0 ? children : undefined
    }

    async *#withChildren(rows: readonly RawRow[]): AsyncGenerator<Details> {
        if (this.started.facts.plan.nest.length === 0) {
            yield { rows }
            return
        }
        const children = await this.#childrenOf(rows)
        if (children) {
            yield { rows, children }
            return
        }
        // Fewer parents at one time
        if (rows.length === 1) throw new TooManyChildRows()
        const half = Math.ceil(rows.length / 2)
        yield* this.#withChildren(rows.slice(0, half))
        yield* this.#withChildren(rows.slice(half))
    }

    /** The rows of the file in batches, and the conditions that their detail rows mark. */
    async *#walk({ windows, rowsIn, assembly }: Way): AsyncGenerator<Batch> {
        let batch: Batch = { entries: [], conditions: [] }
        let length = 0
        const add = (entry: Entry) => {
            batch.entries.push(entry)
            length += entry.row.label.length + textLength(entry.row.cells)
        }
        const isFull = () => batch.entries.length >= this.#batch || length >= BATCH_TEXT
        const take = () => {
            const full = batch
            batch = { entries: [], conditions: [] }
            length = 0
            return full
        }
        const turn = shortTurns()
        for await (const window of windows()) {
            const details = new DetailRows(window.parts)
            let leaf = 0
            try {
                for await (const item of window.items) {
                    await turn()
                    if (isRow(item)) add(item)
                    else if (rowsIn(item) > 0) {
                        for (;;) {
                            const part = await details.take(leaf)
                            if (!part) break
                            const { rows, children } = part
                            batch.conditions.push(...markedPlaces(window.probes, rows))
                            // A part can have many rows with long texts, and a batch not
                            for (let at = 0; at < rows.length; at += this.#answer) {
                                const some = rows.slice(at, at + this.#answer)
                                const added = await withFacts(() =>
                                    some.flatMap(row => assembly.details(item, row, children))
                                )
                                for (const entry of added) add(entry)
                                if (isFull()) yield take()
                            }
                        }
                        leaf += 1
                    }
                    if (isFull()) yield take()
                }
                await details.check(window.details)
            } finally {
                await details.close()
            }
        }
        yield batch
    }

    /** The items of a report with many groups, as the statement of its groups gives them. */
    async *#fromStream(
        shape: GroupedShape,
        from: GroupStream | (() => Promise<{ stream: GroupStream }>)
    ): AsyncGenerator<Entry | OpenGroup> {
        const stream = typeof from === 'function' ? (await from()).stream : from
        try {
            // The totals are the first rows
            await stream.fill()
            const items = new Assembly(shape, stream).items()
            for (;;) {
                await stream.ahead()
                const { value, done } = items.next()
                if (done) break
                yield value
            }
            // A file with groups left out is wrong
            await stream.fill(1)
            if (stream.pending > 0) throw new Error('the file has not all groups of the report')
        } finally {
            await stream.close()
        }
    }

    /**
     * Some items at a time, with the detail rows of their open groups. The stream of the groups stays open, so one
     * statement gives the rows of a window, and no second stream.
     */
    async *#windows(
        items: Items,
        rowsIn: (group: OpenGroup) => number,
        pageOf: PageOf
    ): AsyncGenerator<Window> {
        let held: (Entry | OpenGroup)[] = []
        let leaves: GroupKey[] = []
        let details = 0
        const window = async () => {
            // Not run: it tells what all detail rows have
            const page = await pageOf(leaves, Math.min(details, WINDOW_ROWS))
            const parts = this.#windowParts({ leaves, details }, pageOf)
            const made = { items: held, leaves, details, probes: page.probes, parts }
            held = []
            leaves = []
            details = 0
            return made
        }
        for await (const item of items) {
            const count = isRow(item) ? 0 : rowsIn(item)
            // A group with many rows has a window of its own
            if (details > 0 && details + count > WINDOW_ROWS) yield await window()
            held.push(item)
            if (!isRow(item) && count > 0) {
                leaves.push(item.key)
                details += count
            }
            if (held.length >= WINDOW_ITEMS) yield await window()
        }
        if (held.length > 0) yield await window()
    }

    /**
     * The detail rows of a window. The stream of the groups is the one stream of the read, so each answer here is whole
     * in memory: the statement ends it at a length of text, and the next one starts after its last row.
     */
    async *#windowParts(
        { leaves, details }: { leaves: readonly GroupKey[]; details: number },
        pageOf: PageOf
    ): AsyncGenerator<Details> {
        const { facts } = this.started
        let after: LeafRows['after'] = new Map()
        /** The place of the first group that can have more rows. */
        let from = 0
        for (let taken = 0; taken < details; ) {
            const options = { after, mostText: WINDOW_TEXT }
            const page = await pageOf(leaves.slice(from), WINDOW_ROWS, options)
            const found = await facts.all<RawRow>(page.statement)
            const last = found.at(-1)
            // The check of the file then finds too few rows
            if (!last) return
            const sorted = page.keys.map(({ name }) => name).filter(name => name !== ROW_ID)
            const place = from + Number(last[LEAF] ?? 0)
            after = new Map([[0, keyValuesOf(page.keys, last)]])
            const rows = found.map(row => {
                const kept = { ...row, [LEAF]: from + Number(row[LEAF] ?? 0) } as Record<
                    string,
                    RawRow[string]
                >
                // Only the next statement reads these, and a file with few groups has none
                for (const name of sorted) delete kept[name]
                delete kept.rowsize
                delete kept.rowsbefore
                lengthOf(kept)
                return kept
            })
            from = place
            taken += rows.length
            yield { rows }
        }
    }
}

type Items = Iterable<Entry | OpenGroup> | AsyncIterable<Entry | OpenGroup>

/** The stream of the groups of a report, and how to read it one more time. */
interface OpenedStream {
    readonly plan: ReturnType<typeof compileStream>
    readonly stream: GroupStream
    readonly again: () => Promise<OpenedStream>
    readonly classes: () => Promise<readonly RawRow[]>
}

type PageOf = (
    leaves: LeafRows['leaves'] | undefined,
    limit: number,
    options?: { after?: LeafRows['after']; mostText?: number }
) => Promise<PagePlan>

type Wholes = ReturnType<typeof wholesOf>

interface Batch {
    readonly entries: Entry[]
    readonly conditions: string[]
}

/** Some items of a file in their order, and the detail rows of their open groups. */
interface Window {
    readonly items: Items
    /** The open groups of the items that have detail rows. */
    readonly leaves?: readonly GroupKey[]
    /** The number of the detail rows. */
    readonly details: number
    readonly probes: PagePlan['probes']
    readonly parts: AsyncIterable<Details>
}

interface Way {
    readonly windows: () => AsyncIterable<Window>
    /** The number of the detail rows of an open group. */
    readonly rowsIn: (group: OpenGroup) => number
    readonly assembly: Assembly
}

/** Reads what comes before the first row. More than `mostRows` rows, also the hidden ones, is `PastRows`. */
export async function openReport(
    input: RunInput,
    mostRows: number,
    manyGroups = MANY_GROUPS
): Promise<ReportFile> {
    try {
        return await new FileRun(input, await startRun(input), mostRows, manyGroups).open()
    } catch (error) {
        throw runError(error)
    }
}
