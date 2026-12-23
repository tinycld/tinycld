import { zodResolver } from '@hookform/resolvers/zod'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useForm } from '@tinycld/core/client/ui/form/use-form'
import { type DefaultValues, type FieldValues, useFormState } from 'react-hook-form'
import type { z } from 'zod'

interface AuthFormOptions<TValues extends FieldValues> {
    schema: z.ZodType<TValues, TValues>
    defaultValues: DefaultValues<TValues>
    /** What the form does, in a few words, for the logs. */
    operation: string
    save: (values: TValues) => Promise<unknown>
    onSaved?: () => void
    /** The user can send the form again after a success. Without it the form stays busy until the next screen comes. */
    isReusable?: boolean
}

/**
 * A form of the screens before the sign-in: it sends a password, a code or an address. A refusal goes to its field, or
 * to `error` for a message above the fields.
 */
export function useAuthForm<TValues extends FieldValues>({
    schema,
    defaultValues,
    operation,
    save,
    onSaved,
    isReusable = false,
}: AuthFormOptions<TValues>) {
    const form = useForm<TValues>({ resolver: zodResolver(schema), defaultValues })
    const { control, setError, getValues, setValue } = form
    // Not `form.formState`: its object changes and `form` does not, so a compiled component can keep an old one
    const { errors, isSubmitting, isSubmitSuccessful } = useFormState({ control })
    const isBusy = isSubmitting || (isSubmitSuccessful && !isReusable)

    const send = useMutation({
        mutationFn: save,
        onSuccess: onSaved,
        onError: handleMutationErrorsWithForm({
            setError,
            getValues,
            operation,
            rootMessage: true,
        }),
    })
    const sendValues = form.handleSubmit(async values => {
        try {
            await send.mutateAsync(values)
        } catch {
            // `onError` put it on the form
        } finally {
            // A mutation that a component still looks at stays in the cache, with the password
            send.reset()
        }
    })

    return {
        control,
        setValue,
        isBusy,
        error: errors.root?.message ?? null,
        // The button disables itself. This also stops the Enter key.
        submit: () => {
            if (!isBusy) void sendValues()
        },
    }
}
