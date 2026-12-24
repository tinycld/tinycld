import {
    type ClassifierValues,
    classifierSchemaFor,
    plainText,
} from '@tinycld/core/client/internal/components/settings/classifier/classifier-schema'
import {
    SETTING_IDS,
    type useClassifierSettings,
} from '@tinycld/core/client/internal/components/settings/classifier/use-classifier-settings'
import { explained } from '@tinycld/core/client/internal/lib/refusals'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useForm, useWatch, zodResolver } from '@tinycld/core/client/ui/form'
import { numberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import { useState } from 'react'
import { useFormState } from 'react-hook-form'

export type ClassifierFormProps = Pick<ReturnType<typeof useClassifierSettings>, 'stored' | 'save'>

const TEXTS = {
    rule_denied: 'You cannot change these numbers.',
    // Another manager made the first row of a number at the same time
    conflict: 'Someone else saved these numbers. Try again.',
}

/** The form of the numbers. A field follows the server until the user changes it. */
export function useClassifierForm({ stored, save }: ClassifierFormProps) {
    // One time: the region does not change while the form is there
    const [{ signs, resolver }] = useState(() => {
        const signs = numberSigns()
        return { signs, resolver: zodResolver(classifierSchemaFor(signs)) }
    })
    const form = useForm<ClassifierValues>({
        resolver,
        values: stored,
        // The rows change back after a refusal, and that must not take the message away
        resetOptions: { keepDirtyValues: true, keepErrors: true },
    })
    const { control, handleSubmit, setError, clearErrors, getValues, resetField } = form
    // Not the `formState` of the form: its object changes and the form does not, so compiled code can keep an old one
    const { errors } = useFormState({ control })
    const texts = useWatch({ control })

    const send = useMutation({
        mutationFn: ({ patch }: { patch: Partial<ClassifierValues>; typed: ClassifierValues }) =>
            save(patch),
        onSuccess: (_, { patch, typed }) => {
            for (const id of SETTING_IDS) {
                const saved = patch[id]
                // The user can type during the save. If not, the field follows the server again.
                if (saved !== undefined && getValues(id) === typed[id]) {
                    resetField(id, { defaultValue: String(Number(saved)) })
                }
            }
        },
        onError: error => {
            handleMutationErrorsWithForm({
                setError,
                getValues,
                operation: 'settings.classifier',
                rootMessage: true,
            })(explained(error, TEXTS))
        },
    })

    const isChanged = SETTING_IDS.some(id => plainText(texts[id] ?? '', signs) !== stored[id])
    const canSave = isChanged && !send.isPending
    const sendValues = handleSubmit(values => {
        const changed = SETTING_IDS.filter(id => values[id] !== stored[id])
        const patch = Object.fromEntries(changed.map(id => [id, values[id]]))
        send.mutate({ patch, typed: getValues() })
    })

    return {
        control,
        canSave,
        /** What no field shows, for a `FormErrorSummary`. */
        rootErrors: { root: { type: 'server', message: errors.root?.message ?? '' } },
        /** For `onValueChange` of each input: a refusal is about the numbers before. */
        clearRefusal: () => clearErrors('root'),
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (canSave) void sendValues()
        },
    }
}
