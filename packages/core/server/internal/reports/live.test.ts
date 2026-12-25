import { addShippedReport } from '@tinycld/core/server/internal/reports/entries'
import { liveOfShipped } from '@tinycld/core/server/internal/reports/live'
import { describe, expect, test } from 'vitest'

const spec = { version: 4, source: 'zoo.animals', columns: [] }

addShippedReport({ key: 'zoo.live', title: 'Live', spec, revision: 1, live: true })
addShippedReport({ key: 'zoo.still', title: 'Still', spec, revision: 1 })

describe('a report that the package keeps live', () => {
    test('is live with the shipped definition, in any order of its keys', () => {
        const stored = { columns: [], source: 'zoo.animals', version: 4 }
        expect(liveOfShipped({ shipped_key: 'zoo.live', spec: stored })).toBe(true)
    })

    test.each([
        ['with another definition', { shipped_key: 'zoo.live', spec: { ...spec, emptyText: '' } }],
        ['as a copy, which has no key', { shipped_key: null, spec }],
        ['when the package did not ask', { shipped_key: 'zoo.still', spec }],
        ['when no package ships it', { shipped_key: 'zoo.gone', spec }],
    ])('is not live %s', (_, row) => {
        expect(liveOfShipped(row)).toBe(false)
    })
})
