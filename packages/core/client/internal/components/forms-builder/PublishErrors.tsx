import { FormErrorSummary, useFormErrors } from '@tinycld/core/client/ui/form'
import type { PublicationValues } from '@tinycld/core/shared/internal/lib/web-forms/publication-schema'
import { type Control, useFormState } from 'react-hook-form'

/** The errors of the Publish tab. The names of its values are of the code, so no message has one. */
export function PublishErrors({ control }: { control: Control<PublicationValues> }) {
    // A server error comes into the same object, so compiled code would keep the text that it made from it
    const errors = useFormErrors({ control })
    const { isSubmitted } = useFormState({ control })
    return <FormErrorSummary errors={errors} isEnabled={isSubmitted} showFieldNames={false} />
}
