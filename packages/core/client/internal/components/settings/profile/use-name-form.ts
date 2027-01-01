import type { Profile } from '@tinycld/core/client/internal/components/settings/profile/use-profile'
import { useOnLeave } from '@tinycld/core/client/internal/lib/use-on-leave'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { z } from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { nameSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useRef } from 'react'

const UPDATE_NAME = 'settings.profile.name'

const profileNameSchema = z.object({ name: nameSchema })

type ProfileName = z.infer<typeof profileNameSchema>

function useSaveName() {
    const accountStep = useAccountStep()
    return async ({ name }: Partial<ProfileName>): Promise<void> => {
        // Changes with no name have nothing to write
        if (name === undefined) return
        try {
            await accountStep(auth => auth.updateProfile({ name }))
        } catch (error) {
            if (!(error instanceof SignInError)) throw error
            // The form has no other place for a message
            throw new SignInError(error.code, { text: error.message, field: 'name' })
        }
    }
}

/** The name saves with no button: on Enter, when the user leaves the field, and when the screen goes. */
export function useNameForm(profile: Profile) {
    const live = useLiveForm({
        schema: profileNameSchema,
        name: profile.id,
        values: { name: profile.name },
        operation: UPDATE_NAME,
    })
    const saveName = useSaveName()
    /** The last name that went to the server, until the server takes it. */
    const sent = useRef<string | null>(null)
    /** The name that the server refused last. */
    const refused = useRef<string | null>(null)

    // One at a time, so the last name of the user stays
    const options = { mutationKey: [UPDATE_NAME], scope: { id: UPDATE_NAME }, mutationFn: saveName }
    const update = useMutation({
        ...options,
        onSuccess: (_data, changes) => {
            if (sent.current === changes.name) sent.current = null
            live.markSaved(changes)
        },
        onError: (error, changes) => {
            refused.current = changes.name ?? null
            live.onError(error, changes)
        },
    })
    // For a save from a screen that goes: there is no form any more that could take its end
    const leave = useMutation(options)

    const save = async ({ canRepeat }: { canRepeat: boolean }) => {
        // After a refusal, the user can leave the field and the same name does not go again
        if (!canRepeat && live.form.getValues('name').trim() === refused.current) return
        // Not `changes()` alone: it moves the focus to a field with an error, and the user left that field
        if (!(await live.form.trigger('name'))) return
        const changes = await live.changes()
        if (changes?.name === undefined) return
        sent.current = changes.name
        refused.current = null
        // `update` shows the error
        await update.mutateAsync(changes).catch(() => {})
    }
    /** The end of the last save. `useLiveForm` allows no second one while one is open. */
    const last = useRef(Promise.resolve())
    const submit = (options: { canRepeat: boolean }) => {
        last.current = last.current.then(() => save(options))
    }

    useOnLeave(() => {
        // Nobody can correct a text that is not permitted now, so only a good one goes
        const { success, data } = profileNameSchema.safeParse(live.form.getValues())
        // `changes()` gives nothing for a form that goes
        if (success && data.name !== (sent.current ?? profile.name)) leave.mutate(data)
    })

    return {
        control: live.form.control,
        onBlur: () => submit({ canRepeat: false }),
        saveOnEnter: () => submit({ canRepeat: true }),
    }
}
