import { log } from '@tinycld/core/client/lib/logger'
import { useEffect, useRef } from 'react'
import type { PatchResult, useFormEdit } from './use-form-edit'

type Edit = Pick<ReturnType<typeof useFormEdit>, 'form' | 'patch' | 'markSaved' | 'markFailed'>

export const AUTO_PATCH_DELAY_MS = 400

/**
 * Saves an edit form as the user changes it: each change restarts a short
 * timer; when it fires, `patch()` collects the dirty keys, `save` writes them
 * and the keys are marked saved. A change that lands while a save is in
 * flight waits for it, so two writes never race. A change of another person that
 * comes into the form saves nothing.
 *
 * `save` may throw: the error is logged, the keys stay dirty, and the next
 * change (or unmount) tries again. Pending changes are flushed on unmount.
 *
 * Subscribes to the form outside React's render cycle (`form.subscribe`), so
 * typing never re-renders the screen that owns the form.
 */
export function useAutoPatch(
    edit: Edit,
    save: (split: Omit<PatchResult, 'written'>) => Promise<void>,
    delayMs = AUTO_PATCH_DELAY_MS
) {
    const latest = useRef({ edit, save })
    latest.current = { edit, save }
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const inFlight = useRef<Promise<void> | null>(null)
    const queued = useRef(false)
    // `form.formState` is a render-time snapshot and goes stale without re-renders; the subscription is the live source.
    const isDirty = useRef(false)

    useEffect(() => {
        const run = async () => {
            if (inFlight.current) {
                queued.current = true
                return
            }
            const { edit: current, save: write } = latest.current
            if (!isDirty.current) return
            inFlight.current = (async () => {
                let sent: PatchResult['written'] | undefined
                try {
                    const result = await current.patch()
                    if (!result) return
                    const { written, ...split } = result
                    // Another person can have made the same change, so there can be nothing left to write
                    if (Object.keys(written).length === 0) return
                    sent = written
                    await write(split)
                    current.markSaved(written)
                } catch (err) {
                    log.error('forms.auto-patch', err)
                    if (sent) current.markFailed(sent)
                }
            })().finally(() => {
                inFlight.current = null
                if (queued.current) {
                    queued.current = false
                    void run()
                }
            })
            await inFlight.current
        }
        const schedule = () => {
            if (timer.current) clearTimeout(timer.current)
            timer.current = setTimeout(() => {
                timer.current = null
                void run()
            }, delayMs)
        }
        const unsubscribe = edit.form.subscribe({
            formState: { values: true, isDirty: true },
            callback: state => {
                isDirty.current = Boolean(state.isDirty)
                // A change of the user has the name of its field. One of another person has none, and must not start
                // a save: a save that the server refuses would start itself again for each change that comes in.
                if (isDirty.current && state.name) schedule()
            },
        })
        return () => {
            unsubscribe()
            if (timer.current) clearTimeout(timer.current)
            timer.current = null
            // Also with no timer: a refused save left its changes in the form
            void run()
        }
    }, [edit.form, delayMs])
}
