import { parseFormRows } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { log } from '@tinycld/core/client/lib/logger'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => vi.restoreAllMocks())

describe('parseFormRows', () => {
    const good = { id: 'f1', definition: defaultDefinitionFor(widgetHost) }
    const bad = { id: 'f2', definition: { version: 1, pages: [] } }

    it('keeps rows whose definition parses and drops the rest', () => {
        vi.spyOn(log, 'warn').mockImplementation(() => {})
        expect(parseFormRows([good, bad]).map(r => r.id)).toEqual(['f1'])
    })
    it('reports an invalid row once, not on every parse', () => {
        const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
        const other = { ...bad, id: 'f3' }
        parseFormRows([other])
        parseFormRows([other])
        parseFormRows([other])
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledWith(
            'forms.load',
            'skipping invalid definition',
            expect.objectContaining({ id: 'f3' })
        )
    })
})
