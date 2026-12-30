import { FerrobaseError } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { saved } from '@tinycld/core/client/internal/lib/refusals'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { browserCanSolvePow } from '@tinycld/core/client/internal/lib/web-forms/pow-capability'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import schema from '@tinycld/core/schema'
import { embedCode } from '@tinycld/core/shared/internal/lib/web-forms/embed-code'
import {
    PUBLICATION_DEFAULTS,
    type PublicationValues,
    publicationSchema,
} from '@tinycld/core/shared/internal/lib/web-forms/publication-schema'
import { One } from 'one'
import { useRef, useState } from 'react'

const COPIED_MS = 2000

function usePublicationRow(formId: string) {
    const collection = usePackage('core').collection(schema.form_publications)
    const { data, isReady } = useLiveQuery({
        queryKey: ['form-publication', formId],
        query: q => q.from({ p: collection }).where(({ p }) => eq(p.form, formId)),
    })
    return { collection, row: data?.[0], isReady: Boolean(isReady) }
}

type Row = NonNullable<ReturnType<typeof usePublicationRow>['row']>

function toValues(row: Row | undefined): PublicationValues {
    if (!row) return PUBLICATION_DEFAULTS
    return {
        enabled: row.enabled,
        allowedDomains: row.allowed_domains,
        requirePow: row.require_pow,
        confirmation: row.confirmation,
        retentionDays: row.retention_days,
        maxUploadMb: row.max_upload_mb,
    }
}

/** A value that `v` lacks gives an undefined column. */
function toColumns<T extends Partial<PublicationValues>>(v: T) {
    return {
        enabled: v.enabled,
        allowed_domains: v.allowedDomains,
        require_pow: v.requirePow,
        confirmation: v.confirmation,
        retention_days: v.retentionDays,
        max_upload_mb: v.maxUploadMb,
    }
}

/** Only the columns that `changes` has: another person can have written the others. */
const changedColumns = (changes: Partial<PublicationValues>) =>
    Object.fromEntries(
        Object.entries(toColumns(changes)).filter(([, value]) => value !== undefined)
    )

/** A refusal of the server names the column, and the form names that value in another way. */
function atField(error: unknown) {
    if (!(error instanceof FerrobaseError) || error.field !== 'allowed_domains') return error
    const { code, message, reason } = error
    return new FerrobaseError(code, message, undefined, { field: 'allowedDomains', reason })
}

// A short "Copied" label; local UI state no other component reads.
function useCopied() {
    const [isCopied, setIsCopied] = useState(false)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    return {
        isCopied,
        mark: () => {
            setIsCopied(true)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => setIsCopied(false), COPIED_MS)
        },
    }
}

/** For a screen that was refused because the form asks for no proof of work, and that has not the Publish tab. */
export function useProofOfWork(formId: string) {
    const { collection, row } = usePublicationRow(formId)
    const turnOn = useMutation({
        mutationFn: function* (id: string) {
            yield collection.update(id, draft => {
                draft.require_pow = true
            })
        },
    })
    return {
        isOn: row?.require_pow === true,
        canTurnOn: row !== undefined && browserCanSolvePow(),
        isTurningOn: turnOn.isPending,
        turnOn: () => {
            if (row) turnOn.mutate(row.id)
        },
    }
}

export function usePublication(formId: string, formName: string) {
    const { collection, row, isReady } = usePublicationRow(formId)
    const origin = useServerAddress()
    const { form, isDirty, isReading, changes, markSaved, onError } = useLiveForm({
        schema: publicationSchema,
        name: formId,
        values: isReady ? toValues(row) : undefined,
        operation: 'web-forms.publication',
    })
    const record = useNewRecordId()
    const save = useMutation({
        mutationFn: async (changed: Partial<PublicationValues>) => {
            if (row) {
                const update = collection.update(row.id, draft => {
                    Object.assign(draft, changedColumns(changed))
                })
                return saved(update, () => false)
            }
            const columns = toColumns({ ...PUBLICATION_DEFAULTS, ...changed })
            await saveNewRecord(collection, record, {
                // Without the token: an empty one asks for a new link
                values: columns,
                // The server gives the link its token
                insert: id => collection.insert({ id, form: formId, token: '', ...columns }),
                change: (id, changedSince) =>
                    collection.update(id, draft => {
                        Object.assign(draft, changedSince)
                    }),
            })
        },
        onSuccess: (_saved, changed) => markSaved(changed),
        onError: (error, changed) => onError(atField(error), changed),
    })
    const saveChanges = async () => {
        const changed = await changes()
        if (changed) save.mutate(changed)
    }
    const regenerate = useMutation({
        mutationFn: function* (id: string) {
            // Empty asks the server for a new one
            yield collection.update(id, draft => {
                draft.token = ''
            })
        },
    })
    const copied = useCopied()
    const copy = useMutation({
        mutationFn: (code: string) => One.Clipboard.setString(code),
        onSuccess: copied.mark,
    })
    const token = row?.token ?? ''
    const embed = token && origin ? embedCode({ origin, token, title: formName }) : null
    return {
        // A save before the row is there would make a second publication
        canSave: isReady && (!row || isDirty),
        powAvailable: browserCanSolvePow(),
        form,
        isDirty,
        /** The first save got no answer, and the link is not here yet: no text may say that it is not saved. */
        isMaybeSaved: record.isMaybeSaved && !row,
        save: () => void saveChanges(),
        isSaving: save.isPending || isReading,
        regenerate: () => {
            if (row) regenerate.mutate(row.id)
        },
        embed,
        isCopied: copied.isCopied,
        copy: () => {
            if (embed) copy.mutate(embed)
        },
    }
}
