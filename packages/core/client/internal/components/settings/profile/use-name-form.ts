import type { Profile } from '@tinycld/core/client/internal/components/settings/profile/use-profile'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import { nameSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useEffect, useRef, useState } from 'react'

const UPDATE_NAME = 'settings.profile.name'

const profileNameSchema = z.object({ name: nameSchema })

function useSaveName() {
    const accountStep = useAccountStep()
    return async ({ name }: { name: string }): Promise<void> => {
        try {
            await accountStep(auth => auth.updateProfile({ name }))
        } catch (error) {
            if (!(error instanceof SignInError)) throw error
            // The form has no other place for a message
            throw new SignInError(error.code, { text: error.message, field: 'name' })
        }
    }
}

/** Runs `work` of the last render when the screen goes. */
function useOnLeave(work: () => void) {
    const latest = useRef(work)
    useEffect(() => {
        latest.current = work
    })
    useEffect(() => () => latest.current(), [])
}

/** The name saves with no button: on Enter, when the user leaves the field, and when the screen goes. */
export function useNameForm(profile: Profile) {
    /** The name that the field shows when the user typed nothing. */
    const [shown, setShown] = useState(profile.name)
    const [seenRow, setSeenRow] = useState(profile.name)
    /** The row changed, and the field does not show it yet. */
    const [isRowWaiting, setIsRowWaiting] = useState(false)
    const [isFocused, setIsFocused] = useState(false)
    const { control, handleSubmit, setError, getValues, reset } = useForm({
        resolver: zodResolver(profileNameSchema),
        // A text that the user typed and that is not saved stays
        values: { name: shown },
        resetOptions: { keepDirtyValues: true },
    })
    // `reset` takes `resetOptions` too, and would keep the spaces that the user typed
    const show = (name: string) => reset({ name }, { keepDirtyValues: false })
    /** The last name that went to the server, until the server takes it. */
    const sent = useRef<string | null>(null)

    const update = useMutation({
        mutationKey: [UPDATE_NAME],
        // One at a time, so the last name of the user stays
        scope: { id: UPDATE_NAME },
        mutationFn: useSaveName(),
        onSuccess: (_data, { name }) => {
            setShown(name)
            if (sent.current === name) sent.current = null
            // Not when the user typed on: their text is the next name
            if (getValues('name').trim() === name) show(name)
        },
        onError: handleMutationErrorsWithForm({ setError, getValues, operation: UPDATE_NAME }),
    })

    // Another page can change the name, and also change it back
    if (seenRow !== profile.name) {
        setSeenRow(profile.name)
        setIsRowWaiting(true)
    }
    // The field must not change below the cursor, or go back while a save runs. The row of an earlier save can come after
    // the answer to a later one: the field then shows the old name for a moment.
    if (isRowWaiting && !isFocused && !update.isPending) {
        setIsRowWaiting(false)
        setShown(profile.name)
    }

    const save = (name: string, { canRepeat }: { canRepeat: boolean }) => {
        // Not `profile.name`: the row can be older than the last save, and the user can want that name back
        if (sent.current === null && name === shown) {
            // Only the spaces at the ends can differ. The field can have a newer row by now.
            if (getValues('name').trim() === name) show(name)
            return
        }
        if (sent.current === name && !(canRepeat && !update.isPending)) return
        sent.current = name
        update.mutate({ name })
    }
    const submit = (options: { canRepeat: boolean }) =>
        void handleSubmit(({ name }) => save(name, options))()

    useOnLeave(() => {
        // Nobody can correct a text that is not permitted now, so only a good one goes
        const { success, data } = profileNameSchema.safeParse(getValues())
        if (success) save(data.name, { canRepeat: false })
    })

    return {
        control,
        onFocus: () => setIsFocused(true),
        onBlur: () => {
            setIsFocused(false)
            // After a refusal, the user can leave the field and the same name does not go again
            submit({ canRepeat: false })
        },
        saveOnEnter: () => submit({ canRepeat: true }),
    }
}
