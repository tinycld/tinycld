import type { RuleBuilderProps } from '@tinycld/core/client/components/rules/RuleBuilder'
import {
    draftOfRule,
    emptyDraft,
    type Rule,
    type RuleDraft,
} from '@tinycld/core/client/internal/lib/automation/draft'
import { ruleSaveErrors } from '@tinycld/core/client/internal/lib/automation/rule-refusals'
import { useAutomationCatalog } from '@tinycld/core/client/internal/lib/automation/use-automation-catalog'
import { useRule } from '@tinycld/core/client/internal/lib/automation/use-rule'
import {
    type DraftControl,
    makeDraftControl,
    useIsDraftDirty,
} from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { hasCode, hasReason } from '@tinycld/core/client/internal/lib/refusals'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { useLeaveGuard } from '@tinycld/core/client/lib/use-leave-guard'
import { useState } from 'react'

/** What the form of the builder starts from. It stays the same until the builder closes. */
export interface DraftStart {
    /** The rule as the builder opened it. Without it, the rule is new. */
    stored: RuleDraft | undefined
    initial: RuleDraft
    formControl: DraftControl
}

function startOf(initial: RuleDraft, stored?: RuleDraft): DraftStart {
    return { stored, initial, formControl: makeDraftControl(initial) }
}

function startOfRule(rule: Rule): DraftStart {
    const stored = draftOfRule(rule)
    return startOf(stored, stored)
}

const NOTICE_MS = 5000

/** The list that is open does not show a rule of the other scope. */
function noteOtherList({ name, scope }: RuleDraft): void {
    const list = scope === 'org' ? 'the rules of the organization' : 'your own rules'
    useToastStore.getState().addToast({
        title: `“${name}” is saved`,
        body: `You find it in ${list}.`,
        variant: 'info',
        duration: NOTICE_MS,
    })
}

/** One open of the builder: the rule that it loads, the draft, the save, and the question before a draft goes away. */
export function useRuleSession({ isOpen, ruleId, scope, preset, onClose }: RuleBuilderProps) {
    const newRule = useNewRecordId()
    // The drafts of the saves that got no answer: the server can have the last one that reached it. Also of a rule that
    // exists, which `newRule` does not know
    const [unanswered, setUnanswered] = useState<RuleDraft[]>([])
    const isMaybeSaved = unanswered.length > 0
    const idOnServer = isMaybeSaved ? (ruleId ?? newRule.id) : ruleId
    // A closed builder needs no live query
    const { rule: current, isLoading, ...stored } = useRule(isOpen ? idOnServer : undefined)
    const { catalog, ...known } = useAutomationCatalog()
    // From the open: another device can change or delete the rule, and the typed text must not go away with it
    const [start, setStart] = useState(() =>
        ruleId === undefined ? startOf(emptyDraft(scope, preset)) : undefined
    )
    if (start === undefined && current !== undefined) setStart(startOfRule(current))

    const isGone =
        isOpen && ruleId !== undefined && !isLoading && !stored.isError && current === undefined
    // The form of the rule of the save that was refused for the proof: the user can select another one then
    const [refusedForm, setRefusedForm] = useState<string | null>(null)
    const { save } = useRuleMutations({
        onSaveError: (error, sent) => {
            const isUnsafe = hasReason('unsafe_auto_reply')(error)
            setRefusedForm(isUnsafe ? (sent.draft.triggerConfig.form ?? null) : null)
            if (hasCode('unknown_outcome')(error)) setUnanswered(drafts => [...drafts, sent.draft])
            if (start) ruleSaveErrors(start.formControl)(error, sent.draft)
        },
    })
    const isSaving = save.isPending
    const isDirty = useIsDraftDirty(start)
    // Also during a save: the server can refuse it, and then the draft is all that the person has
    const leave = useLeaveGuard(isOpen && isDirty)
    const [isAsking, setIsAsking] = useState(false)

    return {
        start,
        catalog,
        current,
        isGone,
        isError: known.isError || stored.isError,
        retry: () => {
            if (known.isError) known.retry()
            if (stored.isError) stored.retry()
        },
        isDirty,
        isSaving,
        unanswered,
        /** A save got no answer, so no text may say that the rule is not saved. */
        isMaybeSaved,
        /** The last save was refused because this form asks its visitors for no proof of work. */
        refusedForm,
        save: (draft: RuleDraft) => {
            if (isSaving || start === undefined) return
            const onSuccess = () => {
                onClose()
                if (ruleId === undefined && draft.scope !== scope) noteOtherList(draft)
            }
            save.mutate({ target: ruleId ?? newRule, isGone, draft }, { onSuccess })
        },
        requestClose: () => {
            if (isSaving) return
            if (isDirty) setIsAsking(true)
            else onClose()
        },
        discard: {
            // A save can end while the question is open, and closes the builder
            isAsking: isOpen && (isAsking || leave.isConfirming),
            isMoveWaiting: leave.isConfirming,
            keep: () => {
                setIsAsking(false)
                leave.cancel()
            },
            confirm: () => {
                setIsAsking(false)
                if (leave.isConfirming) leave.discard()
                onClose()
            },
        },
    }
}

export type RuleSession = ReturnType<typeof useRuleSession>
