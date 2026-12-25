import { zodResolver } from '@hookform/resolvers/zod'
import { isFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useForm } from '@tinycld/core/client/ui/form/use-form'
import { type DefaultValues, type FieldValues, type Path, useFormState } from 'react-hook-form'
import type { z } from 'zod'

interface AuthFormOptions<TValues extends FieldValues, TResult> {
    schema: z.ZodType<TValues, TValues>
    defaultValues: DefaultValues<TValues>
    /** What the form does, in a few words, for the logs. */
    operation: string
    save: (values: TValues) => Promise<TResult>
    onSaved?: (result: TResult, values: TValues) => void
    /**
     * The user can send the form again after a success, or after a save that they cancelled. Without it the form stays
     * busy until the next screen comes.
     */
    isReusable?: boolean
    /** For a form that stays for the next value: a success empties it, but not a field that the user changed meanwhile. */
    isEmptyAfterSave?: boolean
}

/**
 * A form that sends a password, a code or an address with the `auth` client, before the sign-in or in a dialog. A refusal
 * goes to its field, or to `error` for a message above the fields.
 */
export function useAuthForm<TValues extends FieldValues, TResult = unknown>({
    schema,
    defaultValues,
    operation,
    save,
    onSaved,
    isReusable = false,
    isEmptyAfterSave = false,
}: AuthFormOptions<TValues, TResult>) {
    const form = useForm<TValues>({ resolver: zodResolver(schema), defaultValues })
    const { control, setError, getValues, setValue } = form
    // Not `form.formState`: its object changes and `form` does not, so a compiled component can keep an old one
    const { errors, isSubmitting, isSubmitSuccessful } = useFormState({ control })
    const isBusy = isSubmitting || (isSubmitSuccessful && !isReusable)

    const send = useMutation({
        mutationFn: save,
        onSuccess: (result, values) => onSaved?.(result, values),
        onError: handleMutationErrorsWithForm({
            setError,
            getValues,
            operation,
            rootMessage: true,
        }),
    })
    const trySave = async (values: TValues): Promise<boolean> => {
        try {
            await send.mutateAsync(values)
            return true
        } catch {
            // `onError` put it on the form
            return false
        } finally {
            // A mutation that a component still looks at stays in the cache, with the password
            send.reset()
        }
    }
    const emptySent = (sent: TValues) => {
        const present = getValues()
        form.reset()
        for (const [name, value] of Object.entries(present)) {
            if (value !== sent[name]) setValue(name as Path<TValues>, value)
        }
    }
    const sendValues = async () => {
        const sent = getValues()
        let isSaved = false
        await form.handleSubmit(async values => {
            isSaved = await trySave(values)
        })()
        // Not in `onSaved`: the end of the submit marks the form as sent, and the first letter of the next value would then
        // show an error
        if (isSaved && isEmptyAfterSave) emptySent(sent)
    }

    return {
        control,
        setValue,
        /** Empties the form. For a dialog that stays for a moment after its close, with a password in it. */
        reset: () => form.reset(),
        isBusy,
        /** The user left the form while it was busy. It must not take the focus then: on native that opens the keyboard. */
        isGone: () => isFormGone(setError),
        error: errors.root?.message ?? null,
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (!isBusy) void sendValues()
        },
    }
}
