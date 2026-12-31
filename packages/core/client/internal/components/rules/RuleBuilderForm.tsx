import { useWindowHeight } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { ActionsCard } from '@tinycld/core/client/internal/components/rules/ActionsCard'
import { ConditionsCard } from '@tinycld/core/client/internal/components/rules/ConditionsCard'
import { DryRunPanel } from '@tinycld/core/client/internal/components/rules/DryRunPanel'
import { ProofOffer } from '@tinycld/core/client/internal/components/rules/ProofOffer'
import { FixedScope, ScopeChoice } from '@tinycld/core/client/internal/components/rules/ScopeChoice'
import { TriggerCard } from '@tinycld/core/client/internal/components/rules/TriggerCard'
import type {
    DraftStart,
    RuleSession,
} from '@tinycld/core/client/internal/components/rules/use-rule-session'
import {
    draftOfRule,
    isResultOfSave,
    type Rule,
    type RuleDraft,
} from '@tinycld/core/client/internal/lib/automation/draft'
import { formToOfferProof } from '@tinycld/core/client/internal/lib/automation/rule-refusals'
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
    { isSaving, isGone, current, unanswered }: RuleSession,
    stored: RuleDraft | undefined,
    form: RuleForm
): string | null {
    if (isGone) {
        return 'This rule was deleted, so you cannot save it any more. Copy what you need, and make a new rule.'
    }
    // Its own save changes the rule too
    const known = stored === undefined ? unanswered : [stored, ...unanswered]
    if (isSaving || !isChangedElsewhere(form, known, current)) return null
    return 'This rule changed after you opened it. If you save, your version replaces it.'
}

/** The content of the builder. It is drawn outside of the page on native: see `RuleBuilder`. */
export function RuleBuilderForm(props: RuleBuilderFormProps) {
    const { session, presetPkg } = props
    const { stored } = props.start
    const { isSaving, isMaybeSaved, requestClose } = session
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
                    <ScopeField isVisible={isNew} isFixed={isMaybeSaved} form={form} />
                </View>
                <TriggerCard
                    form={form}
                    catalog={catalog}
                    trigger={trigger}
                    isLocked={!isNew}
                    isScopeFixed={!isNew || isMaybeSaved}
                    presetPkg={presetPkg}
                />
                <ConditionsCard form={form} trigger={trigger} />
                <ActionsCard form={form} catalog={catalog} trigger={trigger} stored={stored} />
                <ProofOffer
                    formId={formToOfferProof(session.refusedForm, form.draft.triggerConfig.form)}
                />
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
                <ErrorNote isVisible={isLow} form={form} isMaybeSaved={isMaybeSaved} />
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

/** `known` is what the rule can be with no other person: as it was at the open, or as a save that got no answer sent it. */
function isChangedElsewhere(
    form: RuleForm,
    known: RuleDraft[],
    current: Rule | undefined
): boolean {
    if (known.length === 0 || current === undefined) return false
    const now = draftOfRule(current)
    // After a save, while the dialog closes, the rule is what the form has
    return ![...known, form.draft].some(draft => isResultOfSave(now, draft))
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

interface ScopeFieldProps {
    isVisible: boolean
    /** The server can have the rule, and it refuses another scope for a rule that it has. */
    isFixed: boolean
    form: RuleForm
}

function ScopeField({ isVisible, isFixed, form }: ScopeFieldProps) {
    const { isAdmin } = useCurrentRole()
    if (!isVisible || !isAdmin) return null
    if (isFixed) return <FixedScope scope={form.draft.scope} />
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
    // The default title asks for a correction
    const title = isOfRule(form.errors) ? null : undefined
    return (
        <FormErrorSummary
            title={title}
            errors={form.errors}
            isEnabled={form.isSubmitted}
            showFieldNames={false}
        />
    )
}

/** For a low screen, where the list scrolls with the fields: a refused save must show at once. */
function ErrorNote({ isVisible, form, isMaybeSaved }: ErrorsProps & { isMaybeSaved: boolean }) {
    if (!isVisible) return null
    return (
        <View accessibilityLiveRegion="polite" className="min-w-0 flex-1">
            <Text className="text-xs text-danger" numberOfLines={2}>
                {form.isSubmitted ? errorNoteOf(form.errors, isMaybeSaved) : ''}
            </Text>
        </View>
    )
}

/** An error of the whole rule, such as a lost answer, has no field to correct. */
const isOfRule = (errors: RuleForm['errors']) =>
    Object.keys(errors).every(place => place === 'root')

function errorNoteOf(errors: RuleForm['errors'], isMaybeSaved: boolean): string {
    if (Object.keys(errors).length === 0) return ''
    const advice = isOfRule(errors) ? 'See the message above.' : 'Correct the errors above.'
    return isMaybeSaved ? advice : `Not saved. ${advice}`
}
