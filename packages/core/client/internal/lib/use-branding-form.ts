import type { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useForm, useWatch, type z, zodResolver } from '@tinycld/core/client/ui/form'
import { useFormState } from 'react-hook-form'

type Field = 'name' | 'brand_color'
type Values = { [F in Field]?: string }

export interface BrandingSectionProps {
    /** The value on the server. Empty for none. */
    stored: string
    save: ReturnType<typeof useOrgBranding>['save']
}

/**
 * The form for one text of the branding. The field follows the server until the user changes it. Then it keeps the text
 * of the user until a save.
 */
export function useBrandingForm(
    field: Field,
    schema: z.ZodType<Values, Values>,
    { stored, save }: BrandingSectionProps
) {
    const form = useForm<Values>({
        resolver: zodResolver(schema),
        values: { [field]: stored },
        // The row changes back after a refusal, and that must not take the message away
        resetOptions: { keepDirtyValues: true, keepErrors: true },
    })
    const { control, handleSubmit, setValue, setError, clearErrors, getValues, resetField } = form
    // Not the `formState` of the form: its object changes and the form does not, so compiled code can keep an old one
    const { errors } = useFormState({ control })
    const text = useWatch({ control, name: field }) ?? ''

    const send = useMutation({
        mutationFn: ({ value }: { value: string; typed: string | undefined }) =>
            save({ [field]: value || null }),
        onSuccess: (_, { typed }) => {
            // The user can type during the save. If not, the field follows the server again.
            if (getValues(field) === typed) resetField(field, { defaultValue: stored })
        },
        onError: handleMutationErrorsWithForm({
            setError,
            getValues,
            operation: `settings.${field}`,
            rootMessage: true,
        }),
    })
    const canSave = text !== stored && !send.isPending
    const sendValues = handleSubmit(values =>
        send.mutate({ value: values[field] ?? '', typed: getValues(field) })
    )

    return {
        control,
        text,
        canSave,
        /** What no field shows, for a `FormErrorSummary`. */
        rootErrors: { root: { type: 'server', message: errors.root?.message ?? '' } },
        /**
         * For `onValueChange` of the input: a refusal is about the text before. The form itself never takes away an
         * error of the root, nor one of the field when the row changed back.
         */
        clearRefusal: () => clearErrors(),
        setText: (value: string) => {
            clearErrors()
            setValue(field, value, { shouldDirty: true, shouldValidate: true })
        },
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (canSave) void sendValues()
        },
    }
}
