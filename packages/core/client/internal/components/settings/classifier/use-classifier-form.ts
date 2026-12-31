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
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useWatch } from '@tinycld/core/client/ui/form'
import { numberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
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
    const [{ signs, schema }] = useState(() => {
        const signs = numberSigns()
        return { signs, schema: classifierSchemaFor(signs) }
    })
    const live = useLiveForm<ClassifierValues>({
        schema,
        name: 'core.classifier',
        values: stored,
        operation: 'settings.classifier',
        rootMessage: true,
    })
    const { control, clearErrors } = live.form
    // Not the `formState` of the form: its object changes and the form does not, so compiled code can keep an old one
    const { errors } = useFormState({ control })
    const texts = useWatch({ control })

    const send = useMutation({
        mutationFn: (changes: Partial<ClassifierValues>) => save(changes),
        onSuccess: (_saved, changes) => live.markSaved(changes),
        onError: (error, changes) => live.onError(explained(error, TEXTS), changes),
    })

    // The same number in another form, such as "1,234", is no change
    const isChanged = SETTING_IDS.some(id => plainText(texts[id] ?? '', signs) !== stored[id])
    const canSave = live.isDirty && isChanged && !send.isPending && !live.isReading
    const sendChanges = async () => {
        const changes = await live.changes()
        if (changes) send.mutate(changes)
    }

    return {
        control,
        canSave,
        /** What no field shows, for a `FormErrorSummary`. */
        rootErrors: { root: { type: 'server', message: errors.root?.message ?? '' } },
        /** For `onValueChange` of each input: a refusal is about the numbers before. */
        clearRefusal: () => clearErrors('root'),
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (canSave) void sendChanges()
        },
    }
}
