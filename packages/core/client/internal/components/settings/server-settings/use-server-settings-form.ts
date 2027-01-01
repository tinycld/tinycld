import { FerrobaseError } from '@ferrobase/client'
import type { OperatorSetting } from '@ferrobase/client/operator'
import {
    type FormCheck,
    type FormValues,
    formValuesOf,
    type ServerField,
    secretFormSchema,
    serverFormSchema,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import {
    type Attempt,
    createServerSave,
    operatorAccess,
    type Report,
    reportOf,
    type Saved,
} from '@tinycld/core/client/internal/lib/operator/server-save'
import { settingErrorText } from '@tinycld/core/client/internal/lib/operator/setting-errors'
import { inSentence } from '@tinycld/core/client/internal/lib/operator/setting-state'
import {
    useOperatorWrite,
    useRefreshOperator,
} from '@tinycld/core/client/internal/lib/operator/use-operator'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { useForm, zodResolver } from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { useFocusEffect } from 'one'
import { useEffect, useState } from 'react'
import { useFormState, useWatch } from 'react-hook-form'

const keyOf = (fields: readonly ServerField[], name: string) =>
    fields.find(field => field.name === name)?.key

/** The key that the check of a section names in its refusal. The server has no other field for it. */
const faultKeyOf = (message: string) => / (\S+) (?:not_valid|needs_other_key)$/.exec(message)?.[1]

/** A refusal of the server with the text of the app, on its input when the form has one. */
function shownError(error: unknown, fields: readonly ServerField[], written: string | undefined) {
    if (!(error instanceof SignInError)) return error
    const text = settingErrorText(error)
    if (text === undefined) return error
    if (error.code !== 'invalid_value') return new UserError(text)
    const key = faultKeyOf(error.message) ?? written
    const field = fields.find(one => one.key === key)
    if (!field) return new UserError(text)
    // A secret is in a form of its own
    return field.kind === 'secret'
        ? new UserError(`${field.label}: ${text}`)
        : new FerrobaseError(error.code, text, undefined, { field: field.name })
}

/** The errors of saves that failed after the server took a value, or can have taken one. */
const partErrors = new WeakSet<object>()

const UNKNOWN_TEXT = 'The server does not answer. Some of these values can be stored. Save again.'

function reportText(report: Report | 'done' | 'unknown' | null): string | undefined {
    if (report === null || report === 'done') return undefined
    if (report === 'unknown') return UNKNOWN_TEXT
    const lines: string[] = []
    if (report.stored.length > 0) lines.push(`Stored: ${report.stored.join(', ')}.`)
    if (report.missing.length > 0) lines.push(`Not stored: ${report.missing.join(', ')}.`)
    for (const label of report.inUse) lines.push(`The new ${inSentence(label)} is in use now.`)
    for (const label of report.unknown) {
        lines.push(`It is not known whether the new ${inSentence(label)} is stored. Save again.`)
    }
    return lines.join(' ')
}

/** What a save that is done did, which the form does not show by itself. */
function savedTexts(
    saved: Saved | undefined,
    fields: readonly ServerField[],
    entries: readonly OperatorSetting[]
) {
    if (!saved) return []
    const entryOf = (key: string | undefined) => entries.find(entry => entry.key === key)
    const isPending = fields.some(field => entryOf(field.key)?.pending)
    // Not for a secret that was removed since
    const isSet = (label: string) => entryOf(fields.find(f => f.label === label)?.key)?.set
    const skipped =
        saved.skipped.length > 0
            ? [`Not saved, because the app cannot change these now: ${saved.skipped.join(', ')}.`]
            : []
    // The secret applies at once, and until the restart it goes with the old values
    const ahead = isPending ? saved.secretsInUse.filter(isSet) : []
    return [
        ...skipped,
        ...ahead.map(
            label =>
                `The new ${inSentence(label)} is in use already. Restart the server now, so that the other new values are in use too.`
        ),
    ]
}

export interface ServerSettingsFormOptions {
    /** Names the form, for its drafts. */
    name: string
    fields: readonly ServerField[]
    entries: readonly OperatorSetting[]
    /** When the server gave `entries`. */
    readAt: number
    check?: FormCheck
    /** The names of the secrets that these values need. */
    neededSecrets?: (values: FormValues) => readonly string[]
    onSaved?: () => void
    /** After each change of the server, also one that failed, for a value that another part reads. */
    onSettled?: () => void
}

/**
 * The form of some settings of the server, and its save. The secrets are in a form of their own with no live values and
 * no draft, so that no copy of one stays, and they are never the variables of the mutation, which a cache keeps.
 */
export function useServerSettingsForm({
    name,
    fields,
    entries,
    readAt,
    check,
    neededSecrets,
    onSaved,
    onSettled,
}: ServerSettingsFormOptions) {
    const write = useOperatorWrite()
    const refresh = useRefreshOperator()
    const { withProof, dialog } = useReauth()
    const inputs = fields.filter(field => field.kind !== 'secret')
    const secretNames = fields.filter(field => field.kind === 'secret').map(field => field.name)
    const values = formValuesOf(inputs, entries)
    const live = useLiveForm<FormValues>({
        schema: serverFormSchema(inputs, values, check),
        name,
        values,
        operation: `settings.${name}`,
        rootMessage: true,
    })
    const { control } = live.form
    const { errors } = useFormState({ control })
    const shown = useWatch({ control }) as FormValues
    const missing = (neededSecrets?.(shown) ?? []).filter(
        needed => !entries.find(({ key }) => key === keyOf(fields, needed))?.set
    )
    const secrets = useForm<FormValues>({
        resolver: zodResolver(secretFormSchema(missing)),
        defaultValues: Object.fromEntries(secretNames.map(secret => [secret, ''])),
    })
    // The need can go with a change of another input, which does not check the secrets again
    const unneeded = secretNames.filter(secret => !missing.includes(secret)).join(' ')
    useEffect(() => {
        if (unneeded) secrets.clearErrors(unneeded.split(' '))
    }, [unneeded, secrets.clearErrors])
    const [saved, setSaved] = useState<Saved>()
    const typed = useWatch({ control: secrets.control })
    const hasSecret = secretNames.some(secret => !!typed[secret])
    // On native the screen stays below the next one, and a secret that was not saved must not stay in it
    useFocusEffect(() => () => secrets.reset(), [secrets.reset])

    const [failed, setFailed] = useState<{ attempt: Attempt; at: number }>()
    const current = failed && (readAt > failed.at ? entries : failed.attempt.after)
    const report = failed ? reportText(reportOf(failed.attempt, current)) : undefined

    const save = useMutation({
        mutationFn: async (changes: Partial<FormValues>) => {
            const filled = Object.entries(secrets.getValues()).filter(([, value]) => value !== '')
            const one = createServerSave(operatorAccess(write), {
                fields,
                changes: { ...(changes as FormValues), ...Object.fromEntries(filled) },
            })
            setSaved(undefined)
            try {
                const done = await withProof(one.run)
                secrets.reset()
                return done
            } catch (error) {
                const attempt = await one.attempt()
                const found = reportOf(attempt, attempt.after)
                // The answer of the last write was lost, and the server has each value
                if (found === 'done') {
                    secrets.reset()
                    return attempt.saved
                }
                setFailed(found === null ? undefined : { attempt, at: Date.now() })
                // A secret that the server has leaves its input. Each other one stays for the next save
                for (const field of fields) {
                    if (field.kind !== 'secret' || found === null || found === 'unknown') continue
                    if (found.stored.includes(field.label)) secrets.resetField(field.name)
                }
                const refusal = shownError(error, fields, one.lastKey())
                if (found !== null && isRecord(refusal)) partErrors.add(refusal)
                throw refusal
            } finally {
                // Also after a failure: the writes before it are there, and a refusal can say that a value is fixed now
                await refresh()
                onSettled?.()
            }
        },
        onSuccess: (done, changes) => {
            setFailed(undefined)
            setSaved(done)
            live.markSaved(changes)
            // A step that goes on would take the text about a value that is not saved with it
            if (done.skipped.length === 0) onSaved?.()
        },
        onError: (error, changes) => {
            if (partErrors.has(error)) live.onPartError(error, changes)
            else live.onError(error, changes)
        },
    })
    const canSave = (live.isDirty || hasSecret) && !save.isPending && !live.isReading
    const saveChanges = async () => {
        const changes = await live.changes()
        // A secret that is necessary and empty stops the save here, before the first write
        if (changes) await secrets.handleSubmit(() => save.mutate(changes))()
    }

    return {
        control,
        secretControl: secrets.control,
        proofDialog: dialog,
        refusal: errors.root?.message,
        report,
        notes: savedTexts(saved, fields, entries),
        canSave,
        isDirty: live.isDirty || hasSecret,
        isSaving: save.isPending,
        // The button disables itself. This also stops the Enter key.
        save: () => {
            if (canSave) void saveChanges()
        },
    }
}
