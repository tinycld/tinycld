import { checkHostRecord } from '@tinycld/core/server/internal/forms/check-record'
import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { outgoingValues } from '@tinycld/core/shared/internal/lib/web-forms/sent-values'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { expect, it } from 'vitest'

const host = hostDefSchema.parse(CORE_FORM_HOSTS[0])
const context = { today: '2026-12-24', userId: '' }
const definition = definitionSchema.parse({
    version: 1,
    pages: [{ key: 'main', title: 'Main' }],
    fields: [
        { key: 'extra', kind: 'number', page: 'main', label: 'Extra' },
        {
            key: 'parts',
            kind: 'table',
            page: 'main',
            label: 'Parts',
            columns: [
                { key: 'item', kind: 'text', label: 'Item' },
                { key: 'qty', kind: 'number', label: 'Qty' },
            ],
        },
    ],
})

it('sends a cleared number and a cleared cell as no value, which the server takes', async () => {
    const typed = { extra: '', parts: [{ id: 'r1', item: 'Bolt', qty: '' }] }
    const answers = outgoingValues(definition, host, typed, context)
    expect(answers).toEqual({ extra: null, parts: [{ id: 'r1', item: 'Bolt', qty: null }] })
    const checked = await checkHostRecord({
        host,
        definition,
        siblings: async () => [],
        record: { answers },
        old: null,
        client: { oldForm: null },
    })
    expect(checked.errors).toEqual({})
})
