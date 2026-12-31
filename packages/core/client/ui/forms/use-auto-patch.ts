import { LEFT_FORM_TITLE, showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    isOpenSession,
    isSaving,
    replaceWaitingSave,
    type SaveSession,
    saveInTurn,
    sessionOfSaves,
    subscribeSessionOfSaves,
} from '@tinycld/core/client/internal/lib/forms/record-saves'
import { onAppHide } from '@tinycld/core/client/internal/lib/on-app-hide'
import { guardUnload } from '@tinycld/core/client/internal/lib/unload-guard'
import { log } from '@tinycld/core/client/lib/logger'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { PatchResult, useFormEdit } from './use-form-edit'

type Edit = Pick<
    ReturnType<typeof useFormEdit>,
    | 'form'
    | 'recordId'
    | 'recordKey'
    | 'recordDraft'
    | 'isReady'
    | 'patch'
    | 'markSaved'
    | 'markFailed'
    | 'lostSource'
    | 'isLostFieldGone'
    | 'keepLostMessage'
    | 'recheck'
>
type Save = (split: Omit<PatchResult, 'written'>) => Promise<void>

export const AUTO_PATCH_DELAY_MS = 400

/** Watches the form for one record and saves it. `current` gives the edit of the last render of that record. */
function watchRecord(
    form: Edit['form'],
    recordKey: string,
    session: SaveSession,
    current: () => { edit: Edit; save: Save },
    delayMs: number
) {
    let timer: ReturnType<typeof setTimeout> | null = null
    // `form.formState` is a render-time snapshot and goes stale without re-renders; the subscription is the live source.
    // It tells nothing at the start, and the form can have the changes of the visit before.
    let isDirty = isSaving(recordKey)
    /** Whether the user changed something that no save took yet. */
    let hasUnsent = false
    /** The last save, when it was refused, with the edit that it came from. */
    let refused: { edit: Edit; error: unknown } | undefined
    let canResend = true
    /** The user left this visit of the record, so no field can show an error. */
    let isLeft = false

    const sayWrong = (labels: string[], problem?: string) => {
        // With no save: the change stays in the form
        hasUnsent = true
        if (!isLeft || !isOpenSession(session)) return
        showErrorNotice({
            title: LEFT_FORM_TITLE,
            body:
                labels.length > 0
                    ? `These fields have wrong values and were not saved: ${labels.join(', ')}.`
                    : `Your changes were not saved: ${problem}`,
            operation: 'forms.auto-patch',
        })
    }

    const write = async () => {
        const { edit, save } = current()
        let sent: PatchResult['written'] | undefined
        try {
            // Before `patch`: a change during it sets this again
            hasUnsent = false
            refused = undefined
            const result = await edit.patch('form', sayWrong)
            if (!result) {
                hasUnsent = true
                return
            }
            const { written, ...split } = result
            // Another person can have made the same change, so there can be nothing left to write
            if (Object.keys(written).length === 0) return
            // The user can have signed out while `patch` ran
            if (!isOpenSession(session)) return
            sent = written
            await save(split)
            edit.markSaved(written)
        } catch (err) {
            hasUnsent = true
            log.error('forms.auto-patch', err, { recordId: edit.recordId })
            if (sent) edit.markFailed(sent, err)
            refused = { edit, error: err }
            resend()
        }
    }
    const draftOfNow = () => current().edit.recordDraft()
    /**
     * Sends the changes of a refused save again when the live form or record took the cause away, one time after a change
     * of the user. `patch` then takes the message away, also when nothing is left to send.
     */
    const resend = () => {
        if (!canResend || !refused?.edit.isLostFieldGone(refused.error, current().edit)) return
        canResend = false
        saveInTurn(session, recordKey, draftOfNow(), write)
    }
    const run = () => {
        // A save on its way has all but the unsent changes. When it is refused, a second one with the same values gives
        // the user the same message again.
        const isNeeded = isSaving(recordKey) ? hasUnsent : isDirty
        if (isNeeded) saveInTurn(session, recordKey, draftOfNow(), write)
    }
    const stopTimer = () => {
        if (timer) clearTimeout(timer)
        timer = null
    }
    // A save on its way is guarded by `record-saves`
    const unguard = guardUnload(() => hasUnsent && isDirty)
    // The app or the tab can end with no further moment, so the timer must not wait
    const stopOnHide = onAppHide(() => {
        stopTimer()
        run()
    })
    // A save that waits since the visit before knows only the record of that time
    replaceWaitingSave(recordKey, draftOfNow(), write)
    const unsubscribe = form.subscribe({
        formState: { values: true, isDirty: true },
        callback: state => {
            isDirty = Boolean(state.isDirty)
            if (state.name) hasUnsent = canResend = true
            // A change of the user has the name of its field. One of another person has none, and must not start
            // a save: a save that the server refuses would start itself again for each change that comes in.
            if (!state.name) return
            if (!isDirty) return current().edit.recheck()
            stopTimer()
            timer = setTimeout(run, delayMs)
        },
    })
    const stop = () => {
        isLeft = true
        unsubscribe()
        stopOnHide()
        unguard()
        stopTimer()
        // Also with no timer: a refused save left its changes in the form
        run()
    }
    return { resend, stop }
}

/**
 * Saves an edit form as the user changes it: each change restarts a short
 * timer; when it fires, `patch()` collects the dirty keys, `save` writes them
 * and the keys are marked saved. A change of another person that comes into the
 * form saves nothing.
 *
 * One save at a time runs for a record, also when the user left the record and
 * came back, or closed the screen and opened it again. A change that lands while
 * a save is in flight waits for it, and the next save has the newest values. A
 * form that opens while a save runs or waits starts with its changes.
 *
 * A wrong field does not stop the save of the others. It stays changed, with its error, and a message names it when
 * the user leaves the record with it.
 *
 * `save` may throw: the error is logged, the keys stay dirty, and the next
 * change (or unmount) tries again. After the refusal of a value whose field left
 * the form, it also tries one time by itself when the live form comes, because
 * the user has nothing to correct. It must settle: the next save of the record
 * waits for it. Pending changes are flushed on unmount, and when the form goes
 * to another record: they go to the `save` of the last render of their own
 * record. When that save is refused, no form is there to show it, so `save`
 * itself must tell the user.
 *
 * Subscribes to the form outside React's render cycle (`form.subscribe`), so
 * typing never re-renders the screen that owns the form.
 */
export function useAutoPatch(edit: Edit, save: Save, delayMs = AUTO_PATCH_DELAY_MS) {
    const latest = useRef({ edit, save })
    const resend = useRef<(() => void) | null>(null)
    const { form, recordKey, isReady, keepLostMessage } = edit
    // A screen that stays after a new sign-in starts a new visit, and does not send the text from before
    const session = useSyncExternalStore(subscribeSessionOfSaves, sessionOfSaves, sessionOfSaves)

    // Layout effects: a commit runs each cleanup before its first layout effect. So the last flush of a record finds the
    // last render of that record here, and its values still in the form.
    useLayoutEffect(() => {
        latest.current = { edit, save }
    })
    useLayoutEffect(() => {
        // Before that the form has no values, also none of the visit before
        if (!isReady) return
        let last: typeof latest.current | undefined
        const current = () => last ?? latest.current
        const watcher = watchRecord(form, recordKey, session, current, delayMs)
        resend.current = watcher.resend
        return () => {
            last = latest.current
            resend.current = null
            watcher.stop()
        }
    }, [form, recordKey, session, isReady, delayMs])
    // The live form and the live record come with a render
    useLayoutEffect(() => {
        keepLostMessage()
        resend.current?.()
    })
}
