import { FerrobaseError } from '@ferrobase/client'
import { settingErrorText } from '@tinycld/core/client/internal/lib/operator/setting-errors'
import {
    createUpdateSave,
    type LeftOff,
    type UpdateServer,
} from '@tinycld/core/client/internal/lib/operator/update-save'
import {
    type SettingWrite,
    UPDATE_KEYS,
    type UpdateSettings,
    type UpdateValues,
    updateSchema,
    updateSettingsOf,
    updateValuesOf,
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

const LEFT_OFF: Readonly<Record<LeftOff, string>> = {
    off: 'Automatic updates are off until you save again.',
    unknown: 'Automatic updates can be off now. Save again.',
}

interface UpdateFormOptions {
    /** Off where no input shows the window and the zone: a value of the server there must not stop the save. */
    checksTimes?: boolean
    onSaved?: () => void
    /** When the server gave `settings`. A screen with no input for the times never has `leftOff` and needs no `readAt`. */
    readAt?: number
}

/** The form of the automatic updates, and its save. */
export function useUpdateForm(
    settings: UpdateSettings,
    { checksTimes = true, onSaved, readAt = 0 }: UpdateFormOptions = {}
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
    const server: UpdateServer = {
        read: async () => updateSettingsOf((await write(operator => operator.settings())).keys),
        check: ({ key, value }) =>
            write(operator => operator.setSetting(key, value, { dryRun: true })),
        write: ({ key, value }) => write(operator => operator.setSetting(key, value)),
    }
    const live = useLiveForm<UpdateValues>({
        schema: updateSchema(checks, values),
        name: 'core.upgrades',
        values,
        operation: 'settings.updates',
        rootMessage: true,
    })
    const { control } = live.form
    const { errors } = useFormState({ control })

    const [leftOff, setLeftOff] = useState<{ state: LeftOff; at: number; isWanted: boolean }>()
    const seenLeftOff = useRef(leftOff)
    // The values of the page can be from before the failed save
    const isOld = leftOff !== undefined && readAt <= leftOff.at
    const isAutoChosen = useWatch({ control, name: 'auto' })

    // The server has the updates off, and the user wants them on: the switch keeps that choice as a change, so that the
    // next save writes it. An effect, because the form takes the new value of the server in an effect before this one,
    // and `isAutoChosen` is then still the choice of the user. Not so just after the failure: a read during the save can
    // have moved the switch to off before.
    useEffect(() => {
        const isNew = seenLeftOff.current !== leftOff
        seenLeftOff.current = leftOff
        if (leftOff === undefined) return
        if (!values.auto) {
            const isOn = isNew ? leftOff.isWanted : isAutoChosen
            if (isOn) live.form.setValue('auto', true, { shouldDirty: true })
        } else if (!isOld) {
            // Another device turned them on, or the server has the write with the lost answer
            setLeftOff(undefined)
        }
    }, [leftOff, values.auto, isOld, isAutoChosen, live.form.setValue])

    const showFailure = (error: unknown, changes: Partial<UpdateValues>) => {
        live.onError(shownError(error, lastWrite.current, checksTimes), changes)
        // With no input for the zone, another save would fail the same way: the question goes back to off
        if (isRefusedZone(error, lastWrite.current) && !checksTimes) {
            live.form.setValue('auto', false, { shouldDirty: true })
        }
    }
    const save = useMutation({
        mutationFn: async (changes: Partial<UpdateValues>) => {
            const isWanted = live.form.getValues('auto')
            const one = createUpdateSave(server, {
                changes,
                leftBefore: leftOff?.state,
                shownAuto: isWanted,
                deviceZone: readerTimeZone(),
            })
            try {
                await withProof(one.run)
            } catch (error) {
                lastWrite.current = one.lastWrite()
                // Before the refresh: the switch must keep the choice of the user when the new value comes
                const state = await one.leftOff()
                setLeftOff(state && { state, at: Date.now(), isWanted })
                throw error
            } finally {
                // Also after a failure: the writes before it are there, and a refusal can say that a value is fixed now
                await refresh()
            }
        },
        onSuccess: (_saved, changes) => {
            setLeftOff(undefined)
            live.markSaved(changes)
            onSaved?.()
        },
        onError: showFailure,
    })
    // With old values the form can have no change, and a save is still the way to correct the server
    const canSave = (live.isDirty || isOld) && !save.isPending && !live.isReading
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
        leftOff: leftOff && isAutoChosen ? LEFT_OFF[isOld ? leftOff.state : 'off'] : undefined,
        isSaving: save.isPending,
        // The button disables itself. This also stops the Enter key.
        save: () => {
            if (canSave) void saveChanges()
        },
    }
}
