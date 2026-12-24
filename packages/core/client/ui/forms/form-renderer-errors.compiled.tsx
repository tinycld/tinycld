// For `form-renderer-errors.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the
// app does on each file.
import {
    orderDefinition,
    orderFormHost,
} from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import type { UseFormReturn } from 'react-hook-form'
import { type FormLayoutKind, FormRenderer } from './FormRenderer'

const CONTEXT = { today: '2026-01-10', userId: 'me' }
const DEFINITION = {
    ...orderDefinition,
    fields: orderDefinition.fields.filter(({ key }) => key === 'name'),
}

interface OrderFormProps {
    form: UseFormReturn<FormValues>
    layout: FormLayoutKind
}

export function OrderForm({ form, layout }: OrderFormProps) {
    return (
        <FormRenderer
            host={orderFormHost}
            ui={null}
            definition={DEFINITION}
            layout={layout}
            form={form}
            context={CONTEXT}
        />
    )
}
