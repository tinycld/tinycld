import type { Profile } from '@tinycld/core/client/internal/components/settings/profile/use-profile'
import { SignInError, signInStep } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import { nameSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useEffect, useRef } from 'react'

const UPDATE_NAME = 'settings.profile.name'

const profileNameSchema = z.object({ name: nameSchema })

async function saveName({ name }: { name: string }): Promise<void> {
    try {
        await signInStep(auth => auth.updateProfile({ name }))
    } catch (error) {
        if (!(error instanceof SignInError)) throw error
        // The form has no other place for a message
        throw new SignInError(error.code, { text: error.message, field: 'name' })
    }
}

/** The name saves with no button: when the user leaves the field, and on Enter. */
export function useNameForm(profile: Profile) {
    const { control, handleSubmit, setError, getValues, reset } = useForm({
        resolver: zodResolver(profileNameSchema),
        // Another page can change the name. A text that the user typed and that is not saved stays.
        values: { name: profile.name },
        resetOptions: { keepDirtyValues: true },
    })
    // `reset` takes `resetOptions` too, and would keep the spaces that the user typed
    const show = (name: string) => reset({ name }, { keepDirtyValues: false })
    /** The name that the server has. */
    const saved = useRef(profile.name)
    useEffect(() => {
        saved.current = profile.name
    }, [profile.name])
    /** The last name that went to the server, until the server takes it. */
    const sent = useRef<string | null>(null)

    const update = useMutation({
        mutationKey: [UPDATE_NAME],
        // One at a time, so the last name of the user stays
        scope: { id: UPDATE_NAME },
        mutationFn: saveName,
        onSuccess: (_data, { name }) => {
            saved.current = name
            if (sent.current === name) sent.current = null
            // Not when the user typed on: their text is the next name
            if (getValues('name').trim() === name) show(name)
        },
        onError: handleMutationErrorsWithForm({ setError, getValues, operation: UPDATE_NAME }),
    })

    const save = ({ canRepeat }: { canRepeat: boolean }) =>
        handleSubmit(({ name }) => {
            if (sent.current === null && name === saved.current) {
                // Only the spaces at the ends can differ
                show(name)
                return
            }
            if (sent.current === name && !(canRepeat && !update.isPending)) return
            sent.current = name
            update.mutate({ name })
        })

    return {
        control,
        // After a refusal, the user can leave the field and the same name does not go again
        saveOnBlur: () => void save({ canRepeat: false })(),
        saveOnEnter: () => void save({ canRepeat: true })(),
    }
}
