import { useFormErrors } from '@tinycld/core/client/ui/form'
import type { ReportBuilder } from './use-report-builder'

/**
 * The refusal of one part of the draft. The component that shows it subscribes to the errors: the check of a list ends
 * after the change that started it, and a part that reads `builder.form.formState` is then not drawn again.
 */
export function useBuilderError(builder: ReportBuilder, path: string): string | undefined {
    const errors = useFormErrors({ control: builder.form.control })
    return messageAt(errors, path)
}

// A function of its own, so that the compiler keeps the text by the errors, which are a new object after each change
function messageAt(errors: object, path: string): string | undefined {
    let node: unknown = errors
    for (const key of path.split('.')) {
        if (typeof node !== 'object' || node === null) return undefined
        node = Reflect.get(node, key)
    }
    if (typeof node !== 'object' || node === null) return undefined
    const message: unknown = Reflect.get(node, 'message')
    return typeof message === 'string' ? message : undefined
}
