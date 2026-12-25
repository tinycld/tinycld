import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { useLiveQuery } from '@tanstack/react-db'
import { type RuleDraft, rowOfDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import { SAVE_REFUSALS } from '@tinycld/core/client/internal/lib/automation/rule-refusals'
import { useAutomationCalls } from '@tinycld/core/client/internal/lib/automation/use-automation-calls'
import { isGone, saved, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { type NewRecord, saveNewRecord } from '@tinycld/core/client/lib/new-record'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { UserError } from '@tinycld/core/client/lib/user-error'
import schema from '@tinycld/core/schema'

interface SavedDraft {
    /** The id of a rule that exists, or the record of `useNewRecordId` for a new one. */
    target: string | NewRecord
    /** The live query of the rule answered, and the rule is not there. Without it, the rule can be one that did not load. */
    isGone?: boolean
    draft: RuleDraft
}

interface RuleMutationsOptions {
    /** For the form that shows the refusal. Without it, the user gets a notice. */
    onSaveError?: (error: Error, sent: SavedDraft) => void
}

const NOT_LOADED = 'This rule did not load. Try again.'
/** The shared text speaks of a change, and a run is none. */
const RUN_REFUSALS = {
    unknown_outcome:
        'The server did not answer. The run may have started: look in the run history before you try again.',
}

const NOTICE_MS = 5000

/** Says that a run started. Its result comes later, and only the history has it. */
function noteRunStarted(name: string): void {
    useToastStore.getState().addToast({
        title: `“${name}” started`,
        body: 'The run history shows the result.',
        variant: 'info',
        duration: NOTICE_MS,
    })
}

/** The writes and the calls for rules. */
export function useRuleMutations({ onSaveError }: RuleMutationsOptions = {}) {
    const rules = usePackage('core').collection(schema.rules)
    const { userId } = useFerrobase()
    const calls = useAutomationCalls()
    // The rules that the user can read, of both scopes. The place of a new rule comes from here, and not from the time
    // when the builder opened: another rule can come in between
    const { collection: places } = useLiveQuery({
        queryKey: ['rule-places'],
        query: q =>
            q.from({ rule: rules }).select(({ rule }) => ({
                id: rule.id,
                scope: rule.scope,
                position: rule.position,
            })),
    })

    async function nextPosition(scope: RuleDraft['scope']): Promise<number> {
        const all = await places.toArrayWhenReady()
        const ofScope = all.filter(place => place.scope === scope)
        return Math.max(-1, ...ofScope.map(({ position }) => position ?? 0)) + 1
    }

    const save = useMutation({
        mutationKey: ['automation', 'save'],
        mutationFn: async (sent: SavedDraft) => {
            const { target, isGone: isRuleGone = false, draft } = sent
            const row = rowOfDraft(draft)
            const change = (id: string, changed: Partial<typeof row>) =>
                rules.update(id, stored => void Object.assign(stored, changed))
            if (typeof target === 'string') {
                if (rules.has(target)) return saved(change(target, row), () => false)
                throw new UserError(isRuleGone ? SAVE_REFUSALS.not_found : NOT_LOADED)
            }
            // A return would close the builder as after a save
            if (userId === null) throw new UserError('You are not signed in.')
            const { scope } = draft
            const place = { owner: userId, scope, position: await nextPosition(scope) }
            await saveNewRecord(rules, target, {
                values: row,
                insert: id => rules.insert({ id, ...place, enabled: true, ...row }),
                change,
            })
        },
        onError: onSaveError ?? showRefusal('automation.save', SAVE_REFUSALS),
    })

    const remove = useMutation({
        mutationFn: (id: string) => saved(rules.delete(id), isGone),
        onError: showRefusal('automation.delete', { rule_denied: 'You cannot delete this rule.' }),
    })

    const setEnabled = useMutation({
        mutationFn: function* ({ id, enabled }: { id: string; enabled: boolean }) {
            yield rules.update(id, stored => {
                stored.enabled = enabled
            })
        },
        onError: showRefusal('automation.enable', SAVE_REFUSALS),
    })

    const reorder = useMutation({
        mutationFn: async (ids: string[]) => {
            const moved = [...ids.entries()].filter(
                ([position, id]) => rules.has(id) && rules.get(id)?.position !== position
            )
            if (moved.length === 0) return
            // One request: with half of an order, rules run in an order that nobody chose
            const transaction = atomic(() => {
                for (const [position, id] of moved) {
                    rules.update(id, stored => {
                        stored.position = position
                    })
                }
            })
            await saved(transaction, () => false)
        },
        onError: showRefusal('automation.reorder', SAVE_REFUSALS),
    })

    const runNow = useMutation({
        mutationFn: ({ id }: { id: string; name: string }) => calls.run(id),
        // Not at `mutate`: there, only the last of two runs would have its notice
        onSuccess: (_, { name }) => noteRunStarted(name),
        onError: showRefusal('automation.run', RUN_REFUSALS),
    })
    const retry = useMutation({
        mutationFn: calls.runAgain,
        onError: showRefusal('automation.retry', RUN_REFUSALS),
    })
    // The panel of the test shows the error of the mutation
    const dryRun = useMutation({ mutationFn: calls.dryRun, onError: () => {} })

    return { save, remove, setEnabled, reorder, runNow, retry, dryRun }
}
