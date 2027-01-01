import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { SetupTabs } from '@tinycld/core/client/components/setup/wizard/SetupTabs'
import { useFormRow } from '@tinycld/core/client/internal/lib/forms/use-form-row'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { usePublication } from '@tinycld/core/client/internal/lib/web-forms/use-publication'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { type FormHost, useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
import type { FormRow } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { ScopeProvider, useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useLeaveGuard } from '@tinycld/core/client/lib/use-leave-guard'
import { useNavigateBack } from '@tinycld/core/client/lib/use-navigate-back'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { useFormErrors } from '@tinycld/core/client/ui/form'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import type { DraftDefinition } from '@tinycld/core/shared/internal/lib/forms/builder'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { toDateString } from '@tinycld/core/shared/lib/dates'
import type { EvalContext } from '@tinycld/core/shared/lib/forms/logic'
import { ArrowLeft } from 'lucide-react-native'
import { useState } from 'react'
import type { FieldErrors } from 'react-hook-form'
import { Pressable, Text, View } from 'react-native'
import { Canvas, useEditorCanvasDrag } from './Canvas'
import { ChangedElsewhere } from './ChangedElsewhere'
import { DragGhost } from './DragGhost'
import { EditorPanel } from './EditorPanel'
import { describePath, errorLeaves } from './editor-errors'
import { FieldProperties } from './FieldProperties'
import { HostsLoadError } from './HostsLoadError'
import { PreviewDialog } from './PreviewDialog'
import { PublishTab } from './PublishTab'
import { RulesTab } from './RulesTab'
import { SubmissionsTab } from './SubmissionsTab'
import type { CanvasDrag } from './use-canvas-drag'
import { useEditorForm } from './use-editor-form'

type Editor = ReturnType<typeof useEditorForm>
type Tab = 'fields' | 'rules' | 'publish' | 'submissions'

const TABS = [
    { value: 'fields', label: 'Fields' },
    { value: 'rules', label: 'Rules' },
] as const

// Only a web form has a public page
const WEB_FORM_TABS = [
    ...TABS,
    { value: 'publish', label: 'Publish' },
    { value: 'submissions', label: 'Submissions' },
] as const

const tabsOf = (host: FormHost) => (host.key === WEB_FORM_HOST_KEY ? WEB_FORM_TABS : TABS)

const toList = () => appHref('settings/forms')

const NOT_SAVED = 'This form has changes that are not saved.'
const MAYBE_SAVED =
    'The server did not answer, so the public link may be saved already. What you changed after that is lost.'

function useFormEditor(row: FormRow, host: FormHost) {
    const editor = useEditorForm(row, host)
    const drag = useEditorCanvasDrag(editor)
    const { user } = useAuth()
    const navigateBack = useNavigateBack(toList)
    // Here and not in its tab, so that a change of tab loses nothing that is typed
    const publication = usePublication(row.id, row.name)
    const leave = useLeaveGuard(editor.isDirty || publication.isDirty)
    // Active tab and whether the preview is open are local UI state.
    const [tab, setTab] = useState<Tab>('fields')
    const [isPreviewing, setIsPreviewing] = useState(false)
    const context: EvalContext = { today: toDateString(new Date()), userId: user.id }
    return {
        editor,
        publication,
        drag,
        context,
        tab,
        setTab,
        isPreviewing,
        openPreview: () => setIsPreviewing(true),
        closePreview: () => setIsPreviewing(false),
        isConfirmingLeave: leave.isConfirming,
        leaveMessage: publication.isMaybeSaved ? MAYBE_SAVED : NOT_SAVED,
        cancelLeave: leave.cancel,
        discard: leave.discard,
        // A dirty editor is held back by the leave guard, which asks first.
        back: navigateBack,
        save: () => {
            void editor.saveSafely()
        },
    }
}

function Notice({ text, onDismiss }: { text: string | null; onDismiss: () => void }) {
    if (!text) return null
    return (
        <Pressable
            onPress={onDismiss}
            accessibilityLabel={`Dismiss: ${text}`}
            className="bg-surface-secondary border border-border rounded-md px-3 py-2 mb-2"
            testID="form-notice"
        >
            <Text className="text-foreground text-sm">{text}</Text>
        </Pressable>
    )
}

function errorLines(editor: Editor, errors: FieldErrors<DraftDefinition>) {
    const draft = editor.form.getValues()
    return errorLeaves(errors).map(leaf => {
        const where = describePath(leaf.path, draft)
        return {
            id: `${leaf.path}:${leaf.message}`,
            text: where ? `${where}: ${leaf.message}` : leaf.message,
        }
    })
}

/** The editor's errors, each named the way the admin sees it rather than by its path. */
function EditorErrors({ editor }: { editor: Editor }) {
    const lines = errorLines(editor, useFormErrors({ control: editor.form.control }))
    if (!lines.length) return null
    const items = lines.map(line => (
        <Text key={line.id} className="text-xs text-danger mb-1">
            {line.text}
        </Text>
    ))
    return (
        <View
            className="bg-danger-soft border border-danger-soft-foreground rounded-lg p-3 mb-3"
            testID="form-errors"
        >
            <Text className="text-sm font-semibold text-danger mb-2">
                The form cannot be saved yet
            </Text>
            {items}
        </View>
    )
}

function BackArrow({ onPress }: { onPress: () => void }) {
    const fg = useThemeColor('foreground')
    const size = useCoarsePointer() ? 'min-h-11 min-w-11 items-center justify-center' : ''
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel="Back"
            testID="form-back"
            className={size}
        >
            <ArrowLeft size={24} color={fg} />
        </Pressable>
    )
}

interface HeaderProps {
    title: string
    isDirty: boolean
    isSaving: boolean
    onBack: () => void
    onPreview: () => void
    onSave: () => void
}

function EditorHeader({ title, isDirty, isSaving, onBack, onPreview, onSave }: HeaderProps) {
    const target = useFingerTarget()
    return (
        <View className="flex-row items-center gap-3 p-5 pb-2">
            <BackArrow onPress={onBack} />
            <PageHeading className="text-foreground text-[22px] font-bold flex-1" numberOfLines={1}>
                {title}
            </PageHeading>
            <HelpIcon topic="core:forms" />
            <Button
                variant="outline"
                size="sm"
                className={target}
                onPress={onPreview}
                testID="form-preview"
            >
                <ButtonText>Preview</ButtonText>
            </Button>
            <ShortcutButton
                label={isSaving ? 'Saving…' : 'Save'}
                shortcut={{ keys: '$mod+s', scope: 'compose', allowInInputs: true }}
                serverAction
                size="sm"
                className={target}
                onPress={onSave}
                isDisabled={!isDirty || isSaving}
                testID="form-save"
            />
        </View>
    )
}

interface FieldsTabProps {
    editor: Editor
    context: EvalContext
    drag: CanvasDrag
    isVisible: boolean
}

function FieldsTab({ editor, context, drag, isVisible }: FieldsTabProps) {
    if (!isVisible) return null
    return <Canvas editor={editor} context={context} drag={drag} />
}

/** What the drag ghost says: the dragged field's current label. */
function draggedLabel(editor: Editor, key: string | null) {
    if (!key) return ''
    return editor.form.getValues('fields').find(f => f.key === key)?.label ?? key
}

function SelectedProperties({ editor }: { editor: Editor }) {
    if (!editor.selectedKey) return null
    return <FieldProperties editor={editor} fieldKey={editor.selectedKey} />
}

function NotFound() {
    const navigateBack = useNavigateBack(toList)
    return (
        <View className="flex-1 bg-background p-5 gap-3 items-start" testID="form-not-found">
            <BackArrow onPress={navigateBack} />
            <Text className="text-muted-foreground">
                This form does not exist or its package is not installed.
            </Text>
        </View>
    )
}

/** Mounts the editor only once the row and its host are known, so the draft is read from a loaded row. */
export function FormEditor({ formId }: { formId: string }) {
    const { row, isStored, isReady } = useFormRow(formId)
    const { hosts, isReady: areHostsReady, isFailed, retry } = useFormHosts()
    const host = hosts.find(found => found.key === row?.host)
    // A row that is there stays on the screen also while its query is not ready. On a phone, a screen that two others
    // cover loses its queries, and they start again at the return: to drop the editor then would lose the draft
    if (!row || !host) {
        if (!isReady || !areHostsReady) return null
        return isStored && isFailed ? <HostNotLoaded onRetry={retry} /> : <NotFound />
    }
    return <LoadedEditor key={formId} row={row} host={host} />
}

/** The form is there, and the file that says what it is did not come. */
function HostNotLoaded({ onRetry }: { onRetry: () => void }) {
    const navigateBack = useNavigateBack(toList)
    return (
        <View className="flex-1 bg-background p-5 gap-3 items-start">
            <BackArrow onPress={navigateBack} />
            <HostsLoadError isVisible onRetry={onRetry} />
        </View>
    )
}

function LoadedEditor({ row, host }: { row: FormRow; host: FormHost }) {
    const s = useFormEditor(row, host)
    const { editor, drag } = s
    // The buttons of the header and of the canvas take their shortcuts from this scope
    const scopeOwner = useShortcutScope('compose')
    return (
        <ScopeProvider owner={scopeOwner}>
            <View className="flex-1 bg-background" testID="form-editor">
                <EditorHeader
                    title={row.name}
                    isDirty={editor.isDirty}
                    isSaving={editor.isSaving}
                    onBack={s.back}
                    onPreview={s.openPreview}
                    onSave={s.save}
                />
                <View className="px-5">
                    <SetupTabs
                        tabs={tabsOf(host)}
                        value={s.tab}
                        onChange={s.setTab}
                        testID="form-tab"
                    />
                    <ChangedElsewhere
                        isVisible={editor.isChangedElsewhere}
                        onReload={editor.reload}
                    />
                    <EditorErrors editor={editor} />
                    <Notice text={editor.notice} onDismiss={editor.dismissNotice} />
                </View>
                <View className="flex-1 flex-row px-5">
                    <KeyboardScrollView
                        className="flex-1"
                        contentContainerClassName="pr-5"
                        onScroll={drag.onScroll}
                        scrollEventThrottle={16}
                        scrollEnabled={!drag.draggingKey}
                    >
                        <FieldsTab
                            editor={editor}
                            context={s.context}
                            drag={drag}
                            isVisible={s.tab === 'fields'}
                        />
                        <RulesTab editor={editor} isVisible={s.tab === 'rules'} />
                        <PublishTab
                            formId={row.id}
                            formName={row.name}
                            publication={s.publication}
                            isVisible={s.tab === 'publish'}
                        />
                        <SubmissionsTab
                            formId={row.id}
                            definition={row.definition}
                            isVisible={s.tab === 'submissions'}
                        />
                    </KeyboardScrollView>
                    <EditorPanel
                        isOpen={s.tab === 'fields' && editor.selectedKey !== null}
                        onClose={() => editor.select(null)}
                        isBehindDialog={s.isPreviewing || s.isConfirmingLeave}
                        title="Field"
                    >
                        <SelectedProperties editor={editor} />
                    </EditorPanel>
                </View>
                <PreviewDialog
                    editor={editor}
                    context={s.context}
                    isOpen={s.isPreviewing}
                    onClose={s.closePreview}
                />
                <ConfirmDialog
                    isOpen={s.isConfirmingLeave}
                    onClose={s.cancelLeave}
                    // The move that waits for the answer can come while another page is above this one
                    closesOnNavigate={false}
                    onConfirm={s.discard}
                    title="Discard changes?"
                    message={s.leaveMessage}
                    confirmLabel="Discard"
                    isDestructive
                    requiresServer={false}
                />
                <DragGhost drag={drag} label={draggedLabel(editor, drag.draggingKey)} />
            </View>
        </ScopeProvider>
    )
}
