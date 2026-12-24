import { ActionsCard } from '@tinycld/core/client/internal/components/rules/ActionsCard'
import { ConditionsCard } from '@tinycld/core/client/internal/components/rules/ConditionsCard'
import { DryRunPanel } from '@tinycld/core/client/internal/components/rules/DryRunPanel'
import { ScopeChoice } from '@tinycld/core/client/internal/components/rules/ScopeChoice'
import { TriggerCard } from '@tinycld/core/client/internal/components/rules/TriggerCard'
import {
    type BuilderPreset,
    draftOfRule,
    emptyDraft,
    isSameDraft,
    type Rule,
    type RuleScope,
} from '@tinycld/core/client/internal/lib/automation/draft'
import { ruleSaveErrors } from '@tinycld/core/client/internal/lib/automation/rule-refusals'
import {
    type RuleForm,
    useDraftValues,
    useRuleDraft,
} from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import { useRuleMutations } from '@tinycld/core/client/internal/lib/automation/use-rule-mutations'
import { useFormRow } from '@tinycld/core/client/internal/lib/forms/use-form-row'
import { extendCatalogForDraft } from '@tinycld/core/client/lib/automation/form-trigger'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useLeaveGuard } from '@tinycld/core/client/lib/use-leave-guard'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { FormErrorSummary, TextInput, Toggle } from '@tinycld/core/client/ui/form'
import type { ButtonShortcut } from '@tinycld/core/client/ui/shortcut-button'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { type RefObject, useImperativeHandle, useMemo, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'

export interface CloseGuard {
    /** Closes the builder, or asks first when the draft has changes. */
    requestClose: () => void
}

interface RuleBuilderFormProps {
    catalog: CatalogResponse
    /** The rule as the builder opened it. Without it, the rule is new. */
    opened: Rule | undefined
    /** The rule as it is now. */
    current: Rule | undefined
    scope: RuleScope
    presetPkg?: string
    preset?: BuilderPreset
    guard: RefObject<CloseGuard | null>
    /** Of the page now, which can be another one than at the open. */
    pathname: string
    onClose: () => void
}

const SAVE_SHORTCUT: ButtonShortcut = { keys: '$mod+s', scope: 'modal', allowInInputs: true }

function useRuleBuilder(props: RuleBuilderFormProps) {
    const { opened, scope, preset, onClose } = props
    // From the open: a change of the rule on another device must not change what the form compares with
    const [stored] = useState(() => (opened ? draftOfRule(opened) : undefined))
    const [initial] = useState(() => stored ?? emptyDraft(scope, preset))
    const values = useDraftValues(initial)
    const { trigger: triggerRef, triggerConfig } = values.draft
    const { row: webForm } = useFormRow(triggerConfig.form)
    const definition = webForm?.definition
    const catalog = useMemo(
        () =>
            extendCatalogForDraft(
                props.catalog,
                { trigger: triggerRef, triggerConfig: { form: triggerConfig.form } },
                definition
            ),
        [props.catalog, triggerRef, triggerConfig.form, definition]
    )
    const form = useRuleDraft(values, catalog, initial, stored)
    const { save } = useRuleMutations({
        onSaveError: (error, sent) => ruleSaveErrors(form)(error, sent.draft),
    })
    const submit = form.handleSubmit(draft =>
        save.mutate({ id: opened?.id, draft }, { onSuccess: onClose })
    )
    return {
        form,
        catalog,
        stored,
        trigger: catalog.triggers.find(({ ref }) => ref === triggerRef),
        isSaving: save.isPending,
        submit: () => {
            // A second press before the answer would make a second rule
            if (!save.isPending) void submit()
        },
    }
}

/** Asks before the changes of the draft go away. */
function useDiscard(isDirty: boolean, isSaving: boolean, props: RuleBuilderFormProps) {
    const { pathname, onClose } = props
    const [isAsking, setIsAsking] = useState(false)
    const [openedAt] = useState(pathname)
    // On web, for a move to another page and for a reload
    const leave = useLeaveGuard(isDirty && !isSaving)
    const requestClose = () => {
        if (isSaving) return
        // The page is not there any more, so nobody could see the question
        if (isDirty && pathname === openedAt) setIsAsking(true)
        else onClose()
    }
    return {
        requestClose,
        isAsking: isAsking || leave.isConfirming,
        keep: () => {
            setIsAsking(false)
            leave.cancel()
        },
        discard: () => {
            setIsAsking(false)
            if (leave.isConfirming) leave.discard()
            onClose()
        },
    }
}

export function RuleBuilderForm(props: RuleBuilderFormProps) {
    const { opened, current, presetPkg, guard } = props
    const { form, catalog, stored, trigger, isSaving, submit } = useRuleBuilder(props)
    const discard = useDiscard(form.isDirty, isSaving, props)
    useImperativeHandle(guard, () => ({ requestClose: discard.requestClose }))
    const isNew = opened === undefined
    return (
        <>
            <Dialog.Body contentClassName="px-5 pb-4 gap-4">
                <ChangedNotice
                    // Its own save changes the rule too
                    isVisible={!isSaving && isChangedElsewhere(form, stored, current)}
                />
                <View>
                    <TextInput
                        control={form.control}
                        name="name"
                        label="Name"
                        placeholder="Rule name"
                        // An open rule is most often there for another part than its name
                        autoFocus={isNew}
                        onValueChange={form.check}
                        testID="rule-name"
                    />
                    <ScopeField isVisible={isNew} form={form} />
                </View>
                <TriggerCard
                    form={form}
                    catalog={catalog}
                    trigger={trigger}
                    isLocked={!isNew}
                    presetPkg={presetPkg}
                />
                <ConditionsCard form={form} trigger={trigger} />
                <ActionsCard form={form} catalog={catalog} trigger={trigger} stored={stored} />
                <DryRunPanel form={form} trigger={trigger} />
                <Toggle
                    control={form.control}
                    name="stopProcessing"
                    label="Stop processing further rules"
                    hint="When this rule matches, the rules below it do not run for the same item."
                />
            </Dialog.Body>
            <BuilderErrors form={form} />
            <Dialog.Footer>
                <Dialog.CancelButton onPress={discard.requestClose} isDisabled={isSaving} />
                <Dialog.ActionButton
                    label={isSaving ? 'Saving…' : 'Save'}
                    onPress={submit}
                    isDisabled={isSaving}
                    shortcut={SAVE_SHORTCUT}
                    testID="rule-builder-save"
                />
            </Dialog.Footer>
            <ConfirmDialog
                isOpen={discard.isAsking}
                onClose={discard.keep}
                onConfirm={discard.discard}
                title="Discard changes?"
                message="Your changes to this rule are not saved."
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                isDestructive
                requiresServer={false}
            />
        </>
    )
}

function isChangedElsewhere(
    form: RuleForm,
    stored: ReturnType<typeof draftOfRule> | undefined,
    current: Rule | undefined
): boolean {
    if (stored === undefined || current === undefined) return false
    const now = draftOfRule(current)
    // Not after a save, while the dialog closes: the rule is then what the form has
    return !isSameDraft(now, stored) && !isSameDraft(now, form.draft)
}

function ChangedNotice({ isVisible }: { isVisible: boolean }) {
    return (
        <View accessibilityLiveRegion="polite">
            <NoticeText isVisible={isVisible} />
        </View>
    )
}

function NoticeText({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
            This rule changed after you opened it. If you save, your version replaces it.
        </Text>
    )
}

function ScopeField({ isVisible, form }: { isVisible: boolean; form: RuleForm }) {
    const { isAdmin } = useCurrentRole()
    if (!isVisible || !isAdmin) return null
    return <ScopeChoice control={form.control} />
}

/** Above the buttons, so that they stay in view. Each error is also at its field. */
function BuilderErrors({ form }: { form: RuleForm }) {
    return (
        <View accessibilityLiveRegion="polite" className="shrink-0">
            {/* A rule with many empty fields has a long list */}
            <ScrollView className="max-h-[20vh] grow-0" contentContainerClassName="px-5">
                <FormErrorSummary
                    errors={form.errors}
                    isEnabled={form.isSubmitted}
                    showFieldNames={false}
                />
            </ScrollView>
        </View>
    )
}
