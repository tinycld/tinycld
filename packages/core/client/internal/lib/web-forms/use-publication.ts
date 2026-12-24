import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { browserCanSolvePow } from '@tinycld/core/client/internal/lib/web-forms/pow-capability'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useForm, zodResolver } from '@tinycld/core/client/ui/form'
import schema from '@tinycld/core/schema'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { embedCode } from '@tinycld/core/shared/internal/lib/web-forms/embed-code'
import {
    PUBLICATION_DEFAULTS,
    type PublicationValues,
    publicationSchema,
} from '@tinycld/core/shared/internal/lib/web-forms/publication-schema'
import { One } from 'one'
import { useLayoutEffect, useRef, useState } from 'react'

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

function toColumns(v: PublicationValues) {
    return {
        enabled: v.enabled,
        allowed_domains: v.allowedDomains.trim(),
        require_pow: v.requirePow,
        confirmation: v.confirmation,
        retention_days: v.retentionDays,
        max_upload_mb: v.maxUploadMb,
    }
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

export function usePublication(formId: string, formName: string) {
    const { collection, row, isReady } = usePublicationRow(formId)
    const origin = useServerAddress()
    const live = toValues(row)
    const form = useForm<PublicationValues>({
        resolver: zodResolver(publicationSchema),
        values: live,
        // What the user typed stays when another person saves
        resetOptions: { keepDirtyValues: true },
    })
    const { isDirty } = form.formState
    const onError = handleMutationErrorsWithForm({
        setError: form.setError,
        getValues: form.getValues,
    })
    const save = useMutation({
        mutationFn: function* (v: PublicationValues) {
            if (row) {
                yield collection.update(row.id, draft => {
                    Object.assign(draft, toColumns(v))
                })
                return
            }
            // The server gives the link its token
            yield collection.insert({ id: newId(), form: formId, token: '', ...toColumns(v) })
        },
        onError,
    })
    // Whether another person saved while the user had typed something. Taken at the render that brings the new record:
    // the form takes the record after it, and `isDirty` is then still of what the user typed
    const [seen, setSeen] = useState({ values: live, isChanged: false })
    if (!sameValue(seen.values, live)) {
        const isChanged = seen.isChanged || (isDirty && !save.isPending)
        setSeen({ values: live, isChanged })
    }
    const forgetChange = () => setSeen(s => ({ ...s, isChanged: false }))
    // The record as it is now, for the answer to a save, which comes after later renders
    const liveRef = useRef(live)
    useLayoutEffect(() => {
        liveRef.current = live
    })
    // Drops each change of the user. `reset` also takes the `resetOptions`, which would keep the typed values as changes
    // for all time: no later save of another person would show, and the next Save would write over it
    const show = (values: PublicationValues) => form.reset(values, { keepDirtyValues: false })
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
        isChangedElsewhere: isDirty && !save.isPending && seen.isChanged,
        reload: () => {
            show(live)
            forgetChange()
        },
        save: () => {
            void form.handleSubmit(v => {
                // The user can go on with the form while the save runs
                const submitted = form.getValues()
                save.mutate(v, {
                    onSuccess: () => {
                        const now = form.getValues()
                        show(liveRef.current)
                        for (const key of Object.keys(now) as (keyof PublicationValues)[]) {
                            if (sameValue(now[key], submitted[key])) continue
                            form.setValue(key, now[key], { shouldDirty: true })
                        }
                        forgetChange()
                    },
                })
            })()
        },
        isSaving: save.isPending,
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
