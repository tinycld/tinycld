import { shortDay } from '@tinycld/core/shared/internal/reports/dates'
import type { ColumnFit } from '@tinycld/core/shared/internal/reports/definition/schema'
import { cellDisplay, DEFAULT_DISPLAY } from '@tinycld/core/shared/internal/reports/format'
import type {
    CellValue,
    ResultColumn,
    ResultRow,
} from '@tinycld/core/shared/internal/reports/types'
import { describe, expect, it } from 'vitest'
import {
    CELL_PADDING,
    CH_WIDTH,
    cellTextStyle,
    deepestLabelStart,
    defaultFlexGrow,
    isFigureType,
    labelChrome,
    labelNeed,
    measureColumns,
    measureKey,
    SORT_ICON_ROOM,
    TEXT_MIN_WIDTH,
    WORD_MARGIN,
} from './column-measure'
import { CARET_ROOM, INDENT } from './report-table-layout'
import type { VisibleRow } from './rows'
import { atWidth } from './table-lines'
import { longestWordWidth, textWidth } from './text-width'

const CELL = { size: 'sm', weight: 'normal' } as const
const BOLD = { size: 'sm', weight: 'semibold' } as const
const HEADING = { size: 'xs', weight: 'semibold', uppercase: true } as const
const FLAT = { groups: 0, nests: 0 }
const GROUPED = { groups: 1, nests: 0 }

const COLUMNS: ResultColumn[] = [
    // Short headings for the label and memo, so their rows, not their headings, size them.
    { id: 'account', label: 'Date', type: 'text' },
    { id: 'number', label: 'No.', type: 'text' },
    { id: 'memo', label: 'Memo', type: 'text' },
    // A heading wider than the text floor: its longest word is its min.
    { id: 'name', label: 'Customer name', type: 'text' },
    { id: 'debit', label: 'Debit', type: 'money', currency: 'USD', sortable: true },
]

function item(
    kind: ResultRow['kind'],
    label: string,
    cells: Record<string, CellValue>,
    extra: Partial<ResultRow> = {},
    isToggle = false
): VisibleRow {
    const row: ResultRow = { id: `${kind}:${label}`, kind, depth: 1, label, cells, ...extra }
    return { row, cells, isToggle, isOpen: isToggle, isPending: false }
}

const DETAIL = item(
    'detail',
    '2026-10-02',
    { number: 'JE-41', memo: 'Reversal of JE-12 for October rent', debit: 123456 },
    { labelType: 'date', labelValue: '2026-10-02' }
)
const GROUP = item('group', '1000 Business Checking', {}, { depth: 0 }, true)
const TOTAL = item('total', 'Total', { debit: 3510000 }, { depth: 0 })

const measure = (rows: VisibleRow[], levels = GROUPED) =>
    measureColumns({ columns: COLUMNS, rows, format: DEFAULT_DISPLAY, levels })

describe('measureColumns', () => {
    it('sizes every column by its heading when there are no rows', () => {
        const m = measure([], FLAT)
        // A heading may wrap at its words: "CUSTOMER" (103) is more than the text floor (93).
        expect(m.name).toEqual({
            natural: textWidth('Customer name', HEADING) + CELL_PADDING,
            min: longestWordWidth('Customer name', HEADING) + CELL_PADDING,
            grow: 1,
        })
        // A sortable heading keeps room for its icon.
        expect(m.debit.natural).toBe(textWidth('Debit', HEADING) + SORT_ICON_ROOM + CELL_PADDING)
        const date = textWidth('Date', HEADING) + CELL_PADDING
        expect(m.account).toEqual({ natural: date, min: date, grow: 1 })
    })

    it('never cuts a figure: its min is its widest value, Total rows in semibold included', () => {
        const m = measure([DETAIL, TOTAL])
        const debit = COLUMNS[4] as ResultColumn
        const total = textWidth(cellDisplay(debit, TOTAL.row, 3510000, DEFAULT_DISPLAY).text, BOLD)
        const worst = textWidth(
            cellDisplay(debit, DETAIL.row, -9_999_999, DEFAULT_DISPLAY).text,
            CELL
        )
        expect(m.debit.natural).toBe(Math.max(total, worst) + CELL_PADDING)
        expect(m.debit.min).toBe(m.debit.natural)
        expect(m.debit.grow).toBe(0)
    })

    it('keeps the figure worst case when the first rows are short', () => {
        const small = item(
            'detail',
            '2026-10-02',
            { debit: 500 },
            { labelType: 'date', labelValue: '2026-10-02' }
        )
        const worst = (format: typeof DEFAULT_DISPLAY) =>
            textWidth(
                cellDisplay(COLUMNS[4] as ResultColumn, small.row, -9_999_999, format).text,
                CELL
            ) + CELL_PADDING
        expect(measure([small]).debit.natural).toBe(worst(DEFAULT_DISPLAY))
        // With parentheses for negatives the worst case is one character wider.
        const parens = { ...DEFAULT_DISPLAY, negative: 'parens' as const }
        const m = measureColumns({
            columns: COLUMNS,
            rows: [small],
            format: parens,
            levels: GROUPED,
        })
        expect(m.debit.natural).toBe(worst(parens))
        expect(worst(parens)).toBeGreaterThan(worst(DEFAULT_DISPLAY))
    })

    it('measures a percent column for its widest value at its own places', () => {
        const share: ResultColumn = { id: 'share', label: '%', type: 'percent' }
        const small = item('detail', 'Hay', { share: 5 })
        const natural = (column: ResultColumn) =>
            measureColumns({
                columns: [{ id: 'name', label: 'Name', type: 'text' }, column],
                rows: [small],
                format: DEFAULT_DISPLAY,
                levels: FLAT,
            }).share?.natural
        expect(natural({ ...share, scale: 2 })).toBe(textWidth('-100.00%', CELL) + CELL_PADDING)
        expect(natural({ ...share, scale: 0 })).toBe(textWidth('-100%', CELL) + CELL_PADDING)
        expect(natural(share)).toBe(textWidth('-100.0%', CELL) + CELL_PADDING)
        // A 2-place column is wide enough for its Total's "100.00%".
        expect(natural({ ...share, scale: 2 })).toBeGreaterThanOrEqual(
            textWidth('100.00%', BOLD) + CELL_PADDING
        )
    })

    it('never cuts short text, and holds long text to eight characters at the least', () => {
        const m = measure([DETAIL])
        expect(m.number.natural).toBe(textWidth('JE-41', CELL) + CELL_PADDING)
        expect(m.number.min).toBe(m.number.natural)
        expect(m.memo.natural).toBe(
            textWidth('Reversal of JE-12 for October rent', CELL) + CELL_PADDING
        )
        expect(m.memo.min).toBe(TEXT_MIN_WIDTH + CELL_PADDING)
        expect(m.memo.grow).toBe(1)
    })

    it('shrinks an all-empty column to its heading', () => {
        const m = measure([DETAIL, GROUP, TOTAL])
        expect(m.name.natural).toBe(textWidth('Customer name', HEADING) + CELL_PADDING)
    })

    it('sizes the label by its detail rows, and never cuts a typed date label', () => {
        const m = measure([DETAIL, GROUP])
        const dateNeed = INDENT + INDENT + textWidth('Sep 30, 2026', CELL) + CELL_PADDING / 2
        expect(m.account.natural).toBe(dateNeed)
        expect(m.account.min).toBe(dateNeed)
        // The open group row spans the cells after it, so it does not size the column.
        expect(m.account.natural).toBeLessThan(labelNeed(GROUP, DEFAULT_DISPLAY))
    })

    it('counts a non-detail row whose first other cell has a value: it spans nothing', () => {
        const closed = item(
            'group',
            '1000 Business Checking',
            { number: '1000' },
            { depth: 0 },
            true
        )
        expect(measure([closed]).account.natural).toBe(labelNeed(closed, DEFAULT_DISPLAY))
    })

    // spec.go Column.BlankText: a NULL cell with its `<id>@blank` text shows the text,
    // so the label does not span it, and the row sizes the label column.
    it('counts a non-detail row whose first other cell shows its blank text: it spans nothing', () => {
        const blank = item(
            'group',
            '1000 Business Checking',
            { number: null, 'number@blank': 'No number' },
            { depth: 0 },
            true
        )
        expect(measure([blank]).account.natural).toBe(labelNeed(blank, DEFAULT_DISPLAY))
        // With no text the cell is empty: the label spans it and does not size the column.
        const plain = item('group', '1000 Business Checking', { number: null }, { depth: 0 }, true)
        expect(measure([plain]).account.natural).toBeLessThan(labelNeed(plain, DEFAULT_DISPLAY))
    })

    it('lets a text label narrow to its chrome and eight characters', () => {
        const text = item('detail', 'Harbor Lane Design LLC, Accounts receivable', {})
        const m = measure([text])
        expect(m.account.min).toBe(labelChrome(GROUPED) + TEXT_MIN_WIDTH)
        expect(m.account.grow).toBe(1)
    })

    // C1: a date-time is a figure, never cut, so its column and a date-time row
    // label keep room for the widest date and time a later page may bring.
    it('keeps room for a date and a time in a date-time column and label', () => {
        const AT = '2026-01-02 03:04:00.000Z'
        const at: ResultColumn = { id: 'at', label: 'At', type: 'datetime' }
        const short = item('detail', AT, { at: AT }, { labelType: 'datetime', labelValue: AT })
        const m = measureColumns({
            columns: [COLUMNS[0] as ResultColumn, at],
            rows: [short],
            format: DEFAULT_DISPLAY,
            levels: FLAT,
        })
        const worst = textWidth('Sep 30, 2026, 12:59 PM', CELL)
        expect(m.at.natural).toBeGreaterThanOrEqual(worst + CELL_PADDING)
        expect(m.account.natural).toBeGreaterThanOrEqual(
            INDENT + short.row.depth * INDENT + worst + CELL_PADDING / 2
        )
    })
})

describe('the label chrome', () => {
    it('is the base indent, the deepest label start and pr-3', () => {
        // One group level: a detail row at 16, a group row's caret at 18.
        expect(deepestLabelStart(GROUPED)).toBe(CARET_ROOM)
        expect(labelChrome(GROUPED)).toBe(INDENT + CARET_ROOM + CELL_PADDING / 2)
        expect(labelChrome(FLAT)).toBe(INDENT + CELL_PADDING / 2)
    })

    it('counts a toggle row’s caret in its label need', () => {
        expect(labelNeed(GROUP, DEFAULT_DISPLAY)).toBe(
            INDENT + CARET_ROOM + textWidth('1000 Business Checking', BOLD) + CELL_PADDING / 2
        )
        expect(cellTextStyle('detail')).toEqual(CELL)
        expect(cellTextStyle('subtotal')).toEqual(BOLD)
    })
})

describe('measureKey', () => {
    const base = {
        runKey: 'r1',
        format: DEFAULT_DISPLAY,
        columns: COLUMNS,
        levels: GROUPED,
    }

    it('stays for the same run, columns and format', () => {
        expect(measureKey(base)).toBe(measureKey({ ...base, columns: [...COLUMNS] }))
    })

    it('changes with the run, a hidden column, the number format and the levels', () => {
        expect(measureKey({ ...base, runKey: 'r2' })).not.toBe(measureKey(base))
        expect(measureKey({ ...base, columns: COLUMNS.slice(0, 4) })).not.toBe(measureKey(base))
        expect(
            measureKey({ ...base, format: { ...DEFAULT_DISPLAY, divideBy1000: true } })
        ).not.toBe(measureKey(base))
        expect(measureKey({ ...base, levels: FLAT })).not.toBe(measureKey(base))
    })
})

describe('column fit in the measure', () => {
    // An untyped label, so the label column is text and takes settings.
    const NOTE = item('detail', 'Office supplies for the front desk', {
        number: 'JE-7',
        memo: 'Reversal of JE-12 for October rent',
        debit: 1200,
    })
    const rows = [GROUP, NOTE, TOTAL]
    const plain = measureColumns({
        columns: COLUMNS,
        rows,
        format: DEFAULT_DISPLAY,
        levels: GROUPED,
    })
    const withFits = (fits: Record<string, ColumnFit>) =>
        measureColumns({ columns: COLUMNS, rows, format: DEFAULT_DISPLAY, levels: GROUPED, fits })
    const ch = (n: number) => Math.ceil(n * CH_WIDTH) + CELL_PADDING
    const memo = plain.memo ?? { natural: 0, min: 0, grow: 0 }

    it('changes nothing without settings', () => {
        expect(withFits({})).toEqual(plain)
    })

    it('raises a text column to its minWidth, and its natural width with it', () => {
        const wide = withFits({ memo: { minWidth: '60ch' } }).memo
        expect(wide).toEqual({ natural: Math.max(memo.natural, ch(60)), min: ch(60), grow: 1 })
    })

    it('keeps the whole value with max-content and the longest word with min-content', () => {
        const m = withFits({
            memo: { minWidth: 'max-content' },
            number: { minWidth: 'min-content' },
        })
        expect(m.memo?.min).toBe(memo.natural)
        expect(m.number?.min).toBe(
            Math.max(
                longestWordWidth('No.', HEADING) + CELL_PADDING,
                longestWordWidth('JE-7', CELL) + CELL_PADDING
            )
        )
    })

    it('caps a column at maxWidth, never under its min', () => {
        const m = withFits({ memo: { maxWidth: '10ch' } }).memo
        expect(m?.max).toBe(Math.max(memo.min, ch(10)))
        expect(m?.natural).toBe(m?.max)
    })

    it('fixes a column at width', () => {
        expect(withFits({ memo: { width: '100px' } }).memo).toEqual({
            natural: 100 + CELL_PADDING,
            min: 100 + CELL_PADDING,
            max: 100 + CELL_PADDING,
            grow: 1,
        })
    })

    it('lets a wrapping column narrow to its longest word or eight letters, on two lines', () => {
        const m = withFits({ memo: { whiteSpace: 'normal' } }).memo
        const word = longestWordWidth('Reversal of JE-12 for October rent', CELL) + CELL_PADDING
        expect(m?.lines).toBe(2)
        expect(m?.min).toBe(
            Math.max(
                memo.min,
                Math.min(memo.natural, Math.max(word, TEXT_MIN_WIDTH + CELL_PADDING))
            )
        )
        expect(withFits({ memo: { whiteSpace: 'normal', lineClamp: 3 } }).memo?.lines).toBe(3)
    })

    describe('a wrapping column is never narrower than its longest word', () => {
        // "Incomprehensibilities" is wider than 5 letters and than the eight-letter floor.
        const LONG = 'Incomprehensibilities Wholesale'
        const LABEL_ROW = item('detail', LONG, { memo: LONG, name: LONG, debit: 1200 })
        const run = (fits: Record<string, ColumnFit>) =>
            measureColumns({
                columns: COLUMNS,
                rows: [LABEL_ROW],
                format: DEFAULT_DISPLAY,
                levels: GROUPED,
                fits,
            })
        const cellWord = longestWordWidth(LONG, CELL) + CELL_PADDING
        const labelWord = INDENT + INDENT + longestWordWidth(LONG, CELL) + CELL_PADDING / 2

        it('raises a narrow minWidth or width to the longest word, with a margin', () => {
            const wrap = { whiteSpace: 'normal' } as const
            const m = run({
                account: { ...wrap, minWidth: '5ch' },
                memo: { ...wrap, minWidth: '5ch' },
                name: { ...wrap, width: '5ch' },
            })
            expect(m.account?.min).toBe(labelWord + WORD_MARGIN)
            expect(m.memo?.min).toBe(cellWord + WORD_MARGIN)
            expect(m.name?.min).toBe(cellWord + WORD_MARGIN)
            for (const col of [m.account, m.memo, m.name]) {
                expect(col?.natural).toBeGreaterThanOrEqual(col?.min ?? 0)
                expect(col?.max ?? Infinity).toBeGreaterThanOrEqual(col?.min ?? 0)
            }
        })

        it('holds a % width, minWidth or maxWidth at the longest word', () => {
            const m = run({
                memo: { whiteSpace: 'normal', width: '1%' },
                name: { whiteSpace: 'normal', minWidth: '1%', maxWidth: '2%' },
            })
            for (const col of [m.memo, m.name]) {
                const at = atWidth(col ?? { natural: 0, min: 0, grow: 0 }, 390)
                expect(at.min).toBe(cellWord + WORD_MARGIN)
                expect(at.max ?? Infinity).toBeGreaterThanOrEqual(at.min)
            }
        })

        it('keeps a minWidth wider than the word as set', () => {
            expect(run({ memo: { whiteSpace: 'normal', minWidth: '60ch' } }).memo?.min).toBe(ch(60))
        })

        it('does not raise a one-line column: it ends in …', () => {
            expect(run({ memo: { minWidth: '5ch' } }).memo?.min).toBeLessThan(cellWord)
        })

        it('holds a sub-account path at its longest word, which ends after a colon', () => {
            const PATH = 'Software Subscriptions:Design Tools'
            const pathRow = item('detail', PATH, { memo: PATH, debit: 1200 })
            const wrap = { whiteSpace: 'normal', minWidth: '5ch' } as const
            const m = measureColumns({
                columns: COLUMNS,
                rows: [pathRow],
                format: DEFAULT_DISPLAY,
                levels: GROUPED,
                fits: { account: wrap, memo: wrap },
            })
            const word = textWidth('Subscriptions:', CELL)
            expect(m.account?.min).toBe(INDENT + INDENT + word + CELL_PADDING / 2 + WORD_MARGIN)
            expect(m.memo?.min).toBe(word + CELL_PADDING + WORD_MARGIN)
        })
    })

    // overflowWrap "anywhere" (CSS): a word wider than its line may break, so the
    // min-content size counts the break chances inside a word and the longest word
    // no longer holds the column.
    describe('a wrapping column set to break long words', () => {
        const LONG = 'Fitco Antidisestablishmentarianism Wholesale'
        const LONG_ROW = item('detail', LONG, { memo: LONG, name: LONG, debit: 1200 })
        const run = (fits: Record<string, ColumnFit>) =>
            measureColumns({
                columns: COLUMNS,
                rows: [LONG_ROW],
                format: DEFAULT_DISPLAY,
                levels: GROUPED,
                fits,
            })
        const breaks = { whiteSpace: 'normal', overflowWrap: 'anywhere' } as const
        const cellWord = longestWordWidth(LONG, CELL) + CELL_PADDING
        const floor = TEXT_MIN_WIDTH + CELL_PADDING

        it('narrows to the eight-letter floor, not its longest word, and keeps its natural width', () => {
            // The word is much wider than eight letters, so the two rules differ.
            expect(cellWord).toBeGreaterThan(floor + 40)
            const m = run({ memo: breaks, account: breaks })
            expect(m.memo?.min).toBe(floor)
            expect(m.memo?.natural).toBe(textWidth(LONG, CELL) + CELL_PADDING)
            expect(m.memo?.lines).toBe(2)
            // The label column takes the same rule over its chrome.
            expect(m.account?.min).toBe(labelChrome(GROUPED) + TEXT_MIN_WIDTH)
            // Without the setting the same column is held at its longest word.
            expect(run({ memo: { whiteSpace: 'normal' } }).memo?.min).toBe(cellWord + WORD_MARGIN)
        })

        it('keeps a minWidth wider than the floor as set, never raised to the word', () => {
            expect(ch(12)).toBeGreaterThan(floor)
            expect(ch(12)).toBeLessThan(cellWord)
            expect(run({ memo: { ...breaks, minWidth: '12ch' } }).memo?.min).toBe(ch(12))
        })

        it("still holds the heading's longest word", () => {
            // "CUSTOMER" is wider than the floor and narrower than the row's word.
            const headingWord = longestWordWidth('Customer name', HEADING) + CELL_PADDING
            expect(headingWord).toBeGreaterThan(floor)
            expect(headingWord).toBeLessThan(cellWord)
            expect(run({ name: breaks }).name?.min).toBe(headingWord)
        })
    })

    it('keeps a % for the fit to resolve at the line width', () => {
        expect(withFits({ memo: { width: '25%' } }).memo).toEqual({ ...memo, pct: { width: 0.25 } })
        expect(withFits({ memo: { minWidth: '10%', maxWidth: '40%' } }).memo?.pct).toEqual({
            min: 0.1,
            max: 0.4,
        })
    })

    it('takes flexGrow on a text column and on a figure', () => {
        expect(withFits({ memo: { flexGrow: 3 } }).memo).toEqual({ ...memo, grow: 3 })
        expect(withFits({ debit: { flexGrow: 2 } }).debit).toEqual({ ...plain.debit, grow: 2 })
    })

    it('holds a figure at its whole value under every setting', () => {
        const debit = plain.debit ?? { natural: 0, min: 0, grow: 0 }
        const floor = debit.min
        const held = { natural: floor, min: floor, max: floor, grow: 0 }
        // A width under the floor, and wrap settings: never narrower, never wrapped.
        expect(
            withFits({
                debit: {
                    width: '2ch',
                    whiteSpace: 'normal',
                    lineClamp: 2,
                    overflowWrap: 'anywhere',
                },
            }).debit
        ).toEqual(held)
        // A cap under the floor is held at the floor.
        expect(withFits({ debit: { maxWidth: '2ch' } }).debit).toEqual(held)
        // A width above the floor is taken, with the cell's padding.
        expect(ch(40)).toBeGreaterThan(floor)
        expect(withFits({ debit: { width: '40ch' } }).debit).toEqual({
            natural: ch(40),
            min: ch(40),
            max: ch(40),
            grow: 0,
        })
        // minWidth widens.
        expect(withFits({ debit: { minWidth: '40ch' } }).debit).toEqual({
            natural: ch(40),
            min: ch(40),
            grow: 0,
        })
        expect(withFits({ debit: { maxWidth: '40ch' } }).debit).toEqual({ ...debit, max: ch(40) })
        // On a figure each of these means the whole value.
        for (const minWidth of ['6ch', 'auto', 'min-content', 'max-content']) {
            expect(withFits({ debit: { minWidth } }).debit).toEqual(debit)
        }
        // A % width is resolved at the line, never under the floor.
        const pct = withFits({ debit: { width: '25%' } }).debit ?? debit
        expect(pct).toEqual({ ...debit, pct: { width: 0.25 } })
        expect(atWidth(pct, 200).min).toBe(floor)
        const wide = atWidth(pct, 2000)
        expect([wide.natural, wide.min, wide.max]).toEqual([500, 500, 500])
    })

    it('pads a label length with the label chrome', () => {
        expect(withFits({ account: { width: '20ch' } }).account?.min).toBe(
            Math.ceil(20 * CH_WIDTH) + labelChrome(GROUPED)
        )
    })

    it('never cuts a typed label, whatever its setting', () => {
        const typed = [GROUP, DETAIL, TOTAL]
        const base = measureColumns({
            columns: COLUMNS,
            rows: typed,
            format: DEFAULT_DISPLAY,
            levels: GROUPED,
        })
        const set = measureColumns({
            columns: COLUMNS,
            rows: typed,
            format: DEFAULT_DISPLAY,
            levels: GROUPED,
            fits: { account: { width: '2ch' } },
        })
        const account = base.account ?? { natural: 0, min: 0, grow: 0 }
        expect(set.account).toEqual({ ...account, natural: account.min, max: account.min })
        const wrapped = measureColumns({
            columns: COLUMNS,
            rows: typed,
            format: DEFAULT_DISPLAY,
            levels: GROUPED,
            fits: { account: { whiteSpace: 'normal', lineClamp: 2 } },
        })
        expect(wrapped.account).toEqual(account)
    })

    describe('every kind of figure', () => {
        const PIVOT: ResultColumn[] = [
            { id: 'account', label: 'Account', type: 'text' },
            { id: 'note_q1', label: 'Q1', type: 'text', pivot: { cell: 'note', key: 'q1' } },
            {
                id: 'amount_q1',
                label: 'Q1',
                type: 'money',
                currency: 'USD',
                pivot: { cell: 'amount', key: 'q1' },
            },
        ]
        const COUNT: ResultColumn[] = [
            { id: 'name', label: 'Name', type: 'text' },
            { id: 'count', label: 'Count', type: 'text', totalType: 'number' },
        ]
        const FIGURE_FIRST: ResultColumn[] = [
            { id: 'amount', label: 'Amt', type: 'money', currency: 'USD' },
            { id: 'memo', label: 'Memo', type: 'text' },
        ]
        const cases = [
            {
                kind: 'a pivot cell column',
                columns: PIVOT,
                rows: [item('detail', 'Rent', { note_q1: 'Paid late', amount_q1: 1200 })],
                levels: FLAT,
                id: 'amount_q1',
                fitKey: 'amount',
                pad: CELL_PADDING,
            },
            {
                kind: 'a count column',
                columns: COUNT,
                rows: [
                    item('detail', 'Hay', { name: 'Hay', count: 'Hay' }),
                    item('subtotal', 'Subtotal', { count: 3 }, { depth: 0 }),
                ],
                levels: GROUPED,
                id: 'count',
                fitKey: 'count',
                pad: CELL_PADDING,
            },
            {
                kind: 'a figure-typed first column',
                columns: FIGURE_FIRST,
                rows: [item('detail', '$12,345.67 paid in full on account', { memo: 'x' })],
                levels: FLAT,
                id: 'amount',
                fitKey: 'amount',
                pad: labelChrome(FLAT),
            },
            {
                kind: 'a typed label column',
                columns: COLUMNS,
                rows: [GROUP, DETAIL, TOTAL],
                levels: GROUPED,
                id: 'account',
                fitKey: 'account',
                pad: labelChrome(GROUPED),
            },
        ]

        it.each(cases)('holds $kind at its whole value and lets minWidth widen it', ({
            columns,
            rows,
            levels,
            id,
            fitKey,
            pad,
        }) => {
            const run = (fits?: Record<string, ColumnFit>) =>
                measureColumns({ columns, rows, format: DEFAULT_DISPLAY, levels, fits })[id]
            const base = run() ?? { natural: 0, min: 0, grow: 0 }
            expect(Math.ceil(2 * CH_WIDTH) + pad).toBeLessThan(base.min)
            const narrow = run({ [fitKey]: { width: '2ch' } })
            expect([narrow?.natural, narrow?.min, narrow?.max]).toEqual([
                base.min,
                base.min,
                base.min,
            ])
            const wide = run({ [fitKey]: { minWidth: '60ch' } })
            expect(wide?.min).toBe(Math.ceil(60 * CH_WIDTH) + pad)
            expect(wide?.max).toBeUndefined()
        })
    })

    it('never cuts a label column of figures, even when its rows carry no label type', () => {
        const columns: ResultColumn[] = [
            { id: 'amount', label: 'Amt', type: 'money', currency: 'USD' },
            { id: 'memo', label: 'Memo', type: 'text' },
        ]
        const row = item('detail', '$12,345.67 paid in full on account', { memo: 'x' })
        const m = measureColumns({ columns, rows: [row], format: DEFAULT_DISPLAY, levels: FLAT })
        expect(m.amount?.min).toBe(labelNeed(row, DEFAULT_DISPLAY))
        expect(isFigureType('money')).toBe(true)
        expect(isFigureType('text')).toBe(false)
    })

    it('gives the label column and text a default share of 1, other figures 0', () => {
        expect(defaultFlexGrow({ isLabel: true, isFigure: true })).toBe(1)
        expect(defaultFlexGrow({ isLabel: true, isFigure: false })).toBe(1)
        expect(defaultFlexGrow({ isLabel: false, isFigure: false })).toBe(1)
        expect(defaultFlexGrow({ isLabel: false, isFigure: true })).toBe(0)
        const columns: ResultColumn[] = [
            { id: 'amount', label: 'Amt', type: 'money', currency: 'USD' },
            { id: 'debit', label: 'Debit', type: 'money', currency: 'USD' },
        ]
        const row = item('detail', '$12.00', { debit: 1200 })
        const m = measureColumns({ columns, rows: [row], format: DEFAULT_DISPLAY, levels: FLAT })
        expect(m.amount?.grow).toBe(defaultFlexGrow({ isLabel: true, isFigure: true }))
        expect(m.debit?.grow).toBe(defaultFlexGrow({ isLabel: false, isFigure: true }))
    })

    it('reads a pivot cell column’s fit from its spec column', () => {
        const columns: ResultColumn[] = [
            { id: 'account', label: 'Account', type: 'text' },
            { id: 'note_q1', label: 'Q1', type: 'text', pivot: { cell: 'note', key: 'q1' } },
            {
                id: 'amount_q1',
                label: 'Q1',
                type: 'money',
                currency: 'USD',
                pivot: { cell: 'amount', key: 'q1' },
            },
        ]
        const row = item('detail', 'Rent', { note_q1: 'Paid late', amount_q1: 1200 })
        const run = (fits?: Record<string, ColumnFit>) =>
            measureColumns({ columns, rows: [row], format: DEFAULT_DISPLAY, levels: FLAT, fits })
        const m = run({ amount: { flexGrow: 3 }, note: { minWidth: '40ch' } })
        expect(m.amount_q1?.grow).toBe(3)
        expect(m.note_q1?.min).toBe(ch(40))
        expect(run({ amount_q1: { flexGrow: 3 } }).amount_q1?.grow).toBe(0)
    })
})

describe('measureKey with fits', () => {
    it('changes with a column fit', () => {
        const base = { runKey: 'r1', format: DEFAULT_DISPLAY, columns: COLUMNS, levels: GROUPED }
        expect(measureKey({ ...base, fits: { memo: { minWidth: '12ch' } } })).not.toBe(
            measureKey(base)
        )
        expect(measureKey({ ...base, fits: {} })).toBe(measureKey(base))
    })
})

describe('a column that is blank above a group level', () => {
    const NAME: ResultColumn = { id: 'name', label: 'Name', type: 'text' }
    const GROUP_ROW = item('group', 'Hay', { name: 'Hay' }, { depth: 0 }, true)
    const TOTAL_ROW = item('total', 'Total', { name: 'Total' }, { depth: 0 })
    const SUBTOTAL: ResultRow = { id: 's', kind: 'subtotal', depth: 0, label: '', cells: {} }
    const run = (column: ResultColumn, rows = [GROUP_ROW, TOTAL_ROW], format = DEFAULT_DISPLAY) => {
        const m = measureColumns({ columns: [NAME, column], rows, format, levels: GROUPED })
        return m[column.id] ?? { natural: 0, min: 0, grow: 0 }
    }
    const plainDue: ResultColumn = { id: 'due', label: 'Due', type: 'date' }
    const DUE: ResultColumn = { ...plainDue, blankAbove: true }
    const DAYS_2026 = Array.from({ length: 365 }, (_, i) =>
        new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
    )
    const boldDay = (day: string) =>
        textWidth(cellDisplay(DUE, GROUP_ROW.row, day, DEFAULT_DISPLAY).text, BOLD) + CELL_PADDING

    it('keeps room for every day of the year in bold for a date', () => {
        const m = run(DUE)
        for (const day of DAYS_2026) expect(boldDay(day)).toBeLessThanOrEqual(m.min)
        expect(m.natural).toBe(m.min)
    })

    it('leaves a column without the flag as wide as its heading', () => {
        expect(run(plainDue).min).toBe(longestWordWidth('Due', HEADING) + CELL_PADDING)
    })

    it('keeps room for an amount with its currency symbol, in each number format', () => {
        const cost: ResultColumn = {
            id: 'cost',
            label: 'Cost',
            type: 'money',
            currency: 'USD',
            blankAbove: true,
        }
        const worst = (format: typeof DEFAULT_DISPLAY) =>
            textWidth(cellDisplay(cost, SUBTOTAL, -9_999_999, format).text, BOLD) + CELL_PADDING
        expect(run(cost).min).toBe(worst(DEFAULT_DISPLAY))
        const parens = { ...DEFAULT_DISPLAY, negative: 'parens' as const }
        expect(run(cost, undefined, parens).min).toBe(worst(parens))
    })

    // A money column whose currency is a row cell (assemble.go currencyOfColumn:
    // `<id>@currency`), as a package's money columns come out: no fixed `currency`.
    const rowCost: ResultColumn = {
        id: 'cost',
        label: 'Cost',
        type: 'money',
        currencyCell: 'cost@currency',
        blankAbove: true,
    }

    it('keeps room for the symbol of a currency the rows carry', () => {
        const rows = [
            item('group', 'Hay', { name: 'Hay', 'cost@currency': 'CAD' }, { depth: 0 }, true),
            item('total', 'Total', { name: 'Total', 'cost@currency': 'CAD' }, { depth: 0 }),
        ]
        const cad = { ...rowCost, currency: 'CAD' }
        const worst =
            textWidth(cellDisplay(cad, SUBTOTAL, -9_999_999, DEFAULT_DISPLAY).text, BOLD) +
            CELL_PADDING
        expect(run(rowCost, rows).min).toBeGreaterThanOrEqual(worst)
    })

    it('keeps room for a currency symbol when no row carries a currency', () => {
        const bare =
            textWidth(cellDisplay(rowCost, SUBTOTAL, -9_999_999, DEFAULT_DISPLAY).text, BOLD) +
            CELL_PADDING
        expect(run(rowCost).min).toBeGreaterThan(bare)
    })

    it('keeps room for a count as the total rows draw it', () => {
        const count: ResultColumn = {
            id: 'count',
            label: 'N',
            type: 'text',
            totalType: 'number',
            blankAbove: true,
        }
        expect(run(count).min).toBe(
            textWidth(cellDisplay(count, SUBTOTAL, -99_999, DEFAULT_DISPLAY).text, BOLD) +
                CELL_PADDING
        )
    })

    it('keeps room for every month and the widest time for a date-time', () => {
        const at: ResultColumn = { id: 'at', label: 'At', type: 'datetime', blankAbove: true }
        const m = run(at)
        for (let month = 1; month <= 12; month++) {
            const day = shortDay(`2026-${String(month).padStart(2, '0')}-28`)
            expect(textWidth(`${day}, 12:59 PM`, BOLD) + CELL_PADDING).toBeLessThanOrEqual(m.min)
        }
    })

    it('leaves a text column as wide as its heading: text has no worst case', () => {
        const note: ResultColumn = { id: 'note', label: 'Note', type: 'text', blankAbove: true }
        expect(run(note).min).toBe(longestWordWidth('Note', HEADING) + CELL_PADDING)
    })

    describe('with a value on a shown row', () => {
        const VALUED = item('group', 'Hay', { name: 'Hay', due: '2026-09-30' }, { depth: 0 }, true)
        const rows = [VALUED, TOTAL_ROW]

        it('keeps the blank worst case: an item opened later is not cut', () => {
            const m = run(DUE, rows)
            for (const day of DAYS_2026) expect(boldDay(day)).toBeLessThanOrEqual(m.min)
            expect(m.min).toBeGreaterThan(run(plainDue, rows).min)
        })

        it('measures a column without the flag as before', () => {
            const shown = textWidth(shortDay('2026-09-30'), BOLD)
            const worst = textWidth(shortDay('2026-09-30'), CELL)
            const m = run(plainDue, rows)
            expect(m.min).toBe(Math.max(shown, worst) + CELL_PADDING)
            expect(m.natural).toBe(m.min)
        })
    })
})

describe('pivot columns', () => {
    const SPECIES: ResultColumn = { id: 'species', label: 'Species', type: 'text' }
    const COST: ResultColumn = { id: 'cost', label: 'Cost', type: 'money', currency: 'USD' }
    const month = (j: number, key: string): ResultColumn => ({
        id: `cost.p${j}`,
        label: key,
        type: 'text',
        pivot: { cell: 'cost', key, labelType: 'month', labelValue: key },
    })

    it('measures a month heading in words', () => {
        const m = measureColumns({
            columns: [SPECIES, month(0, '2026-01')],
            rows: [],
            format: DEFAULT_DISPLAY,
            levels: FLAT,
        })
        expect(m['cost.p0']?.natural).toBe(textWidth('Jan 2026', HEADING) + CELL_PADDING)
    })

    it('keeps the first column as the label when the total follows its pivot columns', () => {
        const measure = (columns: ResultColumn[]) =>
            measureColumns({ columns, rows: [GROUP], format: DEFAULT_DISPLAY, levels: GROUPED })
        const totalAfter = measure([SPECIES, month(0, '2026-01'), month(1, '2026-02'), COST])
        const totalFirst = measure([SPECIES, COST, month(0, '2026-01'), month(1, '2026-02')])
        expect(totalAfter.species).toEqual(totalFirst.species)
        expect(totalAfter.cost).toEqual(totalFirst.cost)
    })
})
