import type { RecordSizeProblem } from '@tinycld/core/shared/internal/lib/forms/record-size'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormState, FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { FieldErrors, UseFormReturn } from 'react-hook-form'
import { ownErrorOf } from './own-error'
import { pathOfSize } from './with-record-size-limit'

type Form = Pick<UseFormReturn<FormValues>, 'watch' | 'clearErrors' | 'getFieldState'>

/** The fields that a person does not see, for the text of `recordSizeProblem`. */
export const hiddenKeysOf = (def: FormDefinition, state: FormState): ReadonlySet<string> =>
    new Set<string>(def.fields.filter(f => !state.fields[f.key]?.visible).map(f => f.key))

/**
 * Takes the error of the size of a record away when a change of any field corrects it. react-hook-form checks only the
 * field that changed, and the error is on the largest one.
 *
 * `problemNow` gives the problem of the values that the form has. Call `note` with the result of the check of each save.
 */
export function useSizeError(
    { watch, clearErrors, getFieldState }: Form,
    problemNow: () => RecordSizeProblem | null
) {
    const shown = useRef<{ path: string; message: string } | null>(null)
    const latest = useRef(problemNow)
    useLayoutEffect(() => {
        latest.current = problemNow
    })

    const clear = useCallback(() => {
        const error = shown.current
        shown.current = null
        if (!error) return
        const entry = getFieldState(error.path).error as FieldErrors[string]
        const own = ownErrorOf(entry)
        // Another error can have its place: one of the server, or of the next record
        if (own?.message !== error.message) return
        // The errors of the cells of a table stay
        clearErrors(own === entry ? error.path : `${error.path}.root`)
    }, [clearErrors, getFieldState])
    const check = useCallback(() => {
        if (shown.current && latest.current() === null) clear()
    }, [clear])

    // Effects, because a change of a value is an event of the form and not of a render. The second one is for the values
    // of the record that the form does not have
    useEffect(() => watch(check).unsubscribe, [watch, check])
    useEffect(check)

    return (problem: RecordSizeProblem | null) => {
        const next = problem && { path: pathOfSize(problem), message: problem.message }
        if (next?.path !== shown.current?.path) clear()
        shown.current = next
    }
}
