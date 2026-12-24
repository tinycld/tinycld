import { RuleBuilderForm } from '@tinycld/core/client/internal/components/rules/RuleBuilderForm'
import {
    type RuleSession,
    useRuleSession,
} from '@tinycld/core/client/internal/components/rules/use-rule-session'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import type { BuilderPreset, RuleScope } from '@tinycld/core/client/internal/lib/automation/draft'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { type ReactNode, useState } from 'react'
import { Text } from 'react-native'

export type { BuilderPreset, RuleScope }

export interface RuleBuilderProps {
    isOpen: boolean
    onClose: () => void
    /** Of a new rule. An owner or an admin can still change it in the builder, until the first save. */
    scope: RuleScope
    /** The rule to change. Without it, the rule is new. */
    ruleId?: string
    /** Offers only the triggers of this package, and those with no record, such as a schedule. */
    presetPkg?: string
    /** What a new rule starts with. */
    preset?: BuilderPreset
}

/** The dialog that makes or changes a rule. Each open starts a new form. */
export function RuleBuilder(props: RuleBuilderProps) {
    // The content is still there while the dialog goes away, and an open in that time must not show its draft
    const { isOpen, ruleId } = props
    const [session, setSession] = useState({ isOpen, ruleId, count: isOpen ? 1 : 0 })
    // Another rule also starts a new form, or its save would write the draft of the first rule
    if (session.isOpen !== isOpen || (isOpen && session.ruleId !== ruleId)) {
        setSession({ isOpen, ruleId, count: isOpen ? session.count + 1 : session.count })
    }
    if (session.count === 0) return null
    return <BuilderDialog key={session.count} {...props} />
}

const DISCARD_QUESTION = {
    title: 'Discard changes?',
    message: 'Your changes to this rule are not saved.',
    confirmLabel: 'Discard',
    isDestructive: true,
}

// The server can have the rule, and then it is on
const MAYBE_SAVED_QUESTION = {
    title: 'Leave this rule?',
    message:
        'The server did not answer, so the rule may be saved already. Look for it in the list. What you changed after that is lost.',
    confirmLabel: 'Leave',
    isDestructive: true,
}

// The write is on its way, so to leave discards nothing yet. A late refusal shows a message, but the draft is gone.
const SAVING_QUESTION = {
    title: 'Leave during the save?',
    message: 'The rule is still being saved. If the save fails, your changes are lost.',
    confirmLabel: 'Leave',
    isDestructive: false,
}

function questionOf({ isSaving, isMaybeSaved }: RuleSession) {
    if (isSaving) return SAVING_QUESTION
    return isMaybeSaved ? MAYBE_SAVED_QUESTION : DISCARD_QUESTION
}

/**
 * The draft and its guard are here, in the page, and not in the content of the dialog: on native, the content is drawn
 * outside of the page, where nothing can hold a move of the page.
 */
function BuilderDialog(props: RuleBuilderProps) {
    const { isOpen, ruleId, presetPkg } = props
    const session = useRuleSession(props)
    const { discard } = session
    return (
        <>
            <Dialog
                isOpen={isOpen}
                onClose={session.requestClose}
                keepsDraft={session.isDirty}
                title={ruleId ? 'Edit rule' : 'New rule'}
                size="lg"
                testID="rule-builder"
            >
                <BuilderContent session={session} presetPkg={presetPkg} />
            </Dialog>
            <ConfirmDialog
                isOpen={discard.isAsking}
                onClose={discard.keep}
                // A move that removes the page can come while another page is above it, and it waits for the answer
                closesOnNavigate={!discard.isMoveWaiting}
                onConfirm={discard.confirm}
                {...questionOf(session)}
                cancelLabel="Keep editing"
                requiresServer={false}
            />
        </>
    )
}

interface BuilderContentProps {
    session: RuleSession
    presetPkg: string | undefined
}

function BuilderContent({ session, presetPkg }: BuilderContentProps) {
    const { start, catalog, isError, isGone, retry, requestClose } = session
    // Also after a failure of the live query of the rule: a form that is open keeps its text
    if (start !== undefined && catalog !== undefined) {
        return (
            <RuleBuilderForm
                session={session}
                start={start}
                catalog={catalog}
                presetPkg={presetPkg}
            />
        )
    }
    if (isError) {
        return (
            <BuilderMessage onClose={requestClose}>
                <LoadFailure testID="rule-builder-failure" what="page" isVisible onRetry={retry} />
            </BuilderMessage>
        )
    }
    const text = isGone ? 'This rule does not exist any more.' : 'Loading…'
    return (
        <BuilderMessage onClose={requestClose}>
            <Text className="text-sm text-foreground">{text}</Text>
        </BuilderMessage>
    )
}

function BuilderMessage({ children, onClose }: { children: ReactNode; onClose: () => void }) {
    return (
        <>
            <Dialog.Body>{children}</Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={onClose} label="Close" />
            </Dialog.Footer>
        </>
    )
}
