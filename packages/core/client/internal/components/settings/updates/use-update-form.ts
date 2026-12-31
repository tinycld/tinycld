import { FerrobaseError } from '@ferrobase/client'
import { settingErrorText } from '@tinycld/core/client/internal/lib/operator/setting-errors'
import {
    type SettingWrite,
    UPDATE_KEYS,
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
import { useRef } from 'react'
import { useFormState } from 'react-hook-form'

/**
 * A refusal of the server with the text of the app. A value that the server does not take shows on its input. With no
 * input for the times, a refused zone says where to choose one.
 */
function shownError(error: unknown, write: SettingWrite | undefined, hasInputs: boolean) {
    if (!(error instanceof SignInError)) return error
    const text = settingErrorText(error)
    if (text === undefined) return error
    if (error.code !== 'invalid_value') return new UserError(text)
    if (!hasInputs && write?.key === UPDATE_KEYS.timeZone) {
        return new UserError(
            `The server does not know the time zone “${write.value}”. Choose a time zone in Settings → Automatic updates.`
        )
    }
    const field = hasInputs ? INPUT_OF[write?.key ?? ''] : undefined
    return field === undefined
        ? new UserError(text)
        : new FerrobaseError(error.code, text, undefined, { field })
}

const INPUT_OF: Readonly<Record<string, keyof UpdateValues>> = {
    [UPDATE_KEYS.window]: 'start',
    [UPDATE_KEYS.timeZone]: 'timeZone',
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
    const checks = {
        window: checksTimes && settings.window?.writable === true,
        timeZone: checksTimes && settings.timeZone?.writable === true,
    }
    const lastWrite = useRef<SettingWrite>(undefined)
    const live = useLiveForm<UpdateValues>({
        schema: updateSchema(checks, values),
        name: 'core.upgrades',
        values,
        operation: 'settings.updates',
        rootMessage: true,
    })
    const { control } = live.form
    const { errors } = useFormState({ control })

    // Can run a second time, after the proof: each write gives the same result again
    const writeAll = async (changes: Partial<UpdateValues>) => {
        for (const next of updateWrites(settings, { ...values, ...changes })) {
            lastWrite.current = next
            await write(operator => operator.setSetting(next.key, next.value))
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
        onError: (error, changes) =>
            live.onError(shownError(error, lastWrite.current, checksTimes), changes),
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
        /** The server does not take the zone of the device, so another save of it would fail the same way. */
        isZoneRefused:
            !checksTimes &&
            save.error instanceof SignInError &&
            save.error.code === 'invalid_value' &&
            lastWrite.current?.key === UPDATE_KEYS.timeZone,
        isSaving: save.isPending,
        // The button disables itself. This also stops the Enter key.
        save: () => {
            if (canSave) void saveChanges()
        },
    }
}
