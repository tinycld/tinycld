import { FerrobaseError } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    errorToString,
    extractValidationErrors,
    isCancelled,
    isSessionEnd,
    logDefect,
} from '@tinycld/core/client/lib/errors'
import { useFormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { useFormsOfHost } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { type NewRecord, saveNewRecord } from '@tinycld/core/client/lib/new-record'
import schema from '@tinycld/core/schema'
import { keyFromLabel } from '@tinycld/core/shared/internal/lib/forms/builder/key'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { uniqueKey } from '@tinycld/core/shared/lib/short-code'

export function slugFor(name: string, taken: Set<string>): string {
    return uniqueKey(keyFromLabel(name), taken)
}

// A parsed definition has keys that hold `undefined`, which a json value of a write cannot have
const asJson = (definition: FormDefinition): FormDefinition =>
    JSON.parse(JSON.stringify(definition))

/** Server validation errors keyed `definition.<path>` become `<path>`, which is the editor form's own path. */
export function mapDefinitionErrors(error: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, message] of Object.entries(extractValidationErrors(error) ?? {})) {
        out[key.startsWith('definition.') ? key.slice('definition.'.length) : key] = message
    }
    return out
}

export function useFormAdmin(hostKey: string | undefined) {
    const host = useFormHost(hostKey)
    const collection = usePackage('core').collection(schema.forms)
    const { forms, defaultForm, isReady } = useFormsOfHost(hostKey)
    /** `ownId` is a form whose slug does not count: the one that gets the new slug. */
    const slugOf = (name: string, ownId: string) =>
        slugFor(name, new Set(forms.filter(f => f.id !== ownId).map(f => f.slug)))
    const nextPosition = () => forms.reduce((max, f) => Math.max(max, f.position), -1) + 1

    const insert = (id: string, name: string, definition: FormDefinition) => {
        if (!hostKey) throw new Error('no form host')
        return collection.insert({
            id,
            host: hostKey,
            name,
            slug: slugOf(name, id),
            definition: asJson(definition),
            is_default: false,
            archived: false,
            position: nextPosition(),
        })
    }

    const create = useMutation<string, Error, { name: string; record: NewRecord }>({
        mutationFn: async ({ name: typed, record }) => {
            if (!host) throw new Error('no form host')
            const name = typed.trim()
            const { id } = record.store.getState()
            await saveNewRecord(collection, record, {
                values: { name },
                insert: id => insert(id, name, defaultDefinitionFor(host)),
                change: id =>
                    collection.update(id, draft => {
                        // The server can have changed the slug of this name to a free one
                        if (draft.name === name) return
                        draft.name = name
                        draft.slug = slugOf(name, id)
                    }),
            })
            return id
        },
    })
    const duplicate = useMutation<string, Error, { sourceId: string; record: NewRecord }>({
        mutationFn: async ({ sourceId, record }) => {
            const source = forms.find(f => f.id === sourceId)
            if (!source) throw new Error('no such form')
            const { id } = record.store.getState()
            await saveNewRecord(collection, record, {
                // Nothing: the copy is in the list since the lost answer, so a person can have changed it there
                values: {},
                insert: id => insert(id, `${source.name} copy`, source.definition),
                change: id => collection.update(id, () => {}),
            })
            return id
        },
    })
    const rename = useMutation<void, Error, { id: string; name: string }>({
        mutationFn: function* ({ id, name }) {
            yield collection.update(id, draft => {
                draft.name = name.trim()
            })
        },
    })
    const setDefault = useMutation<void, Error, string>({
        mutationFn: function* (id) {
            yield collection.update(id, draft => {
                draft.is_default = true
            })
        },
    })
    const archive = useMutation<void, Error, { id: string; archived: boolean }>({
        mutationFn: function* ({ id, archived }) {
            yield collection.update(id, draft => {
                draft.archived = archived
            })
        },
    })
    // One write: a failure in the middle of single writes would leave two orders mixed
    const reorder = useMutation({
        mutationFn: (ids: string[]) =>
            atomic(() => {
                for (const [position, id] of ids.entries())
                    collection.update(id, draft => {
                        draft.position = position
                    })
            }),
    })
    const saveDefinition = useMutation<void, Error, { id: string; definition: FormDefinition }>({
        mutationFn: function* ({ id, definition }) {
            yield collection.update(id, draft => {
                draft.definition = asJson(definition)
            })
        },
        // The editor owns the error path: a refused field shows on that field,
        // and an error no field explains is reported and shown there once.
        // The default toast and report would say it a second time.
        onError: () => {},
    })
    const remove = useMutation<void, Error, string>({
        mutationFn: function* (id) {
            yield collection.delete(id)
        },
        onError: error => {
            if (isCancelled(error) || isSessionEnd(error)) return
            // The hook of core says this for a form with submissions. A package keeps its forms with a relation that
            // refuses the delete, and the server gives that only as a conflict.
            const isHeld = error instanceof FerrobaseError && error.code === 'conflict'
            if (!isHeld) logDefect('forms.delete', error)
            const body = isHeld ? 'This form is in use. Archive it instead.' : errorToString(error)
            showErrorNotice({ title: 'Something went wrong', body, operation: 'forms.delete' })
        },
    })

    return {
        host,
        forms,
        defaultForm,
        isReady,
        create,
        duplicate,
        rename,
        setDefault,
        archive,
        reorder,
        saveDefinition,
        remove,
    }
}
