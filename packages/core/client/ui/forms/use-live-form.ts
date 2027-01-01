import { FerrobaseError } from '@ferrobase/client'
import { CHANGED_MEANWHILE } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { fillMissing } from '@tinycld/core/client/internal/lib/forms/missing-values'
import { markFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import {
    type FormErrorHandler,
    handleMutationErrorsWithForm,
} from '@tinycld/core/client/lib/errors'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { useForm, zodResolver } from '@tinycld/core/client/ui/form'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import type { DefaultValues, FieldValues, Path, UseFormReturn } from 'react-hook-form'
import type { ZodType } from 'zod'
import { unseenErrors } from './unseen-errors'
import { useLiveDraft } from './use-live-draft'

/**
 * `T` with each key, also where the value is `undefined`. Without the key, the form cannot tell that the row lost its
 * value, and a save does not have what the user typed there.
 */
export type LiveValues<T> = { [K in keyof Required<T>]: T[K] }

export interface LiveFormInput<T extends FieldValues>
    extends Pick<FormErrorHandler, 'operation' | 'collection' | 'rootMessage'> {
    /** It gives the type that it takes, because the form shows the checked values. */
    schema: ZodType<T, T>
    /** Names the row, such as its id. With another name, the form drops all of the row before. */
    name: string
    /**
     * The values of the live row at each render, and not a copy from the opening of a dialog. `undefined` while the row
     * loads, and when it is gone.
     */
    values: LiveValues<T> | undefined
}

const NOTHING_COMPUTED: ReadonlySet<string> = new Set()
const LOADING = 'This is not loaded yet. Try again.'
const GONE = 'Another person deleted this. Your changes were not saved.'

const goneSetError = () => {}
markFormGone(goneSetError)

/** The results of `changes()`. A copy of one names no save, so its values would stay changes with no sign. */
const results = new WeakSet<object>()

function writtenOf(changes: unknown): FormValues | undefined {
    if (typeof changes !== 'object' || changes === null || !results.has(changes)) return undefined
    return changes as FormValues
}

/**
 * The form over one stored row that other people can change while it is open: a settings form, or a dialog. For a record
 * of a form host, use `useFormEdit`.
 *
 * A field that the user did not change follows the row. A changed field stays as typed, and the inputs of
 * `@tinycld/core/client/ui/form` show a note when the row gets another value there.
 *
 * To save, give the result of `changes()` as the variables of a mutation, with `markSaved` and `onError`:
 *
 *     const save = useMutation({
 *         mutationFn: (changes: Partial<Values>) => rows.update(row.id, draft => { Object.assign(draft, changes) }),
 *         onSuccess: (_saved, changes) => live.markSaved(changes),
 *         onError: live.onError,
 *     })
 *     const onSave = async () => {
 *         const changes = await live.changes()
 *         if (changes) save.mutate(changes)
 *     }
 */
export function useLiveForm<T extends FieldValues>(input: LiveFormInput<T>) {
    const { schema, name, values, operation = 'save form', collection, rootMessage } = input
    // Not the `values` prop: react-hook-form would keep a typed value that the row has too as a change for all time
    const form = useForm<T>({
        // The schema must not find null for a value that the row lacks, and must find the null of the user
        resolver: (held, context, options) =>
            zodResolver(schema)(live.read(held) as T, context, options),
        defaultValues: values && (fillMissing(values, Object.keys(values)) as DefaultValues<T>),
    })
    const live = useLiveDraft({
        // The engine reads the values by key, and knows nothing of the type
        form: form as unknown as UseFormReturn<FormValues>,
        recordKey: JSON.stringify(['live-form', name]),
        // With no values, no key says anything: the form keeps what it has, and that of another row is dropped
        values: values ?? {},
        isReady: true,
        computedOf: () => NOTHING_COMPUTED,
        complete: given => given,
    })
    const { isDirty } = form.formState
    const isLoaded = () => Object.keys(live.draft().state.live).length > 0
    const options = { operation, collection, rootMessage }
    const showError = handleMutationErrorsWithForm({
        ...options,
        setError: form.setError,
        getValues: () => form.getValues(),
    })
    const showErrorOfLeft = handleMutationErrorsWithForm({
        ...options,
        setError: goneSetError,
        getValues: () => form.getValues(),
    })

    const plan = async (): Promise<Partial<T> | null> => {
        if (live.hasLeft()) return null
        if (!values) {
            showError(new UserError(isLoaded() ? GONE : LOADING))
            return null
        }
        const reading = live.readLost()
        if (reading) {
            let isChanged = false
            try {
                isChanged = await reading
            } catch (error) {
                if (!live.hasLeft()) showError(error)
                return null
            }
            if (live.hasLeft()) return null
            if (isChanged) {
                showError(new UserError(CHANGED_MEANWHILE))
                return null
            }
        }
        // Both before the check, which waits: a value that comes during it is no change of the user
        const typed = { ...live.typed() } as T
        const startOf = live.expected()
        let checked: T | undefined
        let unseen: string[] = []
        await form.handleSubmit(
            result => {
                checked = result
            },
            errors => {
                unseen = unseenErrors(errors, form.control)
            }
        )()
        if (live.hasLeft()) {
            // The errors are of the row before
            form.clearErrors()
            return null
        }
        if (unseen.length > 0) showError(new UserError(unseen.join('\n')))
        if (!checked) return null
        // Of the checked values: after a lost save, it depends on what goes out
        const known = startOf({ ...typed, ...checked })
        const changes: Partial<T> = {}
        for (const key of Object.keys(known) as Path<T>[]) {
            if (sameValue(typed[key], known[key])) continue
            const value = checked[key]
            // Without this, a space that the schema removes would stay a change after the save
            if (!sameValue(value, typed[key]) && sameValue(form.getValues(key), typed[key]))
                form.setValue(key, value, { shouldDirty: true })
            if (!sameValue(value, known[key])) changes[key] = value
        }
        results.add(changes)
        if (Object.keys(changes).length > 0)
            live.noteSent(known, { written: changes, values: changes })
        return changes
    }

    const fail = (error: unknown, changes: unknown, answer = error) => {
        const written = writtenOf(changes)
        live.noteFailed(written, answer)
        if (written && live.isOfLeftRecord(written)) showErrorOfLeft(error)
        else showError(error)
    }

    return {
        form,
        /**
         * True while a save would write something, and for a text that the user typed before the row came. The question
         * of `useLeaveGuard` and the Save button read it.
         */
        isDirty,
        /** True while `changes()` asks the server what became of a save with no answer. It counts as a save. */
        isReading: live.isReading,
        /**
         * Checks the form, and gives the fields that the user changed: `{}` for none. Null when the save cannot go on,
         * and then the user sees why. A second call at the same time waits for the first.
         */
        changes: () => live.inTurn(plan),
        /**
         * The row has `changes`. Give the same object that `changes()` gave. A dialog closes only when `isClean` is
         * true: the user can have typed more during the save. `isDirty` of the last render does not know that yet.
         * `isClean` is false too when the form is gone or has another row, because there is nothing to close.
         */
        markSaved: (changes: Partial<T>): { isClean: boolean } => {
            const written = writtenOf(changes)
            if (!written) throw new Error('markSaved needs the same object that changes() gave')
            live.noteSaved(written)
            if (live.hasLeft() || live.isOfLeftRecord(written)) return { isClean: false }
            return { isClean: live.isClean() }
        },
        /**
         * The server refused the save, or did not answer: its values are changes again. After a lost answer, a field is a
         * change with any value, also the old one, until a save of it succeeds or the row comes. The user sees the error.
         */
        onError: (error: unknown, changes?: unknown) => fail(error, changes),
        /**
         * For a save of more than one write that failed after the server took one of them. As after a lost answer, what
         * the row shows is then what the server has, and not a change that the store takes back.
         */
        onPartError: (error: unknown, changes: unknown) =>
            fail(error, changes, new FerrobaseError('unknown_outcome', 'a part is stored')),
    }
}
