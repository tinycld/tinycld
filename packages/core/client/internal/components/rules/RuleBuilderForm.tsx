import { useWindowHeight } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { ActionsCard } from '@tinycld/core/client/internal/components/rules/ActionsCard'
import { ConditionsCard } from '@tinycld/core/client/internal/components/rules/ConditionsCard'
import { DryRunPanel } from '@tinycld/core/client/internal/components/rules/DryRunPanel'
import { ScopeChoice } from '@tinycld/core/client/internal/components/rules/ScopeChoice'
import { TriggerCard } from '@tinycld/core/client/internal/components/rules/TriggerCard'
import type {
    DraftStart,
    RuleSession,
} from '@tinycld/core/client/internal/components/rules/use-rule-session'
import {
    draftOfRule,
    isSameDraft,
    type Rule,
    type RuleDraft,
} from '@tinycld/core/client/internal/lib/automation/draft'
import {
    type RuleForm,
    useDraftValues,
    useRuleDraft,
} from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import { useFormRow } from '@tinycld/core/client/internal/lib/forms/use-form-row'
import { extendCatalogForDraft } from '@tinycld/core/client/lib/automation/form-trigger'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { FormErrorSummary, TextInput, Toggle } from '@tinycld/core/client/ui/form'
import type { ButtonShortcut } from '@tinycld/core/client/ui/shortcut-button'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { useMemo } from 'react'
import { ScrollView, Text, View } from 'react-native'

interface RuleBuilderFormProps {
    session: RuleSession
    start: DraftStart
    catalog: CatalogResponse
    presetPkg: string | undefined
}

const SAVE_SHORTCUT: ButtonShortcut = { keys: '$mod+s', scope: 'modal', allowInInputs: true }

/** Below this height of the window, a phone is on its side. With a keyboard, only one field has room there. */
const LOW_HEIGHT = 480

function useRuleBuilder(props: RuleBuilderFormProps) {
    const { formControl, stored } = props.start
    const values = useDraftValues(formControl)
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
    const form = useRuleDraft(values, catalog, stored)
    return {
        form,
        catalog,
        trigger: catalog.triggers.find(({ ref }) => ref === triggerRef),
        submit: () => void form.handleSubmit(props.session.save)(),
    }
}

/** What happened to the rule on another device since the builder opened it. */
function noticeOf(
    { isSaving, isGone, current }: RuleSession,
    stored: RuleDraft | undefined,
    form: RuleForm
): string | null {
    if (isGone) {
        return 'This rule was deleted, so you cannot save it any more. Copy what you need, and make a new rule.'
    }
    // Its own save changes the rule too
    if (isSaving || !isChangedElsewhere(form, stored, current)) return null
    return 'This rule changed after you opened it. If you save, your version replaces it.'
}

/** The content of the builder. It is drawn outside of the page on native: see `RuleBuilder`. */
export function RuleBuilderForm(props: RuleBuilderFormProps) {
    const { session, presetPkg } = props
    const { stored } = props.start
    const { isSaving, requestClose } = session
    const { form, catalog, trigger, submit } = useRuleBuilder(props)
    const isNew = stored === undefined
    const isLow = useWindowHeight() < LOW_HEIGHT
    return (
        <>
            <Dialog.Body contentClassName="px-5 pb-4 gap-4">
                <ChangedNotice text={noticeOf(session, stored, form)} />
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
                    <ScopeField isVisible={session.canChangeScope} form={form} />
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
                <ErrorList isVisible={isLow} form={form} />
            </Dialog.Body>
            <PinnedErrors isVisible={!isLow} form={form} />
            <Dialog.Footer>
                <ErrorNote isVisible={isLow} form={form} />
                <Dialog.CancelButton onPress={requestClose} isDisabled={isSaving} />
                <Dialog.ActionButton
                    label={isSaving ? 'Saving…' : 'Save'}
                    onPress={submit}
                    isDisabled={isSaving}
                    shortcut={SAVE_SHORTCUT}
                    testID="rule-builder-save"
                />
            </Dialog.Footer>
        </>
    )
}

function isChangedElsewhere(
    form: RuleForm,
    stored: RuleDraft | undefined,
    current: Rule | undefined
): boolean {
    if (stored === undefined || current === undefined) return false
    const now = draftOfRule(current)
    // Not after a save, while the dialog closes: the rule is then what the form has
    return !isSameDraft(now, stored) && !isSameDraft(now, form.draft)
}

function ChangedNotice({ text }: { text: string | null }) {
    return (
        <View accessibilityLiveRegion="polite">
            <NoticeText text={text} />
        </View>
    )
}

function NoticeText({ text }: { text: string | null }) {
    if (text === null) return null
    return (
        <Text className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
            {text}
        </Text>
    )
}

function ScopeField({ isVisible, form }: { isVisible: boolean; form: RuleForm }) {
    const { isAdmin } = useCurrentRole()
    if (!isVisible || !isAdmin) return null
    // A trigger can be only for the organization
    return <ScopeChoice control={form.control} onValueChange={form.check} />
}

interface ErrorsProps {
    isVisible: boolean
    form: RuleForm
}

/** Above the buttons, so that they stay in view. Each error is also at its field. */
function PinnedErrors({ isVisible, form }: ErrorsProps) {
    if (!isVisible) return null
    return (
        <View accessibilityLiveRegion="polite" className="shrink-0">
            {/* A rule with many empty fields has a long list */}
            <ScrollView className="max-h-[20vh] grow-0" contentContainerClassName="px-5">
                <ErrorList isVisible form={form} />
            </ScrollView>
        </View>
    )
}

function ErrorList({ isVisible, form }: ErrorsProps) {
    if (!isVisible) return null
    return (
        <FormErrorSummary
            errors={form.errors}
            isEnabled={form.isSubmitted}
            showFieldNames={false}
        />
    )
}

/** For a low screen, where the list scrolls with the fields: a refused save must show at once. */
function ErrorNote({ isVisible, form }: ErrorsProps) {
    if (!isVisible) return null
    return (
        <View accessibilityLiveRegion="polite" className="min-w-0 flex-1">
            <Text className="text-xs text-danger" numberOfLines={2}>
                {form.isSubmitted ? errorNoteOf(form.errors) : ''}
            </Text>
        </View>
    )
}

function errorNoteOf(errors: RuleForm['errors']): string {
    const places = Object.keys(errors)
    if (places.length === 0) return ''
    // A refusal of the whole rule has no field to correct
    if (places.every(place => place === 'root')) return 'Not saved. See the message above.'
    return 'Not saved. Correct the errors above.'
}
