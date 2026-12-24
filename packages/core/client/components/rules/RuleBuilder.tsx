import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import {
    type CloseGuard,
    RuleBuilderForm,
} from '@tinycld/core/client/internal/components/rules/RuleBuilderForm'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import type {
    BuilderPreset,
    Rule,
    RuleScope,
} from '@tinycld/core/client/internal/lib/automation/draft'
import { useAutomationCatalog } from '@tinycld/core/client/internal/lib/automation/use-automation-catalog'
import { useRule } from '@tinycld/core/client/internal/lib/automation/use-rule'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { type ReactNode, type RefObject, useRef, useState } from 'react'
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
export function RuleBuilder({ isOpen, onClose, ...props }: RuleBuilderProps) {
    // On a phone the content is still there while the sheet slides out, and an open in that time must not show its draft
    // A dialog that becomes a sheet builds its content again, and the draft would go away when a tablet turns. So the
    // builder keeps the form in which it opened.
    const isSheet = useBreakpoint() === 'mobile'
    const [session, setSession] = useState({ isOpen, count: 0, isSheet })
    if (session.isOpen !== isOpen) {
        setSession(isOpen ? { isOpen, count: session.count + 1, isSheet } : { ...session, isOpen })
    }
    // The form asks about its changes before it lets the dialog close
    const guard = useRef<CloseGuard>(null)
    // Read here: on native, the content is drawn outside of the page
    const { pathname } = useUrl()
    const requestClose = () => (guard.current ? guard.current.requestClose() : onClose())
    return (
        <Dialog
            isOpen={isOpen}
            onClose={requestClose}
            title={props.ruleId ? 'Edit rule' : 'New rule'}
            size="lg"
            presentation={session.isSheet ? 'sheet' : 'dialog'}
            testID="rule-builder"
        >
            <BuilderContent
                key={session.count}
                guard={guard}
                pathname={pathname}
                onClose={onClose}
                {...props}
            />
        </Dialog>
    )
}

interface BuilderContentProps extends Omit<RuleBuilderProps, 'isOpen'> {
    guard: RefObject<CloseGuard | null>
    pathname: string
}

function BuilderContent({ ruleId, onClose, ...props }: BuilderContentProps) {
    const { rule: record, isLoading, ...stored } = useRule(ruleId)
    const { catalog, ...known } = useAutomationCatalog()
    // The form keeps the rule that it opened: another device can delete it, and the typed text must not go away with it
    const [opened, setOpened] = useState<Rule>()
    if (opened === undefined && record !== undefined) setOpened(record)

    // A form that is open keeps its text, also when the live query of its rule stops
    if (known.isError || (stored.isError && opened === undefined)) {
        const retry = () => {
            if (known.isError) known.retry()
            if (stored.isError) stored.retry()
        }
        return (
            <BuilderMessage onClose={onClose}>
                <LoadFailure testID="rule-builder-failure" what="page" isVisible onRetry={retry} />
            </BuilderMessage>
        )
    }
    const isGone = ruleId !== undefined && !isLoading && record === undefined
    if (isGone && opened === undefined) {
        return (
            <BuilderMessage onClose={onClose}>
                <Text className="text-sm text-foreground">This rule does not exist any more.</Text>
            </BuilderMessage>
        )
    }
    if (catalog === undefined || (ruleId !== undefined && opened === undefined)) {
        return (
            <BuilderMessage onClose={onClose}>
                <Text className="text-sm text-muted-foreground">Loading…</Text>
            </BuilderMessage>
        )
    }
    return (
        <RuleBuilderForm
            catalog={catalog}
            opened={opened}
            current={record}
            onClose={onClose}
            {...props}
        />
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
