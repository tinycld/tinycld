import { ScopeProvider, useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useLeaveGuard } from '@tinycld/core/client/lib/use-leave-guard'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { ChoiceGroup, type ChoiceOption } from '@tinycld/core/client/ui/choice'
import {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerContent,
    DrawerFooter,
    DrawerHeader,
} from '@tinycld/core/client/ui/drawer'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import type { Problem } from '@tinycld/core/shared/internal/reports/types'
import { X } from 'lucide-react-native'
import { type ReactNode, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { useBuilderShortcut } from '../../hooks/useBuilderShortcut'
import type { ReportBuilder } from '../../hooks/useReportBuilder'
import type { ReportViewModel } from '../../hooks/useReportView'
import { useTableLayout } from '../../hooks/useTableLayout'
import { copyTitle, MAX_TITLE } from '../../lib/hub-rows'
import { layoutNoticeOf } from '../../lib/notices'
import { REPORT_TAP_TARGET } from '../../lib/tap-target'
import { ReportManualBand } from '../ReportManualBand'
import { ReportNotices } from '../ReportNotices'
import { ReportUpdating } from '../ReportUpdating'
import { ReportBody } from '../ReportView'
import { ArrangeSection } from './ArrangeSection'
import { ColumnsSection } from './ColumnsSection'
import { DetailsSection } from './DetailsSection'
import { FilterSection } from './FilterSection'
import { GroupSortSection } from './GroupSortSection'
import { LayoutSection } from './LayoutSection'
import { PivotSection } from './PivotSection'

const DISCARD = {
    title: 'Discard changes?',
    message: 'Your changes to this report are not saved.',
}

function CloseButton({ onPress }: { onPress: () => void }) {
    const color = useThemeColor('foreground')
    return (
        <Pressable
            testID="report-builder-close"
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onPress}
            className="items-center justify-center"
            style={{ width: REPORT_TAP_TARGET, height: REPORT_TAP_TARGET }}
        >
            <X size={18} color={color} />
        </Pressable>
    )
}

const PANEL_TITLES = { new: 'New report', edit: 'Edit report' } as const

function PanelTitle({ builder }: { builder: ReportBuilder }) {
    return (
        <Text className="text-lg font-semibold text-foreground">{PANEL_TITLES[builder.mode]}</Text>
    )
}

// The sections, in the order a report is designed.
function Sections({
    builder,
    problems,
    preview,
}: {
    builder: ReportBuilder
    problems: Problem[]
    preview: ReportViewModel
}) {
    return (
        <View>
            <DetailsSection builder={builder} problems={problems} />
            <ColumnsSection
                builder={builder}
                problems={problems}
                resultColumns={preview.allColumns}
            />
            <FilterSection builder={builder} problems={problems} />
            <GroupSortSection builder={builder} problems={problems} />
            <PivotSection builder={builder} problems={problems} />
            <LayoutSection builder={builder} problems={problems} />
            <ArrangeSection
                builder={builder}
                problems={problems}
                resultColumns={preview.allColumns}
            />
        </View>
    )
}

function SaveAsButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const shortcut = useBuilderShortcut('$mod+Shift+s')
    if (!isVisible) return null
    return (
        <ShortcutButton
            testID="report-builder-save-as"
            label="Save as…"
            shortcut={shortcut}
            variant="outline"
            onPress={onPress}
        />
    )
}

// Full width, so its top rule spans the panel in the drawer's footer too (that
// footer is a row that would size it to its buttons).
function Footer({ builder, onSaveAs }: { builder: ReportBuilder; onSaveAs: () => void }) {
    const shortcut = useBuilderShortcut('$mod+s')
    return (
        <View className="w-full flex-row justify-end gap-2 border-t border-border p-3">
            <SaveAsButton isVisible={builder.mode === 'edit'} onPress={onSaveAs} />
            <ShortcutButton
                testID="report-builder-save"
                label="Save"
                shortcut={shortcut}
                serverAction
                onPress={builder.onSave}
                isDisabled={builder.isSaving}
            />
        </View>
    )
}

interface SurfaceProps {
    builder: ReportBuilder
    preview: ReportViewModel
    problems: Problem[]
    onSaveAs: () => void
}

// Over the report (a tablet's drawer) the panel covers the report header's
// "Updating…" slot, so it shows its own beside Close (the report's goes silent).
// Beside the report (a desktop) the report's slot stays in view.
function OverlayUpdating({ isVisible, isUpdating }: { isVisible: boolean; isUpdating: boolean }) {
    if (!isVisible) return null
    return <ReportUpdating isUpdating={isUpdating} />
}

// Beside the report on a desktop; over it, from the right, on a tablet. The panel
// belongs to its route, so it does not close on a URL change: its close navigates,
// and a close fired by the next push would undo that push.
function DrawerSurface({ builder, preview, problems, onSaveAs }: SurfaceProps) {
    const isInline = preview.panelSurface === 'inline'
    const presentation = isInline ? 'inline' : 'overlay'
    const role = isInline ? 'complementary' : 'dialog'
    return (
        <Drawer
            isOpen
            onClose={builder.onClose}
            presentation={presentation}
            closesOnNavigate={false}
            anchor="right"
            size="md"
        >
            <DrawerBackdrop />
            <DrawerContent
                testID="report-builder"
                role={role}
                accessibilityLabel="Report builder"
                className="w-[440px]"
            >
                <DrawerHeader className="border-b border-border">
                    <PanelTitle builder={builder} />
                    <View className="flex-row items-center gap-1">
                        <OverlayUpdating isVisible={!isInline} isUpdating={preview.isUpdating} />
                        <CloseButton onPress={builder.onClose} />
                    </View>
                </DrawerHeader>
                <DrawerBody style={{ flexShrink: 1 }}>
                    <Sections builder={builder} problems={problems} preview={preview} />
                </DrawerBody>
                <DrawerFooter>
                    <Footer builder={builder} onSaveAs={onSaveAs} />
                </DrawerFooter>
            </DrawerContent>
        </Drawer>
    )
}

const MODES = [
    { value: 'design', label: 'Design' },
    { value: 'preview', label: 'Preview' },
] as const
type Mode = (typeof MODES)[number]['value']

function modeOption(item: (typeof MODES)[number], isSelected: boolean): ChoiceOption<Mode> {
    const boxClass = isSelected ? 'border-primary bg-primary' : 'border-border'
    const textClass = isSelected ? 'text-primary-foreground' : 'text-foreground'
    return {
        value: item.value,
        label: item.label,
        testID: `report-builder-mode-${item.value}`,
        // The height is that of the tap target (44)
        className: `min-h-11 flex-1 items-center justify-center rounded-full border px-3 ${boxClass}`,
        content: <Text className={`text-sm font-medium ${textClass}`}>{item.label}</Text>,
    }
}

function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
    const options = MODES.map(item => modeOption(item, item.value === mode))
    return (
        <ChoiceGroup
            label="Builder view"
            options={options}
            value={mode}
            onChoose={onChange}
            arrowKeys="choose"
            className="flex-row gap-2 px-3 pb-2"
        />
    )
}

function ModeBody({ isVisible, children }: { isVisible: boolean; children: ReactNode }) {
    if (!isVisible) return null
    return <View className="min-h-0 flex-1">{children}</View>
}

// A phone cannot show the design and the report together, so a full-height sheet
// switches between them. The switch is this sheet's own UI state. The sheet fills
// its host, which is shorter than the window (it ends at the phone's tab bar), so
// the content flexes into the sheet rather than taking a height of its own.
function SheetSurface({ builder, preview, problems, onSaveAs }: SurfaceProps) {
    const [mode, setMode] = useState<Mode>('design')
    const table = useTableLayout(preview)
    const layoutNotice = preview.state === 'ready' ? layoutNoticeOf(table.layout) : undefined
    return (
        <Sheet
            isOpen
            onClose={builder.onClose}
            maxHeightPercent={1}
            fillsHost
            hideHandle
            testID="report-builder"
        >
            <View className="min-h-0 flex-1">
                <View className="flex-row items-center justify-between gap-2 px-3">
                    <PanelTitle builder={builder} />
                    <View className="flex-row items-center gap-1">
                        <ReportUpdating isUpdating={preview.isUpdating} />
                        <CloseButton onPress={builder.onClose} />
                    </View>
                </View>
                <ModeSwitch mode={mode} onChange={setMode} />
                <ModeBody isVisible={mode === 'design'}>
                    <ScrollView contentContainerClassName="px-3">
                        <Sections builder={builder} problems={problems} preview={preview} />
                    </ScrollView>
                </ModeBody>
                <ModeBody isVisible={mode === 'preview'}>
                    <ReportManualBand run={preview.run} idPrefix="report-builder" />
                    <ReportNotices
                        notices={preview.notices}
                        layoutNotice={layoutNotice}
                        isCompact
                    />
                    <ReportBody model={preview} table={table} />
                </ModeBody>
                <Footer builder={builder} onSaveAs={onSaveAs} />
            </View>
        </Sheet>
    )
}

// The surface comes from the view's model, so the panel covers exactly what the
// view gives up to it (its body under the sheet, its "Updating…" slot).
function BuilderSurface(props: SurfaceProps) {
    if (props.preview.panelSurface === 'sheet') return <SheetSurface {...props} />
    return <DrawerSurface {...props} />
}

export function ReportBuilderPanel({
    builder,
    preview,
}: {
    builder: ReportBuilder
    preview: ReportViewModel
}) {
    // A dirty builder asks before its route is left; a save in flight or done does not.
    const leave = useLeaveGuard(builder.isDirty && !builder.isSaving && !builder.isSaved)
    // The Save as prompt is a modal toggle: local UI state.
    const [isSavingAs, setSavingAs] = useState(false)
    // The keys of the panel beside the report; over it, the drawer or the sheet has its own scope
    const scopeOwner = useShortcutScope('compose')
    const problems = [...builder.saveProblems, ...preview.problems]
    const onSubmitCopy = (title: string) => {
        setSavingAs(false)
        builder.onSaveAs(title)
    }
    return (
        <>
            <ScopeProvider owner={scopeOwner}>
                <BuilderSurface
                    builder={builder}
                    preview={preview}
                    problems={problems}
                    onSaveAs={() => setSavingAs(true)}
                />
            </ScopeProvider>
            <ConfirmDialog
                isOpen={builder.isConfirmingDiscard}
                onClose={builder.onKeepEditing}
                onConfirm={builder.onDiscard}
                title={DISCARD.title}
                message={DISCARD.message}
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                isDestructive
                requiresServer={false}
            />
            <ConfirmDialog
                isOpen={leave.isConfirming}
                onClose={leave.cancel}
                onConfirm={leave.discard}
                title={DISCARD.title}
                message={DISCARD.message}
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                isDestructive
                requiresServer={false}
            />
            <PromptDialog
                isOpen={isSavingAs}
                onClose={() => setSavingAs(false)}
                onSubmit={onSubmitCopy}
                title="Save as"
                placeholder="Report title"
                confirmLabel="Save copy"
                defaultValue={copyTitle(builder.title)}
                maxLength={MAX_TITLE}
                required
            />
        </>
    )
}
