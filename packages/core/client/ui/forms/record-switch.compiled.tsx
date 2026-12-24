// For `record-switch.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the app
// does on each file.
import {
    asFormHost,
    orderHostInput,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor, hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { FormRenderer } from './FormRenderer'
import { useEditFromChoices } from './use-form-edit'

const host = hostDefSchema.parse(orderHostInput)
const formHost = asFormHost(host)
const standard = defaultDefinitionFor(host)
const page = standard.pages[0].key
const definition = definitionSchema.parse({
    ...standard,
    fields: [
        ...standard.fields,
        { key: 'color', kind: 'text', page, label: 'Color' },
        { key: 'steps', kind: 'checklist', page, label: 'Steps' },
        {
            key: 'parts',
            kind: 'table',
            page,
            label: 'Parts',
            columns: [{ key: 'label', kind: 'text', label: 'Label' }],
        },
    ],
})
const orderForm = { id: 'o1', definition }
const choices = { forms: [orderForm], defaultForm: orderForm, isReady: true }
const CONTEXT = { today: '2026-01-10', userId: 'me' }

export type Edit = ReturnType<typeof useEditFromChoices>

export interface OrderPageProps {
    record: Record<string, unknown> & { id: string }
    /** Undefined while they load. */
    lines: TableRow[] | undefined
    onRender: (edit: Edit) => void
}

/** The page of one order, which stays when it goes to another order. */
export function OrderPage({ record, lines, onRender }: OrderPageProps) {
    const edit = useEditFromChoices(choices, formHost, record, CONTEXT, {}, orderTables(lines))
    onRender(edit)
    return (
        <FormRenderer
            host={formHost}
            ui={null}
            definition={definition}
            layout="sections"
            form={edit.form}
            schemaRef={edit.schemaRef}
            context={CONTEXT}
            recordId={record.id}
        />
    )
}
