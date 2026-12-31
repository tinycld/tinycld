import { settingErrorText } from '@tinycld/core/client/internal/lib/operator/setting-errors'
import {
    type UpdateSettings,
    type UpdateValues,
    updateSchema,
    updateValuesOf,
    updateWrites,
} from '@tinycld/core/client/internal/lib/operator/update-window'
import {
    useOperatorWrite,
    useRefreshOperator,
} from '@tinycld/core/client/internal/lib/operator/use-operator'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { readerTimeZone } from '@tinycld/core/shared/internal/reports/date-time'
import { useFormState } from 'react-hook-form'

/** A refusal of the server with the text of the app. */
function shownError(error: unknown) {
    const text = error instanceof SignInError ? settingErrorText(error) : undefined
    return text === undefined ? error : new UserError(text)
}

interface UpdateFormOptions {
    /** Off where no input shows the window and the zone: a value of the server there must not stop the save. */
    checksTimes?: boolean
    onSaved?: () => void
}

/** The form of the automatic updates, and its save. */
export function useUpdateForm(
    settings: UpdateSettings,
    { checksTimes = true, onSaved }: UpdateFormOptions = {}
) {
    const write = useOperatorWrite()
    const refresh = useRefreshOperator()
    const { withProof, dialog } = useReauth()
    const values = updateValuesOf(settings, readerTimeZone())
    const live = useLiveForm<UpdateValues>({
        schema: updateSchema({
            window: checksTimes && settings.window?.writable === true,
            timeZone: checksTimes && settings.timeZone?.writable === true,
        }),
        name: 'core.upgrades',
        values,
        operation: 'settings.updates',
        rootMessage: true,
    })
    const { control } = live.form
    const { errors } = useFormState({ control })

    // Can run a second time, after the proof: each write gives the same result again
    const writeAll = async (changes: Partial<UpdateValues>) => {
        for (const { key, value } of updateWrites(settings, { ...values, ...changes })) {
            await write(operator => operator.setSetting(key, value))
        }
    }
    const save = useMutation({
        mutationFn: async (changes: Partial<UpdateValues>) => {
            try {
                await withProof(() => writeAll(changes))
            } finally {
                // Also after a failure: the writes before it are there, and a refusal can say that a value is fixed now
                await refresh()
            }
        },
        onSuccess: (_saved, changes) => {
            live.markSaved(changes)
            onSaved?.()
        },
        onError: (error, changes) => live.onError(shownError(error), changes),
    })
    const canSave = live.isDirty && !save.isPending && !live.isReading
    const saveChanges = async () => {
        const changes = await live.changes()
        if (changes) save.mutate(changes)
    }

    return {
        control,
        proofDialog: dialog,
        refusal: errors.root?.message,
        canSave,
        isDirty: live.isDirty,
        isSaving: save.isPending,
        // The button disables itself. This also stops the Enter key.
        save: () => {
            if (canSave) void saveChanges()
        },
    }
}
