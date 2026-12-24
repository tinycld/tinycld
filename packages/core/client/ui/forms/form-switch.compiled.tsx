// For `form-switch.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the app does
// on each file.
import { asFormHost, orderHostInput } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor, hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { FormRenderer } from './FormRenderer'
import { useCreateFromChoices } from './use-form-create'

const host = hostDefSchema.parse(orderHostInput)
const formHost = asFormHost(host)
const standard = defaultDefinitionFor(host)
const page = standard.pages[0].key

const formOf = (id: string, defaults: object) => ({
    id,
    definition: definitionSchema.parse({
        ...standard,
        fields: [
            ...standard.fields,
            { key: 'color', kind: 'text', page, label: 'Color' },
            { key: 'count', kind: 'number', page, label: 'Count' },
        ],
        defaults,
    }),
})
const first = formOf('a', { color: 'red', count: 3 })
const choices = { forms: [first, formOf('b', {})], defaultForm: first, isReady: true }
const CONTEXT = { today: '2026-01-10', userId: 'me' }

export type Create = ReturnType<typeof useCreateFromChoices>

/** The page of a new order. The form `a` has defaults for the color and the count, and `b` has none. */
export function NewOrder({ onRender }: { onRender: (create: Create) => void }) {
    const create = useCreateFromChoices(choices, formHost, 'a', CONTEXT, { name: 'Mine' })
    onRender(create)
    if (!create.definition) return null
    return (
        <FormRenderer
            host={formHost}
            ui={null}
            definition={create.definition}
            layout="sections"
            form={create.form}
            schemaRef={create.schemaRef}
            context={CONTEXT}
        />
    )
}
