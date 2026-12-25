import { describe, expect, it } from 'vitest'
import { CATALOG, SALES_KEY } from './catalog-fixture'
import { draftFromSpec, specFromDraft } from './draft'

describe('the spec that the builder saves', () => {
    it('has no key with the value undefined, which a JSON field of a write cannot hold', () => {
        const draft = draftFromSpec(
            { version: 4, source: SALES_KEY, columns: [{ id: 'name', path: [{ field: 'name' }] }] },
            { title: 'T', description: '' },
            CATALOG
        )
        draft.display.layouts = [
            { width: 'mobile', tracks: 2, cells: [{ col: 'name', line: 1, start: undefined }] },
        ]
        expect(specFromDraft(draft, CATALOG).display?.layouts?.[0]?.cells[0]).toStrictEqual({
            col: 'name',
            line: 1,
        })
    })
})
