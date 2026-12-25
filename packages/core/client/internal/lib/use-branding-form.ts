import type { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useWatch, type z } from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { type Path, type PathValue, useFormState } from 'react-hook-form'

type Field = 'name' | 'brand_color'
type Values<F extends Field> = Record<F, string>

export interface BrandingSectionProps {
    /** The value on the server. Empty for none. */
    stored: string
    save: ReturnType<typeof useOrgBranding>['save']
}

/** The form for one text of the branding. */
export function useBrandingForm<F extends Field>(
    field: F,
    schema: z.ZodType<Values<F>, Values<F>>,
    { stored, save }: BrandingSectionProps
) {
    const live = useLiveForm<Values<F>>({
        schema,
        name: `core.branding.${field}`,
        values: { [field]: stored } as Values<F>,
        operation: `settings.${field}`,
        rootMessage: true,
    })
    const { control, setValue, clearErrors } = live.form
    // tsc does not know the paths of a generic record
    const path = field as string as Path<Values<F>>
    // Not the `formState` of the form: its object changes and the form does not, so compiled code can keep an old one
    const { errors } = useFormState({ control })
    const text = useWatch({ control, name: path }) ?? ''

    const send = useMutation({
        mutationFn: async (changes: Partial<Values<F>>) => {
            const value = changes[field]
            if (value !== undefined) await save({ [field]: value || null })
        },
        onSuccess: (_saved, changes) => live.markSaved(changes),
        onError: live.onError,
    })
    const canSave = live.isDirty && !send.isPending && !live.isReading
    const sendChanges = async () => {
        const changes = await live.changes()
        if (changes) send.mutate(changes)
    }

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
            setValue(path, value as PathValue<Values<F>, Path<Values<F>>>, {
                shouldDirty: true,
                shouldValidate: true,
            })
        },
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (canSave) void sendChanges()
        },
    }
}
