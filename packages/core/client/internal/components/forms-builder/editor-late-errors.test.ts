// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { EditorOfTest } from './editor-late-errors.compiled'

afterEach(cleanup)

const base = defaultDefinitionFor(gizmos)
const definition = definitionSchema.parse({
    ...base,
    fields: [...base.fields, { key: 'nick', kind: 'text', page: 'main', label: 'Nick' }],
    rules: [
        {
            key: 'r1',
            when: [{ field: 'nick', op: 'not_empty' }],
            actions: [{ action: 'set_value', field: 'nick', value: 'x' }],
        },
    ],
})
const row = { id: 'f1', host: gizmos.key, name: 'Widget', definition }
const nick = definition.fields.length - 1

/** The editor after saves that the server refuses, each with a message at one place of the definition. */
async function refusedAt(...places: [field: string, message: string][]) {
    const mutateAsync = vi.fn(async () => {})
    for (const [field, message] of places)
        mutateAsync.mockRejectedValueOnce(
            new FerrobaseError('rejected', message, undefined, {
                reason: 'invalid_definition',
                field: `definition.${field}`,
            })
        )
    const save = { mutateAsync, isPending: false }
    const editor = createElement(EditorOfTest, { row, host: gizmos, save })
    const page = render(createElement(QueryClientProvider, { client: new QueryClient() }, editor))
    for (const _ of places) await act(async () => fireEvent.click(page.getByTestId('save')))
    expect(mutateAsync).toHaveBeenCalledTimes(places.length)
    return (testID: string) => page.queryByTestId(testID)?.textContent ?? ''
}

it('the canvas shows a refusal of the server at its field, also the second one', async () => {
    const textOf = await refusedAt(
        [`fields.${nick}.label`, 'First'],
        [`fields.${nick}.label`, 'Second']
    )
    expect(textOf('form-field-nick-error')).toBe('Second')
})

it('a rule shows a refusal of the server at its value, also the second one', async () => {
    const textOf = await refusedAt(
        ['rules.0.actions.0.value', 'First'],
        ['rules.0.actions.0.value', 'Second']
    )
    expect(textOf('action-error')).toBe('Second')
})
