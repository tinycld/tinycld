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
    const form = useForm<PublicationValues>({
        resolver: zodResolver(publicationSchema),
        values: toValues(row),
    })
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
        canSave: isReady && (!row || form.formState.isDirty),
        powAvailable: browserCanSolvePow(),
        form,
        save: () => {
            void form.handleSubmit(v => save.mutate(v))()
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
