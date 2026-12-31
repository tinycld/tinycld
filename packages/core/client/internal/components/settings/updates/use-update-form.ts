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
import { useEffect, useRef, useState } from 'react'
import { useFormState, useWatch } from 'react-hook-form'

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
            `The server does not know the time zone “${write.value}”. Automatic updates stay off. Choose a time zone in Settings → Automatic updates.`
        )
    }
    const field = hasInputs ? INPUT_OF[write?.key ?? ''] : undefined
    return field === undefined
        ? new UserError(text)
        : new FerrobaseError(error.code, text, undefined, { field })
}

const isRefusedZone = (error: unknown, write: SettingWrite | undefined) =>
    error instanceof SignInError &&
    error.code === 'invalid_value' &&
    write?.key === UPDATE_KEYS.timeZone

const INPUT_OF: Readonly<Record<string, keyof UpdateValues>> = {
    [UPDATE_KEYS.window]: 'start',
    [UPDATE_KEYS.timeZone]: 'timeZone',
}

const LEFT_OFF = 'Automatic updates are off until you save again.'

/** The settings as the writes of this form left them: a read of the server can be older, or can have failed. */
const withUpdatesOff = (settings: UpdateSettings): UpdateSettings =>
    settings.auto ? { ...settings, auto: { ...settings.auto, value: 'off' } } : settings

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

    // True while a write of this form turned the updates off, and the one that turns them on again did not come
    const turnedOff = useRef(false)
    const [isLeftOff, setLeftOff] = useState(false)
    const isAutoChosen = useWatch({ control, name: 'auto' })

    // The server has the updates off, and the user chose them on: the switch keeps that choice as a change, so that the
    // next save writes it. An effect, because the form takes the new value of the server in an effect before this one.
    useEffect(() => {
        if (isLeftOff && !values.auto) live.form.setValue('auto', true, { shouldDirty: true })
    }, [isLeftOff, values.auto, live.form.setValue])

    // Can run a second time, after the proof: each write gives the same result again
    const writeAll = async (changes: Partial<UpdateValues>) => {
        const held = turnedOff.current ? withUpdatesOff(settings) : settings
        const writes = updateWrites(held, { ...values, ...changes })
        // A refusal of the window or the zone comes before anything is written
        for (const next of writes.filter(({ key }) => key !== UPDATE_KEYS.auto)) {
            lastWrite.current = next
            await write(operator => operator.setSetting(next.key, next.value, { dryRun: true }))
        }
        for (const next of writes) {
            lastWrite.current = next
            await write(operator => operator.setSetting(next.key, next.value))
            if (next.key === UPDATE_KEYS.auto) {
                turnedOff.current = next.value === 'off' && (changes.auto ?? values.auto)
            }
        }
    }
    const showFailure = (error: unknown, changes: Partial<UpdateValues>) => {
        setLeftOff(turnedOff.current)
        live.onError(shownError(error, lastWrite.current, checksTimes), changes)
        // With no input for the zone, another save would fail the same way: the question goes back to off
        if (isRefusedZone(error, lastWrite.current) && !checksTimes) {
            live.form.setValue('auto', false, { shouldDirty: true })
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
            turnedOff.current = false
            setLeftOff(false)
            live.markSaved(changes)
            onSaved?.()
        },
        onError: showFailure,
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
        /** A failed save left the updates off, and the switch still shows the choice of the user. */
        leftOff: isLeftOff && isAutoChosen ? LEFT_OFF : undefined,
        isSaving: save.isPending,
        // The button disables itself. This also stops the Enter key.
        save: () => {
            if (canSave) void saveChanges()
        },
    }
}
