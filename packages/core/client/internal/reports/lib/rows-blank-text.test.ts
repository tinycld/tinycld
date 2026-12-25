import { cellDisplay, type NumberFormat } from '@tinycld/core/shared/internal/reports/format'
import type { ResultColumn, ResultRow } from '@tinycld/core/shared/internal/reports/types'
import { describe, expect, it } from 'vitest'
import { visibleRows } from './rows'

// spec.go Column.BlankText: where a column's own value is NULL, the engine sends the
// NULL cell and the text in `<id>@blank` (a detail row's cell, a group-only column's
// group row cell). The table shows the text; the value stays NULL.

const PLAIN: NumberFormat = {
    divideBy1000: false,
    withoutCents: false,
    negative: 'minus',
    negativeRed: false,
}

const BIN: ResultColumn = { id: 'bin', label: 'Bin', type: 'text', sortable: true }
const PLACE: ResultColumn = { id: 'place', label: 'Place', type: 'text', groupOnly: true }
const SITE: ResultColumn = { id: 'site', label: 'Site', type: 'relation', labelCell: 'site@label' }
const COLUMNS = [BIN, PLACE, SITE]

const row = (id: string, kind: ResultRow['kind'], cells: ResultRow['cells']): ResultRow => ({
    id,
    kind,
    depth: kind === 'detail' ? 1 : 0,
    label: id,
    cells,
})

const ROWS: ResultRow[] = [
    {
        ...row('g', 'group', { place: null, 'place@blank': 'Nowhere', bin: null }),
        expanded: true,
        canExpand: true,
        groupKey: [null],
    },
    {
        ...row('blank', 'detail', {
            bin: null,
            'bin@blank': 'No bin',
            site: null,
            'site@blank': 'No site',
        }),
        section: 'g',
    },
    {
        ...row('set', 'detail', { bin: 'A-2', site: 's1', 'site@label': 'North' }),
        section: 'g',
    },
    { ...row('sub', 'subtotal', { bin: null }), section: 'g' },
    row('total', 'total', { bin: null }),
]

const SPEC = { groups: [{ subtotals: true }] }

/** Each shown row's text of `column`, as the table's cell draws it. */
function shownText(column: ResultColumn) {
    return Object.fromEntries(
        visibleRows(ROWS, SPEC, COLUMNS).map(item => [
            item.row.id,
            cellDisplay(column, item.row, item.cells[column.id], PLAIN).text,
        ])
    )
}

describe('a column’s blank text in the table', () => {
    it('shows the text in a NULL detail cell, and the value in a set one', () => {
        expect(shownText(BIN)).toEqual({ g: '', blank: 'No bin', set: 'A-2', sub: '', total: '' })
        // The text is for display only: the row the table draws keeps the NULL value.
        const blank = visibleRows(ROWS, SPEC, COLUMNS).find(item => item.row.id === 'blank')
        expect(blank?.cells.bin).toBeNull()
    })

    it('shows a group-only column’s text on its group row', () => {
        expect(shownText(PLACE)).toEqual({ g: 'Nowhere', blank: '', set: '', sub: '', total: '' })
    })

    it('shows a link column’s text in place of (none)', () => {
        expect(shownText(SITE)).toEqual({
            g: '',
            blank: 'No site',
            set: 'North',
            sub: '',
            total: '',
        })
    })
})
