// For `use-form-edit-model.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the
// app does on each file.
import {
    orderDefinition,
    orderFormHost,
    orderTables,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import type { TableRow } from '@tinycld/core/shared/lib/forms/values'
import { FormRenderer } from './FormRenderer'
import { useEditFromChoices } from './use-form-edit'

const form1 = { id: 'o1', definition: orderDefinition }
const orders = { forms: [form1], defaultForm: form1, isReady: true }
const CONTEXT = { today: '2026-01-10', userId: 'me' }

export type OrderEdit = ReturnType<typeof useEditFromChoices>

export interface OrderEditProps {
    id: string
    /** Undefined while the record loads. */
    name: string | undefined
    /** Undefined while they load. */
    lines: TableRow[] | undefined
    positions: Record<string, number>
}

export function OrderEditPage(props: OrderEditProps & { onRender: (edit: OrderEdit) => void }) {
    const { id, name, lines, positions, onRender } = props
    const known = name === undefined ? {} : { name, subtotal: 12, form: 'o1', fields: {} }
    const edit = useEditFromChoices(
        orders,
        orderFormHost,
        { id, ...known },
        CONTEXT,
        {},
        orderTables(lines, positions)
    )
    onRender(edit)
    return (
        <FormRenderer
            host={orderFormHost}
            ui={null}
            definition={orderDefinition}
            layout="sections"
            form={edit.form}
            schemaRef={edit.schemaRef}
            context={CONTEXT}
            recordId={id}
        />
    )
}
