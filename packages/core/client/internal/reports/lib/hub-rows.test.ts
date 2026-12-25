import { registerReportRoutes } from '@tinycld/core/client/reports/lib/report-hosts'
import { describe, expect, it } from 'vitest'
import { copyTitle, hubRows, newReportStep, reportTermsGate, slugOfSource } from './hub-rows'

describe('the package of a source', () => {
    it('is the part of the source key before the dot', () => {
        expect(slugOfSource({ key: 'zoo.animals' })).toBe('zoo')
    })

    it('is the whole key when the key has no dot', () => {
        expect(slugOfSource({ key: 'zoo' })).toBe('zoo')
    })
})

describe('reportTermsGate', () => {
    it('opens a report of a package that shows', () => {
        expect(reportTermsGate('open')).toBe('open')
    })

    it('waits while the app does not know if the package shows', () => {
        expect(reportTermsGate('loading')).toBe('wait')
    })

    it('closes a report of a package that is hidden or waits for its terms', () => {
        expect(reportTermsGate('terms')).toBe('closed')
        expect(reportTermsGate('hidden')).toBe('closed')
    })
})

describe('newReportStep', () => {
    const step = (isCatalogReady: boolean, hasSource: boolean, terms: 'open' | 'wait' | 'closed') =>
        newReportStep({ isCatalogReady, hasSource, terms })

    it('shows the catalog frame until the catalog is ready', () => {
        expect(step(false, false, 'closed')).toBe('catalog')
    })

    it('waits for the terms state of the source package', () => {
        expect(step(true, true, 'wait')).toBe('wait')
    })

    it('treats a source of a closed package as unknown', () => {
        expect(step(true, true, 'closed')).toBe('unknown-source')
        expect(step(true, false, 'open')).toBe('unknown-source')
    })

    it('opens the builder for a known source of an open package', () => {
        expect(step(true, true, 'open')).toBe('build')
    })
})

const report = (id: string, title: string, source: string, updated: number) => ({
    id,
    title,
    source,
    updated,
})

const ledger = report('r1', 'Trial Balance', 'acme.journal_lines', 1)
const sales = report('r2', 'Sales by month', 'acme.invoices', 3)
const aged = report('r3', 'Aged receivables', 'acme.invoices', 2)

const ids = (rows: { id: string }[]) => rows.map(row => row.id)
const noneClosed = new Set<string>()

describe('hubRows', () => {
    it('lists the newest change first', () => {
        const rows = hubRows([ledger, sales, aged], 'updated', noneClosed)
        expect(ids(rows)).toEqual(['r2', 'r3', 'r1'])
    })

    it('lists by title, and equal titles by id, so the list does not reshuffle', () => {
        const rows = hubRows([ledger, sales, aged], 'title', noneClosed)
        expect(ids(rows)).toEqual(['r3', 'r2', 'r1'])
        const a = report('b', 'Same', 'acme.a', 1)
        const b = report('a', 'Same', 'acme.b', 2)
        expect(ids(hubRows([a, b], 'title', noneClosed))).toEqual(['a', 'b'])
    })

    it('leaves out the reports of a closed package', () => {
        const animals = report('r4', 'Animals', 'zoo.animals', 4)
        expect(ids(hubRows([animals, sales], 'title', new Set(['zoo'])))).toEqual(['r2'])
    })

    it('leaves out the reports of a hosted source', () => {
        const undo = registerReportRoutes('zoo.', { report: id => id, newReport: key => key })
        const animals = report('r4', 'Animals', 'zoo.animals', 4)
        expect(ids(hubRows([animals, sales], 'title', noneClosed))).toEqual(['r2'])
        undo()
    })
})

describe('copyTitle', () => {
    it('names the copy after the report', () => {
        expect(copyTitle('Sales')).toBe('Copy of Sales')
    })

    it('keeps the 200 characters that the server takes, with no half of an emoji', () => {
        const long = '📈'.repeat(200)
        expect(copyTitle(long)).toBe(`Copy of ${'📈'.repeat(192)}`)
    })
})
