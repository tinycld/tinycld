import { log } from '@tinycld/core/client/lib/logger'
import { useLayoutEffect, useRef } from 'react'
import type { PatchResult, useFormEdit } from './use-form-edit'

type Edit = Pick<
    ReturnType<typeof useFormEdit>,
    'form' | 'recordId' | 'patch' | 'markSaved' | 'markFailed'
>
type Save = (split: Omit<PatchResult, 'written'>) => Promise<void>

export const AUTO_PATCH_DELAY_MS = 400

/** Watches the form for one record and saves it. `current` gives the edit of the last render of that record. */
function watchRecord(
    form: Edit['form'],
    recordId: string,
    current: () => { edit: Edit; save: Save },
    delayMs: number
) {
    let timer: ReturnType<typeof setTimeout> | null = null
    let isInFlight = false
    let isQueued = false
    // `form.formState` is a render-time snapshot and goes stale without re-renders; the subscription is the live source.
    let isDirty = false

    const write = async () => {
        const { edit, save } = current()
        let sent: PatchResult['written'] | undefined
        try {
            const result = await edit.patch()
            if (!result) return
            const { written, ...split } = result
            // Another person can have made the same change, so there can be nothing left to write
            if (Object.keys(written).length === 0) return
            sent = written
            await save(split)
            edit.markSaved(written)
        } catch (err) {
            log.error('forms.auto-patch', err, { recordId })
            if (sent) edit.markFailed(sent)
        }
    }
    const run = async () => {
        if (isInFlight) {
            isQueued = true
            return
        }
        if (!isDirty) return
        isInFlight = true
        await write()
        isInFlight = false
        if (!isQueued) return
        isQueued = false
        await run()
    }
    const stopTimer = () => {
        if (timer) clearTimeout(timer)
        timer = null
    }
    const unsubscribe = form.subscribe({
        formState: { values: true, isDirty: true },
        callback: state => {
            isDirty = Boolean(state.isDirty)
            // A change of the user has the name of its field. One of another person has none, and must not start
            // a save: a save that the server refuses would start itself again for each change that comes in.
            if (!isDirty || !state.name) return
            stopTimer()
            timer = setTimeout(run, delayMs)
        },
    })
    return () => {
        unsubscribe()
        stopTimer()
        // Also with no timer: a refused save left its changes in the form
        void run()
    }
}

/**
 * Saves an edit form as the user changes it: each change restarts a short
 * timer; when it fires, `patch()` collects the dirty keys, `save` writes them
 * and the keys are marked saved. A change that lands while a save is in
 * flight waits for it, so two writes never race. A change of another person that
 * comes into the form saves nothing.
 *
 * `save` may throw: the error is logged, the keys stay dirty, and the next
 * change (or unmount) tries again. Pending changes are flushed on unmount, and
 * when the form goes to another record: they go to the `save` of the last render
 * of their own record.
 *
 * Subscribes to the form outside React's render cycle (`form.subscribe`), so
 * typing never re-renders the screen that owns the form.
 */
export function useAutoPatch(edit: Edit, save: Save, delayMs = AUTO_PATCH_DELAY_MS) {
    const latest = useRef({ edit, save })
    const { form, recordId } = edit

    // Layout effects: a commit runs each cleanup before its first layout effect. So the last flush of a record finds the
    // last render of that record here, and its values still in the form.
    useLayoutEffect(() => {
        latest.current = { edit, save }
    })
    useLayoutEffect(() => {
        let last: typeof latest.current | undefined
        const stop = watchRecord(form, recordId, () => last ?? latest.current, delayMs)
        return () => {
            last = latest.current
            stop()
        }
    }, [form, recordId, delayMs])
}
